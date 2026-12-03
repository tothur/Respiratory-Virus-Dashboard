"""Report whether each data feed is current; exit with status 3 when any feed is overdue.

The data workflow runs this after every update and opens a GitHub issue while a feed is
overdue (closing it again once the feed recovers), so a broken source is noticed without
anyone having to watch the dashboard.
"""
from __future__ import annotations

import argparse
import sys
from datetime import date, datetime, timezone

from data_freshness import SOURCES, latest_week, overdue, read_status, week_label

STALE_EXIT = 3


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--today", type=date.fromisoformat, help="Evaluate as of this date (for testing)")
    args = parser.parse_args(argv)
    today = args.today or datetime.now(timezone.utc).date()

    status = read_status()
    lines = ["| Source | Newest week | Data last changed | Status |", "|---|---|---|---|"]
    stale = []
    for source, (_, label) in SOURCES.items():
        week = latest_week(source)
        problem = overdue(source, week, today)
        changed = (status.get(source) or {}).get("changed_at") or "unknown"
        lines.append(f"| {label} | {week_label(week) or '–'} | {changed} | {'**overdue**: ' + problem if problem else 'current'} |")
        if problem:
            stale.append(label)

    print("\n".join(lines))
    if stale:
        print(f"\nOverdue as of {today.isoformat()}: {', '.join(stale)}.")
        return STALE_EXIT
    return 0


if __name__ == "__main__":
    sys.exit(main())
