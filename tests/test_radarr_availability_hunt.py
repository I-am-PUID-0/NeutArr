import sys
import unittest
from pathlib import Path
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from test_support import configure_test_environment

configure_test_environment()

from src.primary.apps.radarr import missing


def make_movie(movie_id, **fields):
    return {"id": movie_id, "title": f"Example Movie {movie_id}", "year": 2026, **fields}


class RadarrAvailabilityHuntTests(unittest.TestCase):
    def setUp(self):
        self.settings = {
            "api_url": "http://radarr.example",
            "api_key": "test-api-key",
            "instance_name": "Example Radarr",
            "hunt_missing_movies": 10,
            "skip_future_releases": False,
        }
        self.get_movies = self.enterContext(patch.object(missing.radarr_api, "get_movies_with_missing"))
        self.search = self.enterContext(patch.object(missing.radarr_api, "movie_search", return_value=123))
        self.get_delay = self.enterContext(
            patch.object(missing.radarr_api, "get_availability_delay_days", return_value=0)
        )
        self.was_processed = self.enterContext(patch.object(missing, "is_processed", return_value=False))
        self.mark_processed = self.enterContext(patch.object(missing, "add_processed_id", return_value=True))
        self.history = self.enterContext(patch.object(missing, "log_processed_media"))
        self.media_details = self.enterContext(patch.object(missing, "build_media_details", return_value={}))
        self.increment_stat = self.enterContext(patch.object(missing, "increment_stat"))
        self.enterContext(patch.object(missing, "get_advanced_setting", side_effect=lambda setting, default: default))
        self.enterContext(patch.object(missing, "radarr_logger"))

    def run_hunt(self, movies, **settings):
        self.get_movies.return_value = movies
        return missing.process_missing_movies({**self.settings, **settings}, lambda: False)

    def assert_only_processed(self, *movie_ids):
        self.assertEqual(
            self.search.call_args_list,
            [call("http://radarr.example", "test-api-key", 120, [movie_id]) for movie_id in movie_ids],
        )
        self.assertEqual(
            self.was_processed.call_args_list,
            [call("radarr", "Example Radarr", str(movie_id)) for movie_id in movie_ids],
        )
        self.assertEqual(
            self.mark_processed.call_args_list,
            [call("radarr", "Example Radarr", str(movie_id)) for movie_id in movie_ids],
        )
        self.assertEqual([entry.args[2] for entry in self.history.call_args_list], list(movie_ids))
        self.assertEqual([entry.args[1]["id"] for entry in self.media_details.call_args_list], list(movie_ids))
        self.assertEqual(self.increment_stat.call_args_list, [call("radarr", "hunted")] * len(movie_ids))

    def test_minimum_availability_is_enabled_when_setting_is_absent(self):
        movies = [make_movie(1, isAvailable=False), make_movie(2, isAvailable=True)]

        self.assertTrue(self.run_hunt(movies))

        self.assert_only_processed(2)
        self.get_delay.assert_not_called()

    def test_legacy_movie_without_availability_field_is_still_searched(self):
        movie = make_movie(1)

        self.assertTrue(self.run_hunt([movie]))

        self.assert_only_processed(1)

    def test_explicit_false_allows_searching_unavailable_movies(self):
        movies = [make_movie(1, isAvailable=False), make_movie(2, isAvailable=True)]

        self.assertTrue(self.run_hunt(movies, respect_minimum_availability=False))

        self.assert_only_processed(1, 2)

    def test_both_filters_require_availability_and_a_selected_release_date(self):
        movies = [
            make_movie(1, isAvailable=False, digitalRelease="2000-01-01T00:00:00Z"),
            make_movie(2, isAvailable=True, digitalRelease="2999-01-01T00:00:00Z"),
            make_movie(3, isAvailable=True, digitalRelease="2000-01-01T00:00:00Z"),
            make_movie(4, digitalRelease="2000-01-01T00:00:00Z"),
            make_movie(5, isAvailable=True),
        ]

        self.assertTrue(
            self.run_hunt(
                movies,
                respect_minimum_availability=True,
                skip_future_releases=True,
                release_types=["digital"],
            )
        )

        self.assert_only_processed(3, 4)
        self.get_delay.assert_called_once_with("http://radarr.example", "test-api-key", 120)

    def test_disabling_availability_filter_preserves_release_date_filter(self):
        movies = [
            make_movie(1, isAvailable=False, digitalRelease="2000-01-01T00:00:00Z"),
            make_movie(2, isAvailable=True, digitalRelease="2999-01-01T00:00:00Z"),
        ]

        self.assertTrue(
            self.run_hunt(
                movies,
                respect_minimum_availability=False,
                skip_future_releases=True,
                release_types=["digital"],
            )
        )

        self.assert_only_processed(1)

    def test_no_available_movies_leaves_search_state_history_and_stats_untouched(self):
        movies = [make_movie(1, isAvailable=False), make_movie(2, isAvailable=False)]

        self.assertFalse(self.run_hunt(movies))

        self.assert_only_processed()

    def test_unavailable_movies_are_removed_before_random_selection(self):
        unavailable = make_movie(1, isAvailable=False)
        available = [make_movie(2, isAvailable=True), make_movie(3, isAvailable=True)]

        with patch.object(missing.random, "sample", return_value=[available[1]]) as select:
            self.assertTrue(self.run_hunt([unavailable, *available], hunt_missing_movies=1))

        select.assert_called_once_with(available, 1)
        self.assertEqual(
            self.was_processed.call_args_list,
            [call("radarr", "Example Radarr", "2"), call("radarr", "Example Radarr", "3")],
        )
        self.search.assert_called_once_with("http://radarr.example", "test-api-key", 120, [3])
        self.mark_processed.assert_called_once_with("radarr", "Example Radarr", "3")
        self.assertEqual([entry.args[2] for entry in self.history.call_args_list], [3])
        self.assertEqual([entry.args[1]["id"] for entry in self.media_details.call_args_list], [3])
        self.increment_stat.assert_called_once_with("radarr", "hunted")


if __name__ == "__main__":
    unittest.main()
