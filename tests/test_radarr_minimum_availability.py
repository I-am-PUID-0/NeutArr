import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from test_support import configure_test_environment

configure_test_environment()

from src.primary.apps.radarr.missing import movie_is_available_in_radarr


class RadarrMinimumAvailabilityTests(unittest.TestCase):
    def test_movie_reported_available_is_kept(self):
        self.assertTrue(movie_is_available_in_radarr({"id": 1, "isAvailable": True}))

    def test_movie_reported_unavailable_is_skipped(self):
        self.assertFalse(movie_is_available_in_radarr({"id": 1, "isAvailable": False}))

    def test_movie_without_the_field_is_treated_as_available(self):
        # Older Radarr builds do not expose isAvailable; behaviour must not change for them.
        self.assertTrue(movie_is_available_in_radarr({"id": 1}))

    def test_filter_only_drops_unavailable_movies(self):
        movies = [
            {"id": 1, "title": "Released", "isAvailable": True},
            {"id": 2, "title": "Still in cinemas", "isAvailable": False},
            {"id": 3, "title": "Legacy build"},
        ]

        kept = [movie["id"] for movie in movies if movie_is_available_in_radarr(movie)]

        self.assertEqual(kept, [1, 3])


if __name__ == "__main__":
    unittest.main()
