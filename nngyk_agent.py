"""Refresh the Hungarian ONI clinical data, ECDC ERVISS, and wastewater snapshots."""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from typing import Iterable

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


def run_cycle(args: argparse.Namespace) -> int:
    print(f"Checking ONI respiratory surveillance reports: {INDEX_URL}")
    try:
        result = update_reports(args.output, sync_all=args.sync_all)
    except (OSError, ValueError) as error:
        print(f"[error] Failed to update ONI clinical data: {error}", file=sys.stderr)
        result = 1

    if not args.skip_erviss and args.erviss_url:
        try:
            args.erviss_output.parent.mkdir(parents=True, exist_ok=True)
            args.erviss_csv_copy.parent.mkdir(parents=True, exist_ok=True)
            print(f"Fetching ERVISS SARI CSV: {args.erviss_url}")
            fetch_erviss(["--url", args.erviss_url, "--output", str(args.erviss_output), "--csv-copy", str(args.erviss_csv_copy)])
        except (OSError, ValueError) as error:
            print(f"[warn] Failed to fetch ERVISS SARI data: {error}", file=sys.stderr)
    if not args.skip_wastewater and args.wastewater_url:
        try:
            print(f"Fetching NNGYK wastewater data: {args.wastewater_url}")
            fetch_wastewater(["--url", args.wastewater_url, "--output", str(args.wastewater_output)])
        except (OSError, ValueError) as error:
            print(f"[warn] Failed to fetch NNGYK wastewater data: {error}", file=sys.stderr)
    return result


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
