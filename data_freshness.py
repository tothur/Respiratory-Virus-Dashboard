"""How current each data feed is: the newest ISO week it holds, and whether that is overdue.

Shared by the updater (which records when each feed last changed in data_status.json) and by
check_freshness.py (which raises an alert when a feed has stopped updating).
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

STATUS_PATH = Path("data_status.json")

# Each source: its data file and the label used in alerts.
SOURCES = {
    "oni": (Path("nngyk_all.json"), "ONI weekly report (Hungary)"),
    "erviss": (Path("erviss_data/erviss_sari.json"), "ECDC ERVISS (EU/EEA)"),
    "wastewater": (Path("wastewater.json"), "NNGYK wastewater"),
}


def latest_week(source: str, path: Path | None = None) -> tuple[int, int] | None:
    path = path or SOURCES[source][0]
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return None
    if isinstance(payload, list):
        weeks = [(entry["year"], entry["week"]) for entry in payload
                 if isinstance(entry, dict) and isinstance(entry.get("year"), int) and isinstance(entry.get("week"), int)]
        return max(weeks, default=None)
    if isinstance(payload, dict) and isinstance(payload.get("latest_year"), int) and isinstance(payload.get("latest_week"), int):
        return payload["latest_year"], payload["latest_week"]
    return None


def week_label(week: tuple[int, int] | None) -> str | None:
    return None if week is None else f"{week[0]}-W{week[1]:02d}"


def week_end(week: tuple[int, int]) -> date:
    return date.fromisocalendar(week[0], week[1], 7)


# A week's data normally appears 4-5 days after the week ends (ONI and wastewater on Thursday,
# ERVISS on Friday). A week counts as missing once it ended more than GRACE_DAYS ago and the
# feed still does not have it: that allows a release to slip by more than a week before an
# alert, so a late report never raises one.
GRACE_DAYS = 14
# Weeks the sources routinely skip: the Christmas and New Year break (ONI skipped W52 and W1
# in 2025/26), and for ONI the summer outside the respiratory season (no reports W21-W39).
HOLIDAY_WEEKS = {52, 53, 1}
ONI_OFF_SEASON_WEEKS = range(21, 40)


def expected(source: str, week: tuple[int, int]) -> bool:
    if week[1] in HOLIDAY_WEEKS:
        return False
    return not (source == "oni" and week[1] in ONI_OFF_SEASON_WEEKS)


def overdue(source: str, week: tuple[int, int] | None, today: date) -> str | None:
    """Why the feed counts as stale today, or None when it is current or not expected to update."""
    if week is None:
        return "no data could be read"
    missing = []
    cursor = week_end(week) + timedelta(days=7)
    while cursor <= today - timedelta(days=GRACE_DAYS):
        iso = cursor.isocalendar()
        if expected(source, (iso.year, iso.week)):
            missing.append(week_label((iso.year, iso.week)))
        cursor += timedelta(days=7)
    if missing:
        return f"newest week is {week_label(week)}; {', '.join(missing[:3])}{'…' if len(missing) > 3 else ''} should have been published by now"
    return None


def read_status(path: Path = STATUS_PATH) -> dict:
    try:
        status = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}
    return status if isinstance(status, dict) else {}


def record_changes(changed: set[str], path: Path = STATUS_PATH, now: datetime | None = None) -> bool:
    """Note the newest week of every source, and stamp changed_at on those whose data changed.

    The file is rewritten only when something in it differs, so a run that finds nothing new
    leaves the repository untouched. Returns True when the file was written.
    """
    now = now or datetime.now(timezone.utc)
    status = read_status(path)
    updated = {}
    for source in SOURCES:
        previous = status.get(source) if isinstance(status.get(source), dict) else {}
        changed_at = now.isoformat(timespec="seconds") if source in changed or not previous.get("changed_at") else previous["changed_at"]
        updated[source] = {"latest_week": week_label(latest_week(source)), "changed_at": changed_at}
    if updated == status:
        return False
    path.write_text(json.dumps(updated, indent=2) + "\n", encoding="utf-8")
    return True

