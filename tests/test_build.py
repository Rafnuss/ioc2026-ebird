"""Unit tests for the pure helpers of the pipeline: python -m unittest discover tests"""

import unittest

from pipeline.build import haversine_km, session_overlap_min
from pipeline.fetch import _parse_checklist

BLOCKS = {"2026-12-02": [(510, 600, "Plenary"), (600, 810, "Symposia")]}  # 08:30-10:00, 10:00-13:30


class TestHelpers(unittest.TestCase):
    def test_haversine(self):
        self.assertAlmostEqual(haversine_km(0, 0, 0, 1), 111.2, places=0)
        self.assertIsNone(haversine_km(None, 0, 0, 0))

    def test_session_overlap(self):
        # 06:00-08:00: before the talks
        self.assertEqual(session_overlap_min("2026-12-02", "06:00", 2, BLOCKS), 0)
        # 08:00-09:00: 30 minutes into the plenary
        self.assertEqual(session_overlap_min("2026-12-02", "08:00", 1, BLOCKS), 30)
        # 09:00-14:00 spans plenary + symposia until 13:30
        self.assertEqual(session_overlap_min("2026-12-02", "09:00", 5, BLOCKS), 270)
        # no time, no duration, or a day without talks
        self.assertEqual(session_overlap_min("2026-12-02", None, 1, BLOCKS), 0)
        self.assertEqual(session_overlap_min("2026-12-02", "09:00", None, BLOCKS), 0)
        self.assertEqual(session_overlap_min("2026-11-25", "09:00", 1, BLOCKS), 0)

    def test_parse_checklist(self):
        c = {
            "subId": "S1", "locId": "L1", "obsDt": "2026-12-02 22:58", "obsTimeValid": True,
            "allObsReported": False, "numSpecies": 2, "userDisplayName": "A B",
            "subAux": [{"fieldName": "nocturnal", "auxCode": "1"}],
            "obs": [
                {"speciesCode": "brnowl", "howManyAtleast": 2, "howManyStr": "2", "obsId": "O1", "present": False},
                {"speciesCode": "ferpyg", "howManyStr": "X", "obsId": "O2", "present": True},
            ],
        }
        row, obs = _parse_checklist(c)
        self.assertEqual(row["obs_time"], "22:58")
        self.assertEqual(row["nocturnal"], 1)
        self.assertEqual(row["all_obs_reported"], 0)
        self.assertEqual(obs[0]["how_many"], 2)
        self.assertIsNone(obs[1]["how_many"])
        self.assertEqual(obs[1]["present"], 1)


if __name__ == "__main__":
    unittest.main()


class TestRefreshPolicy(unittest.TestCase):
    def test_max_age(self):
        import datetime as dt
        from unittest import mock

        from pipeline import fetch

        today = dt.date(2026, 12, 20)
        noon = dt.datetime.combine(today, dt.time(12), fetch.TZ)
        with mock.patch.object(fetch, "today_local", return_value=today), \
                mock.patch.object(fetch, "_now", return_value=noon):
            self.assertEqual(fetch._max_age(today - dt.timedelta(days=2)), fetch.RECENT_MAX_AGE)
            self.assertEqual(fetch._max_age(today - dt.timedelta(days=10)), 24 * 3600)
            # Settled 5 days ago: a copy cached before then is refetched once, a newer one kept.
            age = fetch._max_age(today - dt.timedelta(days=fetch.SETTLE_DAYS + 5))
            self.assertGreater(age, 4 * 86400)
            self.assertLess(age, 6 * 86400)
