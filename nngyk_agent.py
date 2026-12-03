"""Refresh the Hungarian ONI clinical data, ECDC ERVISS, and wastewater snapshots."""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from typing import Callable, Iterable

from data_freshness import SOURCES, STATUS_PATH, record_changes
from erviss_sari_fetch import DEFAULT_CSV_COPY, DEFAULT_OUTPUT as ERVISS_OUTPUT, DEFAULT_URL as ERVISS_URL, main as fetch_erviss
from oni_respiratory import INDEX_URL, update_reports
from wastewater_fetch import DEFAULT_OUTPUT as WASTEWATER_OUTPUT, DEFAULT_URL as WASTEWATER_URL, main as fetch_wastewater

DEFAULT_INTERVAL_HOURS = 3


def parse_args(argv: Iterable[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("nngyk_all.json"), help="Hungarian clinical JSON path")
    parser.add_argument("--interval-hours", type=float, default=DEFAULT_INTERVAL_HOURS, help="Polling interval when looping")
    parser.add_argument("--once", action="store_true", help="Refresh the snapshots once and exit")
    parser.add_argument("--sync-all", action="store_true", help="Reprocess every report linked from the ONI index")
    parser.add_argument("--incremental", action="store_true", help=argparse.SUPPRESS)  # Incremental refresh is now the default.
    parser.add_argument("--skip-erviss", action="store_true", help="Disable fetching ERVISS SARI data")
    parser.add_argument("--erviss-url", default=ERVISS_URL, help="CSV URL for ERVISS SARI virological EU/EEA data")
    parser.add_argument("--erviss-output", type=Path, default=Path(ERVISS_OUTPUT), help="ERVISS JSON path")
    parser.add_argument("--erviss-csv-copy", type=Path, default=Path(DEFAULT_CSV_COPY), help="ERVISS CSV copy path")
    parser.add_argument("--skip-wastewater", action="store_true", help="Disable fetching the wastewater snapshot")
    parser.add_argument("--wastewater-url", default=WASTEWATER_URL, help="NNGYK wastewater report URL")
    parser.add_argument("--wastewater-output", type=Path, default=Path(WASTEWATER_OUTPUT), help="Wastewater JSON path")
    return parser.parse_args(argv)


def file_bytes(path: Path) -> bytes | None:
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def run_source(name: str, paths: list[Path], step: Callable[[], int | None], failures: list[str], changed: set[str]) -> None:
    """Run one source's refresh on its own, so a failing source cannot hold back the others."""
    before = [file_bytes(path) for path in paths]
    try:
        code = step()
    except Exception as error:  # noqa: BLE001 - any failure here is reported and the next source still runs
        print(f"[error] {name}: {error}", file=sys.stderr)
        code = 1
    if code:
        failures.append(name)
    if [file_bytes(path) for path in paths] != before:
        changed.add(name)


def run_cycle(args: argparse.Namespace) -> int:
    failures: list[str] = []
    changed: set[str] = set()

    print(f"Checking ONI respiratory surveillance reports: {INDEX_URL}")
    run_source("oni", [args.output], lambda: update_reports(args.output, sync_all=args.sync_all), failures, changed)

    if not args.skip_erviss and args.erviss_url:
        args.erviss_output.parent.mkdir(parents=True, exist_ok=True)
        args.erviss_csv_copy.parent.mkdir(parents=True, exist_ok=True)
        print(f"Fetching ERVISS SARI CSV: {args.erviss_url}")
        run_source("erviss", [args.erviss_output], lambda: fetch_erviss(
            ["--url", args.erviss_url, "--output", str(args.erviss_output), "--csv-copy", str(args.erviss_csv_copy)]), failures, changed)

    if not args.skip_wastewater and args.wastewater_url:
        print(f"Fetching NNGYK wastewater data: {args.wastewater_url}")
        run_source("wastewater", [args.wastewater_output], lambda: fetch_wastewater(
            ["--url", args.wastewater_url, "--output", str(args.wastewater_output)]), failures, changed)

    if args.output == SOURCES["oni"][0] and record_changes(changed):
        print(f"Recorded new data for: {', '.join(sorted(changed)) or 'none'} in {STATUS_PATH}")
    print(f"Changed: {', '.join(sorted(changed)) or 'nothing'}. Failed: {', '.join(failures) or 'nothing'}.")
    return 1 if failures else 0


def main(argv: Iterable[str] | None = None) -> int:
    args = parse_args(argv)
    if args.once:
        return run_cycle(args)
    print(f"Polling ONI every {args.interval_hours} hours. Output: {args.output}")
    while True:
        run_cycle(args)
        time.sleep(max(int(args.interval_hours * 3600), 60))


if __name__ == "__main__":
    raise SystemExit(main())
