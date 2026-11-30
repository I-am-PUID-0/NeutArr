import sys
import unittest
from pathlib import Path
from unittest.mock import patch

_REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_REPO_ROOT / "src"))
sys.path.insert(0, str(_REPO_ROOT))

from test_support import configure_test_environment

configure_test_environment()

from src.primary.search_cadence import SearchCadence
from primary import background
from src.primary import settings_manager
from src.primary.web_server import app, handle_app_settings


class SearchCadenceTests(unittest.TestCase):
    def make_cadence(self, **overrides):
        cadence = SearchCadence()
        self.intervals = {"missing": 60, "upgrade": 180, "maintenance": 900, **overrides}
        self.enabled = {lane: True for lane in self.intervals}
        cadence.configure(self.intervals, self.enabled, 0)
        return cadence

    def test_startup_runs_once_then_operations_keep_their_own_deadlines(self):
        cadence = self.make_cadence()
        self.assertEqual(cadence.due(0), {"missing", "upgrade", "maintenance"})
        cadence.complete(cadence.due(0), 5)
        self.assertEqual(cadence.next_delay(5), 60)
        self.assertEqual(cadence.due(65), {"missing"})
        cadence.complete({"missing"}, 70)
        self.assertEqual(cadence.deadlines["upgrade"], 185)
        self.assertEqual(cadence.deadlines["maintenance"], 905)
        self.assertEqual(cadence.due(130), {"missing"})

    def test_overdue_work_is_coalesced_into_one_attempt(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 0)
        due = cadence.due(10000)
        cadence.complete(due, 10000)
        self.assertEqual(cadence.due(10000), set())
        self.assertEqual(cadence.next_delay(10000), 60)

    def test_disabled_search_does_not_wake_worker_and_reenable_is_due_once(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 0)
        cadence.configure(self.intervals, {**self.enabled, "missing": False}, 10)
        self.assertEqual(cadence.next_delay(10), 170)
        self.assertNotIn("missing", cadence.due(1000))
        cadence.configure(self.intervals, self.enabled, 1000)
        self.assertIn("missing", cadence.due(1000))
        cadence.complete({"missing"}, 1000)
        self.assertNotIn("missing", cadence.due(1000))

    def test_interval_changes_rebase_from_completion_not_edit_time(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 5)
        cadence.configure({**self.intervals, "missing": 120}, self.enabled, 20)
        self.assertEqual(cadence.deadlines["missing"], 125)
        cadence.configure({**self.intervals, "missing": 60}, self.enabled, 100)
        self.assertEqual(cadence.deadlines["missing"], 65)
        self.assertIn("missing", cadence.due(100))

    def test_manual_reset_forces_enabled_work_even_when_interval_changes(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 5)
        cadence.configure(self.intervals, {**self.enabled, "upgrade": False}, 10)
        cadence.force_due(20)
        cadence.configure({**self.intervals, "missing": 600}, {**self.enabled, "upgrade": False}, 20)
        self.assertEqual(cadence.due(20), {"missing", "maintenance"})

    def test_wall_clock_changes_only_change_published_timestamp(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 100)
        first = cadence.operation_status(120, 1000)["missing"]
        second = cadence.operation_status(120, 10000)["missing"]
        self.assertEqual(first["next_cycle_at"], 1040)
        self.assertEqual(second["next_cycle_at"], 10040)
        self.assertEqual(cadence.next_delay(120), 40)

    def test_returning_to_inherited_intervals_synchronizes_the_common_cycle(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 0)
        cadence.complete({"missing"}, 62)
        cadence.configure({"missing": 900, "upgrade": 900, "maintenance": 900}, self.enabled, 150, common_cycle=True)
        self.assertEqual(cadence.deadlines, {"missing": 900, "upgrade": 900, "maintenance": 900})

    def test_common_cycle_newly_enabled_search_waits_for_existing_round(self):
        cadence = SearchCadence()
        intervals = {"missing": 180, "upgrade": 180, "maintenance": 180}
        enabled = {"missing": False, "upgrade": True, "maintenance": True}
        cadence.configure(intervals, enabled, 0, common_cycle=True)
        cadence.complete(cadence.due(0), 2)
        cadence.configure(intervals, {**enabled, "missing": True}, 30, common_cycle=True)
        self.assertEqual(cadence.deadlines["missing"], 182)
        self.assertEqual(cadence.due(30), set())

    def test_blocked_and_empty_attempts_are_scheduled_from_completion(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 2)
        self.assertEqual(cadence.due(2), set())
        self.assertEqual(cadence.next_delay(2), 60)

    def test_legacy_zero_sleep_cannot_create_an_unbounded_retry_loop(self):
        cadence = self.make_cadence(missing=0, upgrade=0, maintenance=0)
        cadence.complete(cadence.due(0), 0)
        self.assertEqual(cadence.next_delay(0), 1)

    def test_paused_and_disabled_operations_do_not_publish_active_deadlines(self):
        cadence = self.make_cadence()
        cadence.configure(self.intervals, {**self.enabled, "upgrade": False}, 0)
        operations = cadence.operation_status(0, 100, state="paused", reason="Application disabled")
        self.assertEqual(operations["missing"]["state"], "paused")
        self.assertEqual(operations["missing"]["reason"], "Application disabled")
        self.assertIsNone(operations["missing"]["next_cycle_at"])
        self.assertEqual(operations["upgrade"]["state"], "disabled")

    def test_snapshot_has_independent_countdowns_and_cannot_mutate_worker_state(self):
        cadence = self.make_cadence()
        cadence.complete(cadence.due(0), 0)
        with background.cycle_status_lock:
            previous = background.cycle_status.copy()
            background.cycle_status.clear()
        try:
            with patch.object(background.time, "time", return_value=100):
                background._set_cycle_status("radarr", "waiting", operations=cadence.operation_status(0, 100))
                snapshot = background.get_cycle_status_snapshot()
                operations = snapshot["cycles"]["radarr"]["operations"]
                self.assertEqual(operations["missing"]["remaining_seconds"], 60)
                self.assertEqual(operations["upgrade"]["remaining_seconds"], 180)
                operations["missing"]["state"] = "corrupted"
                self.assertEqual(background.cycle_status["radarr"]["operations"]["missing"]["state"], "waiting")
                background.mark_cycle_reset_requested("radarr")
                self.assertEqual(background.cycle_status["radarr"]["operations"]["upgrade"]["state"], "reset_pending")
        finally:
            with background.cycle_status_lock:
                background.cycle_status.clear()
                background.cycle_status.update(previous)


class SearchIntervalRouteTests(unittest.TestCase):
    def test_invalid_interval_returns_400_without_saving(self):
        for app_name in ("sonarr", "radarr"):
            for value in (True, 0, 59, 60.5, "60"):
                with (
                    self.subTest(app=app_name, value=value),
                    app.test_request_context(
                        f"/api/settings/{app_name}", method="POST", json={"upgrade_search_interval": value}
                    ),
                    patch.object(settings_manager, "save_settings") as save,
                ):
                    response, status = handle_app_settings(app_name)
                    self.assertEqual(status, 400)
                    self.assertIn("60 seconds", response.get_json()["error"])
                    save.assert_not_called()


if __name__ == "__main__":
    unittest.main()
