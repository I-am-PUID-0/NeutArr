import sys
import unittest
from pathlib import Path
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from test_support import configure_test_environment

configure_test_environment()

from src.primary.apps.lidarr import api as lidarr_api
from src.primary.apps.lidarr import missing as lidarr_missing


class LidarrArtistSearchTests(unittest.TestCase):
    def test_artist_search_sends_one_artist_id(self):
        command = {"id": 501, "status": "queued"}

        with patch.object(lidarr_api, "arr_request", return_value=command) as request:
            result = lidarr_api.search_artist("http://lidarr.example", "test-key", 120, 42)

        self.assertIs(result, command)
        request.assert_called_once_with(
            "http://lidarr.example",
            "test-key",
            120,
            "command",
            method="POST",
            data={"name": "ArtistSearch", "artistId": 42},
        )

    def run_artist_missing_cycle(self, command_response, check_before_dispatch=None):
        settings = {
            "instance_name": "Primary",
            "api_url": "http://lidarr.example",
            "api_key": "test-key",
            "hunt_missing_mode": "artist",
            "hunt_missing_items": 1,
        }
        missing_albums = [
            {"id": 101, "artistId": 42, "title": "First Album"},
            {"id": 102, "artistId": 42, "title": "Second Album"},
        ]

        with (
            patch.object(lidarr_missing, "get_advanced_setting", side_effect=lambda name, default: default),
            patch.object(lidarr_missing, "check_state_reset"),
            patch.object(lidarr_missing, "is_processed", return_value=False),
            patch.object(lidarr_missing, "add_processed_id", return_value=True) as record_processed,
            patch.object(lidarr_missing, "increment_stat") as increment_stat,
            patch.object(lidarr_missing, "log_processed_media") as record_history,
            patch.object(lidarr_missing.time, "sleep"),
            patch.object(lidarr_api, "get_missing_albums", return_value=missing_albums),
            patch.object(lidarr_api, "get_artist_by_id", return_value={"artistName": "Example Artist"}),
        ):

            def dispatch(*args, **kwargs):
                if check_before_dispatch:
                    check_before_dispatch(record_processed, increment_stat, record_history)
                return command_response

            with patch.object(lidarr_api, "arr_request", side_effect=dispatch) as request:
                result = lidarr_missing.process_missing_albums(settings)

        request.assert_called_once()
        return result, record_processed, increment_stat, record_history

    def test_accepted_artist_dispatch_records_artist_albums_and_history_after_acceptance(self):
        calls_before_dispatch = []

        def capture_success_records(record_processed, increment_stat, record_history):
            calls_before_dispatch.append(
                (
                    list(record_processed.call_args_list),
                    list(increment_stat.call_args_list),
                    list(record_history.call_args_list),
                )
            )

        result, record_processed, increment_stat, record_history = self.run_artist_missing_cycle(
            {"id": 501, "status": "queued"}, capture_success_records
        )

        self.assertTrue(result)
        self.assertEqual(calls_before_dispatch, [([], [], [])])
        self.assertEqual(
            record_processed.call_args_list,
            [
                call("lidarr", "Primary", "42"),
                call("lidarr", "Primary", "101"),
                call("lidarr", "Primary", "102"),
            ],
        )
        increment_stat.assert_called_once_with("lidarr", "hunted")
        record_history.assert_called_once_with("lidarr", "Example Artist", 42, "Primary", "missing")

    def test_rejected_artist_dispatch_preserves_retry_state_and_omits_success_records(self):
        rejected_responses = [
            None,
            {},
            {"error": "Command rejected"},
            {"id": None},
            {"id": ""},
            {"id": 0},
            {"id": False},
            {"id": True},
            {"id": -1},
            {"id": "501"},
            {"id": 1.5},
        ]
        for command_response in rejected_responses:
            with self.subTest(command_response=command_response):
                result, record_processed, increment_stat, record_history = self.run_artist_missing_cycle(
                    command_response
                )

                self.assertFalse(result)
                record_processed.assert_not_called()
                increment_stat.assert_not_called()
                record_history.assert_not_called()


if __name__ == "__main__":
    unittest.main()
