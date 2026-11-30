import sys
import tempfile
import unittest
from contextlib import ExitStack
from copy import deepcopy
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import Mock, patch


_REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_REPO_ROOT / "src"))
sys.path.insert(0, str(_REPO_ROOT))

from test_support import configure_test_environment

configure_test_environment()

from primary import background
from src.primary.apps.swaparr import handler as swaparr_handler


class FakeClock:
    def __init__(self, horizon, on_advance=None, start=0.0):
        self.now = start
        self.horizon = start + horizon
        self.on_advance = on_advance

    def advance(self, seconds):
        previous = self.now
        self.now = min(self.horizon, self.now + seconds)
        if self.on_advance:
            self.on_advance(previous, self.now)


class FakeStopEvent:
    def __init__(self, clock):
        self.clock = clock
        self.waits = []
        self.checks = 0

    def is_set(self):
        self.checks += 1
        if self.checks > 10000:
            raise AssertionError("Worker did not wait or stop within the simulated horizon")
        return self.clock.now >= self.clock.horizon

    def wait(self, seconds):
        self.waits.append(seconds)
        self.clock.advance(seconds)
        return self.is_set()


class SearchIntervalWorkerTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(self.clear_status)
        self.clear_status()

    def clear_status(self):
        with background.cycle_status_lock:
            background.cycle_status.clear()

    def run_worker(
        self,
        *,
        app_type="radarr",
        horizon=250,
        overrides=None,
        cap_blocked=False,
        queue_blocked=False,
        settings_at=None,
        manual_reset_at=None,
        operation_outcomes=None,
        connection_outcome=True,
        instance_error=None,
        remaining_after_missing=None,
        clock_start=0.0,
    ):
        calls = []
        connection_checks = []
        cap_checks = []
        queue_checks = []
        instance_lookups = []
        budget_reads = []
        budget = {"remaining": 0 if cap_blocked else 1 if remaining_after_missing is not None else 100}
        clock = FakeClock(horizon, start=clock_start)
        stop = FakeStopEvent(clock)
        missing_key = "hunt_missing_movies" if app_type == "radarr" else "hunt_missing_items"
        upgrade_key = "hunt_upgrade_movies" if app_type == "radarr" else "hunt_upgrade_items"
        settings = {
            "sleep_duration": 180,
            missing_key: 1,
            upgrade_key: 1,
            "instances": [
                {"name": "Primary", "api_url": "http://primary.example", "api_key": "test", "enabled": True},
                {"name": "Secondary", "api_url": "http://secondary.example", "api_key": "test", "enabled": True},
            ],
        }
        settings.update(overrides or {})

        def app_settings():
            current = deepcopy(settings)
            if settings_at:
                current.update(settings_at(clock.now))
            return current

        def load_settings(name, **kwargs):
            if name == app_type:
                return app_settings()
            if name == "general":
                return {"minimum_download_queue_size": 10}
            if name == "swaparr":
                return {"enabled": True}
            raise AssertionError(f"Unexpected settings request: {name}")

        def configured_instances():
            instance_lookups.append(round(clock.now, 6))
            if instance_error:
                raise instance_error
            current = app_settings()
            common = {key: value for key, value in current.items() if key != "instances"}
            return [
                {
                    **common,
                    "instance_name": instance["name"],
                    "api_url": instance["api_url"],
                    "api_key": instance["api_key"],
                }
                for instance in current["instances"]
                if instance["enabled"]
            ]

        def process(lane):
            def callback(app_settings=None, **kwargs):
                instance = (app_settings or kwargs)["instance_name"]
                calls.append((lane, instance, round(clock.now, 6)))
                if lane == "missing" and remaining_after_missing is not None:
                    budget["remaining"] = remaining_after_missing
                outcome = (operation_outcomes or {}).get(lane, True)
                if isinstance(outcome, Exception):
                    raise outcome
                return outcome

            return callback

        def check_connection(api_url, api_key, **kwargs):
            connection_checks.append((api_url, round(clock.now, 6)))
            if isinstance(connection_outcome, Exception):
                raise connection_outcome
            return connection_outcome

        def check_cap(*args):
            cap_checks.append(round(clock.now, 6))
            return cap_blocked

        def cap_status(*args):
            budget_reads.append((round(clock.now, 6), budget["remaining"]))
            return {
                "current_usage": 100 if cap_blocked else 100 - budget["remaining"],
                "limit": 100,
                "remaining": budget["remaining"],
            }

        def queue_size(api_url, *args):
            queue_checks.append((api_url, round(clock.now, 6)))
            return 10 if queue_blocked else 0

        def process_swaparr(app_name, combined_settings, swaparr_settings):
            self.assertEqual(app_name, app_type)
            calls.append(("maintenance", combined_settings["instance_name"], round(clock.now, 6)))

        def module(name, **attributes):
            result = ModuleType(name)
            result.__dict__.update(attributes)
            return result

        prefix = f"src.primary.apps.{app_type}"
        modules = {
            prefix: module(prefix, get_configured_instances=configured_instances),
            f"{prefix}.api": module(
                f"{prefix}.api", check_connection=check_connection, get_download_queue_size=queue_size
            ),
            f"{prefix}.missing": module(
                f"{prefix}.missing",
                process_missing_movies=process("missing"),
                process_missing_episodes=process("missing"),
                process_missing_albums=process("missing"),
            ),
            f"{prefix}.upgrade": module(f"{prefix}.upgrade", process_cutoff_upgrades=process("upgrade")),
        }
        original_import = background.importlib.import_module

        def import_module(name, *args, **kwargs):
            if name in modules:
                return modules[name]
            return original_import(name, *args, **kwargs)

        with tempfile.TemporaryDirectory(prefix="neutarr-worker-timing-") as config_dir, ExitStack() as stack:
            reset_file = Path(config_dir) / "reset" / f"{app_type}.reset"

            def create_reset(previous, now):
                if manual_reset_at is not None and previous < manual_reset_at <= now:
                    reset_file.parent.mkdir(parents=True, exist_ok=True)
                    reset_file.write_text(str(now))

            clock.on_advance = create_reset
            stack.enter_context(patch.dict("os.environ", {"NEUTARR_CONFIG_DIR": config_dir}))
            stack.enter_context(patch.object(background, "stop_event", stop))
            stack.enter_context(patch.object(background.time, "time", side_effect=lambda: 10000 + clock.now))
            stack.enter_context(patch.object(background.time, "monotonic", side_effect=lambda: clock.now))
            stack.enter_context(patch.object(background.time, "sleep", side_effect=clock.advance))
            stack.enter_context(patch.object(background, "get_logger", return_value=Mock()))
            stack.enter_context(patch.object(background.logging, "getLogger", return_value=Mock()))
            stack.enter_context(patch.object(background.importlib, "import_module", side_effect=import_module))
            stack.enter_context(patch.object(background.settings_manager, "load_settings", side_effect=load_settings))
            stack.enter_context(
                patch.object(
                    background.settings_manager, "get_advanced_setting", side_effect=lambda name, default: default
                )
            )
            stack.enter_context(patch.object(background, "check_state_reset", return_value=False))
            stack.enter_context(patch.object(background, "calculate_reset_time"))
            stack.enter_context(patch.object(background, "check_hourly_cap_exceeded", side_effect=check_cap))
            stack.enter_context(patch.object(background, "get_hourly_cap_status", side_effect=cap_status))
            stack.enter_context(patch.object(swaparr_handler, "process_stalled_downloads", side_effect=process_swaparr))
            background.app_specific_loop(app_type)

        return SimpleNamespace(
            calls=calls,
            connection_checks=connection_checks,
            cap_checks=cap_checks,
            queue_checks=queue_checks,
            waits=stop.waits,
            instance_lookups=instance_lookups,
            budget_reads=budget_reads,
        )

    def lane_times(self, result, lane, instance="Primary"):
        return [at for operation, name, at in result.calls if operation == lane and name == instance]

    def test_legacy_rounds_keep_both_searches_and_swaparr_together(self):
        for overrides in ({}, {"missing_search_interval": None, "upgrade_search_interval": None}):
            with self.subTest(overrides=overrides):
                result = self.run_worker(horizon=370, overrides=overrides)

                self.assertEqual(self.lane_times(result, "missing"), [0, 182, 364])
                self.assertEqual(self.lane_times(result, "upgrade"), [0, 182, 364])
                self.assertEqual(self.lane_times(result, "maintenance"), [1, 183, 365])
                self.assertEqual(self.lane_times(result, "missing", "Secondary"), [1, 183, 365])

    def test_independent_lanes_process_every_instance_and_preserve_maintenance_cadence(self):
        for app_type in ("sonarr", "radarr"):
            with self.subTest(app_type=app_type):
                result = self.run_worker(
                    app_type=app_type,
                    overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
                )

                self.assertEqual(self.lane_times(result, "missing"), [0, 62, 124, 186, 248])
                self.assertEqual(self.lane_times(result, "upgrade"), [0, 122, 244])
                self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])
                self.assertEqual(self.lane_times(result, "missing", "Secondary"), [1, 63, 125, 187, 249])
                self.assertEqual(self.lane_times(result, "upgrade", "Secondary"), [1, 123, 245])
                self.assertEqual(self.lane_times(result, "maintenance", "Secondary"), [2, 184])

    def test_cap_and_queue_suppression_consume_due_rounds_without_busy_retry(self):
        for gate in ("cap_blocked", "queue_blocked"):
            with self.subTest(gate=gate):
                result = self.run_worker(
                    horizon=181,
                    overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
                    **{gate: True},
                )

                self.assertEqual(result.calls, [])
                self.assertEqual([at for _, at in result.connection_checks], [0, 0, 60, 60, 120, 120, 180, 180])
                self.assertEqual(result.cap_checks, [0, 0, 60, 60, 120, 120, 180, 180])
                self.assertTrue(result.waits)
                self.assertTrue(all(seconds > 0 for seconds in result.waits))

    def test_zero_hunt_limit_disables_only_its_search_lane(self):
        result = self.run_worker(
            overrides={"missing_search_interval": 60, "upgrade_search_interval": 120, "hunt_missing_movies": 0}
        )

        self.assertEqual(self.lane_times(result, "missing"), [])
        self.assertEqual(self.lane_times(result, "upgrade"), [0, 122, 244])
        self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])

    def test_other_apps_keep_common_rounds_even_if_override_keys_are_present(self):
        result = self.run_worker(
            app_type="lidarr", horizon=190, overrides={"missing_search_interval": 60, "upgrade_search_interval": 120}
        )

        self.assertEqual(self.lane_times(result, "missing"), [0, 182])
        self.assertEqual(self.lane_times(result, "upgrade"), [0, 182])
        self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])

    def test_interval_change_during_wait_rebases_from_previous_round_completion(self):
        for original, changed, horizon, expected in ((120, 60, 65, [0, 62]), (60, 120, 125, [0, 122])):
            with self.subTest(original=original, changed=changed):
                result = self.run_worker(
                    horizon=horizon,
                    overrides={"missing_search_interval": original, "upgrade_search_interval": 300},
                    settings_at=lambda now: {"missing_search_interval": changed if now >= 30 else original},
                )

                self.assertEqual(self.lane_times(result, "missing"), expected)
                self.assertEqual(self.lane_times(result, "upgrade"), [0])

    def test_reenabling_a_search_lane_makes_it_due_once_without_restarting_other_lanes(self):
        result = self.run_worker(
            horizon=40,
            overrides={"missing_search_interval": 120, "upgrade_search_interval": 300},
            settings_at=lambda now: {"hunt_missing_movies": 1 if now >= 30 else 0},
        )

        self.assertEqual(self.lane_times(result, "missing"), [30])
        self.assertEqual(self.lane_times(result, "upgrade"), [0])
        self.assertEqual(self.lane_times(result, "maintenance"), [1])

    def test_disabled_instances_do_not_consume_due_work_before_they_are_enabled(self):
        def instance_settings(now):
            return {
                "instances": [
                    {
                        "name": name,
                        "api_url": f"http://{name.lower()}.example",
                        "api_key": "test",
                        "enabled": now >= 30,
                    }
                    for name in ("Primary", "Secondary")
                ]
            }

        result = self.run_worker(
            horizon=100,
            overrides={"missing_search_interval": 120, "upgrade_search_interval": 300},
            settings_at=instance_settings,
        )

        self.assertEqual(len(result.connection_checks), 2)
        self.assertTrue(all(at >= 30 for _, at in result.connection_checks))
        self.assertEqual(len(self.lane_times(result, "missing")), 1)
        self.assertEqual(self.lane_times(result, "missing"), self.lane_times(result, "upgrade"))
        self.assertEqual(len(self.lane_times(result, "missing", "Secondary")), 1)

    def test_manual_reset_forces_all_enabled_lanes_once(self):
        result = self.run_worker(
            horizon=40,
            overrides={"missing_search_interval": 120, "upgrade_search_interval": 300},
            manual_reset_at=30,
        )

        self.assertEqual(self.lane_times(result, "missing"), [0, 30])
        self.assertEqual(self.lane_times(result, "upgrade"), [0, 30])
        self.assertEqual(self.lane_times(result, "maintenance"), [1, 31])

    def test_empty_results_and_per_operation_exceptions_still_consume_their_intervals(self):
        outcomes = (
            {"missing": False, "upgrade": False},
            {"missing": RuntimeError("Example missing search failure")},
            {"upgrade": RuntimeError("Example upgrade search failure")},
        )
        for operation_outcomes in outcomes:
            with self.subTest(operation_outcomes=operation_outcomes):
                result = self.run_worker(
                    overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
                    operation_outcomes=operation_outcomes,
                )

                self.assertEqual(self.lane_times(result, "missing"), [0, 62, 124, 186, 248])
                self.assertEqual(self.lane_times(result, "upgrade"), [0, 122, 244])
                self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])
                self.assertEqual(self.lane_times(result, "missing", "Secondary"), [1, 63, 125, 187, 249])
                self.assertEqual(self.lane_times(result, "upgrade", "Secondary"), [1, 123, 245])

    def test_connection_failures_consume_rounds_without_probing_queue_or_dispatching(self):
        for outcome in (False, RuntimeError("Example connection failure")):
            with self.subTest(connection_outcome=outcome):
                result = self.run_worker(
                    horizon=181,
                    overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
                    connection_outcome=outcome,
                )

                self.assertEqual(result.calls, [])
                self.assertEqual([at for _, at in result.connection_checks], [0, 0, 60, 60, 120, 120, 180, 180])
                self.assertEqual(result.cap_checks, [])
                self.assertEqual(result.queue_checks, [])
                self.assertTrue(result.waits)
                self.assertTrue(all(seconds > 0 for seconds in result.waits))

    def test_restart_starts_one_fresh_round_without_replaying_elapsed_intervals(self):
        overrides = {"missing_search_interval": 60, "upgrade_search_interval": 120}
        first = self.run_worker(horizon=3, overrides=overrides)
        restarted = self.run_worker(horizon=3, overrides=overrides, clock_start=1000)

        self.assertEqual(len(first.calls), 6)
        self.assertEqual(len(restarted.calls), 6)
        self.assertEqual(self.lane_times(restarted, "missing"), [1000])
        self.assertEqual(self.lane_times(restarted, "upgrade"), [1000])
        self.assertEqual(self.lane_times(restarted, "maintenance"), [1001])
        self.assertEqual(self.lane_times(restarted, "missing", "Secondary"), [1001])

    def test_upgrade_budget_is_refreshed_after_missing_without_accelerating_swaparr(self):
        for app_type in ("sonarr", "radarr"):
            with self.subTest(app_type=app_type):
                result = self.run_worker(
                    app_type=app_type,
                    horizon=185,
                    overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
                    remaining_after_missing=0,
                )

                self.assertEqual(self.lane_times(result, "missing"), [0])
                self.assertEqual(self.lane_times(result, "missing", "Secondary"), [])
                self.assertEqual(self.lane_times(result, "upgrade"), [])
                self.assertEqual(self.lane_times(result, "upgrade", "Secondary"), [])
                self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])
                self.assertEqual(self.lane_times(result, "maintenance", "Secondary"), [2, 184])
                self.assertEqual(result.budget_reads[:2], [(0, 1), (0, 0)])

    def test_live_pause_during_wait_prevents_later_api_probes_and_dispatches(self):
        def paused_instances(now):
            return {
                "enabled": now < 30,
                "instances": [
                    {
                        "name": name,
                        "api_url": f"http://{name.lower()}.example",
                        "api_key": "test",
                        "enabled": now < 30,
                    }
                    for name in ("Primary", "Secondary")
                ],
            }

        result = self.run_worker(
            horizon=190,
            overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
            settings_at=paused_instances,
        )

        self.assertEqual(len(result.calls), 6)
        self.assertEqual([at for _, at in result.connection_checks], [0, 1])
        self.assertEqual(self.lane_times(result, "missing"), [0])
        self.assertEqual(self.lane_times(result, "upgrade"), [0])
        self.assertEqual(self.lane_times(result, "maintenance"), [1])

    def test_instance_discovery_exceptions_retain_a_sixty_second_retry(self):
        result = self.run_worker(
            horizon=181,
            overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
            instance_error=RuntimeError("Example instance configuration failure"),
        )

        self.assertEqual(result.calls, [])
        self.assertEqual(result.connection_checks, [])
        self.assertEqual(result.instance_lookups, [0, 60, 120, 180])
        self.assertTrue(result.waits)
        self.assertTrue(all(seconds > 0 for seconds in result.waits))

    def test_enabling_search_without_overrides_waits_for_the_existing_common_round(self):
        result = self.run_worker(
            horizon=185,
            settings_at=lambda now: {"hunt_missing_movies": 1 if now >= 30 else 0},
        )

        self.assertEqual(self.lane_times(result, "missing"), [182])
        self.assertEqual(self.lane_times(result, "upgrade"), [0, 182])
        self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])
        self.assertEqual(self.lane_times(result, "missing", "Secondary"), [183])

    def test_clearing_both_overrides_rejoins_the_existing_maintenance_round(self):
        result = self.run_worker(
            horizon=190,
            overrides={"missing_search_interval": 60, "upgrade_search_interval": 120},
            settings_at=lambda now: {
                "missing_search_interval": None if now >= 150 else 60,
                "upgrade_search_interval": None if now >= 150 else 120,
            },
        )

        self.assertEqual(self.lane_times(result, "missing"), [0, 62, 124, 182])
        self.assertEqual(self.lane_times(result, "upgrade"), [0, 122, 182])
        self.assertEqual(self.lane_times(result, "maintenance"), [1, 183])
        self.assertEqual(self.lane_times(result, "missing", "Secondary"), [1, 63, 125, 183])
        self.assertEqual(self.lane_times(result, "upgrade", "Secondary"), [1, 123, 183])


if __name__ == "__main__":
    unittest.main()
