import json
import tempfile
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from unittest import mock

import data_freshness
import nngyk_agent
from data_freshness import overdue, record_changes


class OverdueTests(unittest.TestCase):
    def test_current_feed_is_not_overdue(self) -> None:
        # W47 2026 ended Sunday 22 November; W48 is not due until mid-December.
        self.assertIsNone(overdue("oni", (2026, 47), date(2026, 12, 3)))
        self.assertIsNone(overdue("oni", (2026, 47), date(2026, 12, 12)))

    def test_missed_week_becomes_overdue_after_grace(self) -> None:
        # W48 ended 29 November; from 13 December (14 days on) it counts as missing.
        self.assertIn("2026-W48", overdue("erviss", (2026, 47), date(2026, 12, 13)))

    def test_holiday_weeks_are_not_expected(self) -> None:
        # Latest W51; W52 and W1 are skipped over Christmas, so only W2 is awaited.
        self.assertIsNone(overdue("oni", (2026, 51), date(2027, 1, 20)))
        self.assertIn("2027-W02", overdue("oni", (2026, 51), date(2027, 1, 31)))

    def test_outage_before_christmas_is_still_reported(self) -> None:
        self.assertIn("2026-W48", overdue("oni", (2026, 47), date(2026, 12, 24)))

    def test_oni_summer_break_is_not_expected(self) -> None:
        self.assertIsNone(overdue("oni", (2026, 20), date(2026, 8, 15)))
        self.assertIn("2026-W40", overdue("oni", (2026, 20), date(2026, 10, 20)))
        # Wastewater and ERVISS publish all year.
        self.assertIsNotNone(overdue("wastewater", (2026, 20), date(2026, 8, 15)))

    def test_unreadable_feed_is_overdue(self) -> None:
        self.assertEqual(overdue("erviss", None, date(2026, 12, 3)), "no data could be read")


class RecordChangesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.status = root / "data_status.json"
        files = {
            "oni": (root / "oni.json", [{"year": 2026, "week": 47}]),
            "erviss": (root / "erviss.json", {"latest_year": 2026, "latest_week": 47}),
            "wastewater": (root / "wastewater.json", {"latest_year": 2026, "latest_week": 46}),
        }
        for path, payload in files.values():
            path.write_text(json.dumps(payload), encoding="utf-8")
        patcher = mock.patch.dict(data_freshness.SOURCES, {name: (path, name) for name, (path, _) in files.items()})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.directory.cleanup)

    def test_stamps_only_changed_sources_and_skips_no_op_writes(self) -> None:
        first = datetime(2026, 12, 3, 10, tzinfo=timezone.utc)
        self.assertTrue(record_changes(set(), self.status, now=first))
        self.assertFalse(record_changes(set(), self.status, now=datetime(2026, 12, 3, 13, tzinfo=timezone.utc)))

        later = datetime(2026, 12, 4, 9, tzinfo=timezone.utc)
        self.assertTrue(record_changes({"wastewater"}, self.status, now=later))
        status = json.loads(self.status.read_text(encoding="utf-8"))
        self.assertEqual(status["oni"], {"latest_week": "2026-W47", "changed_at": first.isoformat(timespec="seconds")})
        self.assertEqual(status["wastewater"]["changed_at"], later.isoformat(timespec="seconds"))
        self.assertEqual(status["wastewater"]["latest_week"], "2026-W46")


class RunSourceTests(unittest.TestCase):
    def test_failing_source_is_reported_without_stopping_others(self) -> None:
        failures: list[str] = []
        changed: set[str] = set()
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "feed.json"

            def broken() -> int:
                raise OSError("HTTP Error 403: Forbidden")

            def working() -> int:
                target.write_text("{}", encoding="utf-8")
                return 0

            nngyk_agent.run_source("oni", [target], broken, failures, changed)
            nngyk_agent.run_source("wastewater", [target], working, failures, changed)

        self.assertEqual(failures, ["oni"])
        self.assertEqual(changed, {"wastewater"})

    def test_nonzero_return_counts_as_failure(self) -> None:
        failures: list[str] = []
        nngyk_agent.run_source("erviss", [], lambda: 1, failures, set())
        self.assertEqual(failures, ["erviss"])


if __name__ == "__main__":
    unittest.main()
