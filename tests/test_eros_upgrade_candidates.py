import sys
import unittest
from pathlib import Path
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from test_support import configure_test_environment

configure_test_environment()

from src.primary.apps.eros.api import get_quality_upgrades


def make_movie(movie_id, cutoff_not_met=True, monitored=True, has_file=True):
    return {
        "id": movie_id,
        "monitored": monitored,
        "hasFile": has_file,
        "movieFile": {"qualityCutoffNotMet": cutoff_not_met},
    }


class ErosUpgradeCandidateTests(unittest.TestCase):
    def get_candidates(self, response, monitored_only=True):
        with patch("src.primary.apps.eros.api.arr_request", return_value=response) as request:
            candidates = get_quality_upgrades("http://eros.example", "apikey", 120, monitored_only)

        request.assert_called_once_with("http://eros.example", "apikey", 120, "movie")
        return candidates

    def test_nested_cutoff_flag_selects_only_unmet_movies_for_both_response_formats(self):
        unmet = make_movie(1)
        met = make_movie(2, cutoff_not_met=False)

        for response in ([unmet, met], {"records": [unmet, met]}):
            with self.subTest(response_type=type(response).__name__):
                candidates = self.get_candidates(response)

                self.assertEqual(candidates, [unmet])
                self.assertIs(candidates[0], unmet)

    def test_top_level_cutoff_flag_remains_supported(self):
        unmet = {"id": 1, "monitored": True, "hasFile": True, "qualityCutoffNotMet": True}
        met = {**unmet, "id": 2, "qualityCutoffNotMet": False}

        for response in ([unmet, met], {"records": [unmet, met]}):
            with self.subTest(response_type=type(response).__name__):
                self.assertEqual(self.get_candidates(response), [unmet])

    def test_true_cutoff_flag_in_either_location_is_supported(self):
        nested_unmet = {**make_movie(1), "qualityCutoffNotMet": False}
        top_level_unmet = {**make_movie(2, cutoff_not_met=False), "qualityCutoffNotMet": True}

        self.assertEqual(self.get_candidates([nested_unmet, top_level_unmet]), [nested_unmet, top_level_unmet])

    def test_missing_and_null_movie_file_data_do_not_hide_other_candidates(self):
        missing_file_data = {"id": 1, "monitored": True, "hasFile": True}
        null_file_data = {**missing_file_data, "id": 2, "movieFile": None}
        empty_file_data = {**missing_file_data, "id": 3, "movieFile": {}}
        missing_cutoff_data = {**missing_file_data, "id": 4, "movieFile": {"id": 42}}
        null_cutoff = make_movie(5, cutoff_not_met=None)
        unmet = make_movie(6)

        self.assertEqual(
            self.get_candidates(
                [missing_file_data, null_file_data, empty_file_data, missing_cutoff_data, null_cutoff, unmet]
            ),
            [unmet],
        )

    def test_top_level_cutoff_flag_is_kept_with_null_movie_file(self):
        movie = {"id": 1, "monitored": True, "hasFile": True, "qualityCutoffNotMet": True, "movieFile": None}

        self.assertEqual(self.get_candidates([movie]), [movie])

    def test_movies_without_files_are_not_upgrade_candidates(self):
        missing = {**make_movie(1, has_file=False), "qualityCutoffNotMet": True}
        absent_file_flag = make_movie(2)
        absent_file_flag.pop("hasFile")

        self.assertEqual(self.get_candidates([missing, absent_file_flag]), [])

    def test_monitored_only_preserves_existing_filter_for_nested_candidates(self):
        monitored = make_movie(1)
        unmonitored = make_movie(2, monitored=False)
        missing_monitored_flag = make_movie(3)
        missing_monitored_flag.pop("monitored")
        movies = [monitored, unmonitored, missing_monitored_flag]

        self.assertEqual(self.get_candidates(movies, monitored_only=True), [monitored])
        self.assertEqual(self.get_candidates(movies, monitored_only=False), movies)

    def test_scene_endpoint_failure_uses_movie_cutoff_filter(self):
        monitored = make_movie(1)
        unmonitored = make_movie(2, monitored=False)
        met = make_movie(3, cutoff_not_met=False)

        with patch(
            "src.primary.apps.eros.api.arr_request", side_effect=[None, [monitored, unmonitored, met]]
        ) as request:
            candidates = get_quality_upgrades("http://eros.example", "apikey", 120, True, "scene")

        self.assertEqual(candidates, [monitored])
        self.assertEqual(
            request.call_args_list,
            [
                call("http://eros.example", "apikey", 120, "scene/cutoff?pageSize=1000"),
                call("http://eros.example", "apikey", 120, "movie"),
            ],
        )

    def test_scene_cutoff_response_keeps_existing_endpoint_semantics(self):
        scene = {"id": 1, "monitored": True}

        for response in ([scene], {"records": [scene]}):
            with self.subTest(response_type=type(response).__name__):
                with patch("src.primary.apps.eros.api.arr_request", return_value=response) as request:
                    candidates = get_quality_upgrades("http://eros.example", "apikey", 120, True, "scene")

                self.assertEqual(candidates, [scene])
                request.assert_called_once_with("http://eros.example", "apikey", 120, "scene/cutoff?pageSize=1000")

    def test_failed_movie_request_preserves_failure_result(self):
        self.assertIsNone(self.get_candidates(None))


if __name__ == "__main__":
    unittest.main()
