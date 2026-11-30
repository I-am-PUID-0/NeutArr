import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from test_support import configure_test_environment

configure_test_environment()

from src.primary import config, settings_manager


class SearchIntervalSettingsTests(unittest.TestCase):
    def setUp(self):
        self.temp_directory = tempfile.TemporaryDirectory()
        self.settings_files = {
            app_name: Path(self.temp_directory.name) / f"{app_name}.json" for app_name in ("sonarr", "radarr")
        }
        self.path_patch = patch.dict(settings_manager.KNOWN_SETTINGS_FILES, self.settings_files)
        self.path_patch.start()
        self.addCleanup(self.path_patch.stop)
        self.addCleanup(self.temp_directory.cleanup)
        self.addCleanup(settings_manager.clear_cache)
        settings_manager.clear_cache()

    def write_settings(self, app_name, settings):
        self.settings_files[app_name].write_text(json.dumps(settings), encoding="utf-8")
        settings_manager.clear_cache(app_name)

    def test_defaults_inherit_legacy_interval_at_app_level(self):
        for app_name in self.settings_files:
            with self.subTest(app_name=app_name):
                defaults = settings_manager.load_default_app_settings(app_name)

                self.assertIn("missing_search_interval", defaults)
                self.assertIn("upgrade_search_interval", defaults)
                self.assertIsNone(defaults["missing_search_interval"])
                self.assertIsNone(defaults["upgrade_search_interval"])
                for instance in defaults["instances"]:
                    self.assertNotIn("missing_search_interval", instance)
                    self.assertNotIn("upgrade_search_interval", instance)

    def test_legacy_migration_preserves_customized_sleep_and_disabled_hunts(self):
        for app_name, missing_count, upgrade_count in (
            ("sonarr", "hunt_missing_items", "hunt_upgrade_items"),
            ("radarr", "hunt_missing_movies", "hunt_upgrade_movies"),
        ):
            with self.subTest(app_name=app_name):
                self.write_settings(app_name, {"sleep_duration": 3605, missing_count: 0, upgrade_count: 0})

                loaded = settings_manager.load_settings(app_name, use_cache=False)

                self.assertEqual(loaded["sleep_duration"], 3605)
                self.assertIsNone(loaded["missing_search_interval"])
                self.assertIsNone(loaded["upgrade_search_interval"])
                self.assertEqual(settings_manager.get_search_interval(app_name, "missing", loaded), 3605)
                self.assertEqual(settings_manager.get_search_interval(app_name, "upgrade", loaded), 3605)
                self.assertEqual(config.determine_hunt_mode(app_name), "disabled")
                self.assertEqual(json.loads(self.settings_files[app_name].read_text(encoding="utf-8")), loaded)

    def test_explicit_overrides_roundtrip_independently(self):
        for app_name in self.settings_files:
            with self.subTest(app_name=app_name):
                settings = {
                    "sleep_duration": 3605,
                    "missing_search_interval": 60,
                    "upgrade_search_interval": 86400,
                    "instances": [{"name": "Primary", "enabled": False}, {"name": "Secondary", "enabled": False}],
                }

                self.assertTrue(settings_manager.save_settings(app_name, settings))

                loaded = settings_manager.load_settings(app_name, use_cache=False)
                self.assertEqual(settings_manager.get_search_interval(app_name, "missing", loaded), 60)
                self.assertEqual(settings_manager.get_search_interval(app_name, "upgrade", loaded), 86400)
                self.assertEqual(loaded["instances"], settings["instances"])

    def test_null_and_missing_override_inherit_without_changing_legacy_value(self):
        for app_name in self.settings_files:
            with self.subTest(app_name=app_name):
                settings = {"sleep_duration": 30, "missing_search_interval": 120, "upgrade_search_interval": None}
                self.assertTrue(settings_manager.save_settings(app_name, settings))
                self.assertTrue(
                    settings_manager.update_settings(
                        app_name, lambda current: current.update({"missing_search_interval": None})
                    )
                )

                loaded = settings_manager.load_settings(app_name, use_cache=False)
                self.assertIsNone(loaded["missing_search_interval"])
                self.assertIsNone(loaded["upgrade_search_interval"])
                self.assertEqual(loaded["sleep_duration"], 30)
                self.assertEqual(settings_manager.get_search_interval(app_name, "missing"), 30)
                self.assertEqual(settings_manager.get_search_interval(app_name, "upgrade", {"sleep_duration": 30}), 30)

    def test_largest_safe_interval_roundtrips(self):
        for app_name in self.settings_files:
            with self.subTest(app_name=app_name):
                settings = {"sleep_duration": 900, "missing_search_interval": 2**53 - 1}

                self.assertTrue(settings_manager.save_settings(app_name, settings))
                self.assertEqual(settings_manager.get_search_interval(app_name, "missing"), 2**53 - 1)

    def test_invalid_save_is_rejected_without_changing_existing_file(self):
        invalid_values = (True, False, "60", "", 60.0, 0, -60, 59, [], {}, 2**53, 10**400)
        for app_name in self.settings_files:
            for key in ("missing_search_interval", "upgrade_search_interval"):
                for value in invalid_values:
                    with self.subTest(app_name=app_name, key=key, value=value):
                        original = {"sleep_duration": 3605, "instances": []}
                        self.write_settings(app_name, original)
                        original_bytes = self.settings_files[app_name].read_bytes()

                        saved = settings_manager.save_settings(app_name, {**original, key: value})

                        self.assertFalse(saved)
                        self.assertEqual(self.settings_files[app_name].read_bytes(), original_bytes)

    def test_invalid_update_does_not_persist_defaults_or_override(self):
        for app_name in self.settings_files:
            for invalid_value in ("120", 2**53, 10**400):
                with self.subTest(app_name=app_name, invalid_value=invalid_value):
                    self.write_settings(app_name, {"sleep_duration": 3605, "instances": []})
                    original_bytes = self.settings_files[app_name].read_bytes()

                    updated = settings_manager.update_settings(
                        app_name, lambda current: current.update({"missing_search_interval": invalid_value})
                    )

                    self.assertFalse(updated)
                    self.assertEqual(self.settings_files[app_name].read_bytes(), original_bytes)

    def test_invalid_update_does_not_create_a_settings_file(self):
        for app_name in self.settings_files:
            with self.subTest(app_name=app_name):
                updated = settings_manager.update_settings(
                    app_name, lambda current: current.update({"upgrade_search_interval": 0})
                )

                self.assertFalse(updated)
                self.assertFalse(self.settings_files[app_name].exists())

    def test_per_instance_interval_override_is_rejected(self):
        for app_name in self.settings_files:
            for key in ("missing_search_interval", "upgrade_search_interval"):
                with self.subTest(app_name=app_name, key=key):
                    original = {"sleep_duration": 3605, "instances": [{"name": "Primary", "enabled": False}]}
                    self.write_settings(app_name, original)
                    original_bytes = self.settings_files[app_name].read_bytes()

                    self.assertFalse(
                        settings_manager.save_settings(
                            app_name,
                            {**original, "instances": [{**original["instances"][0], key: 120}]},
                        )
                    )
                    self.assertFalse(
                        settings_manager.update_settings(
                            app_name, lambda current: current["instances"][0].update({key: None})
                        )
                    )
                    self.assertEqual(self.settings_files[app_name].read_bytes(), original_bytes)

    def test_validation_message_identifies_invalid_field_and_allowed_values(self):
        for app_name in self.settings_files:
            for key in ("missing_search_interval", "upgrade_search_interval"):
                with self.subTest(app_name=app_name, key=key):
                    message = settings_manager.validate_search_intervals(app_name, {key: 59})

                    self.assertIn(key, message)
                    self.assertIn("60", message)
                    self.assertIn("null", message)

    def test_validation_leaves_other_app_settings_unchanged(self):
        self.assertIsNone(settings_manager.validate_search_intervals("lidarr", {"missing_search_interval": "legacy"}))

    def test_invalid_existing_override_falls_back_to_legacy_interval(self):
        for invalid_value in (True, "120", 0, 59, 120.0, 2**53, 10**400):
            with self.subTest(invalid_value=invalid_value):
                settings = {"sleep_duration": 3605, "missing_search_interval": invalid_value}

                self.assertEqual(settings_manager.get_search_interval("sonarr", "missing", settings), 3605)


if __name__ == "__main__":
    unittest.main()
