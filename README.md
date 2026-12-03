# Respiratory Virus Dashboard

A static browser dashboard for Hungarian ONI respiratory surveillance with EU/EEA ERVISS context. The page includes bilingual UI and theme controls alongside weekly signals, alerts, and trend charts.

Live dashboard: https://tothur.github.io/Respiratory-Virus-Dashboard/

## What you see on the page

- **Header controls:** Theme, language, and season selector.
- **Alerts:** ILI threshold status plus leading virus by positivity (Hungary and EU/EEA).
- **Season at a glance:** Peak vs latest, 3-week slope, WoW change, season phase, season-to-date burden, and severity ratios.
- **Metric cards:** Total cases, peak week, latest week cases, SARI admissions, and SARI ICU.
- **Weekly trend signals:** Which pathogens are surging or easing.
- **ILI + SARI trend charts:** Weekly ILI curve and SARI admissions/ICU load.
- **Historical comparisons:** Prior-season vs current-season charts (when multiple seasons are available).
- **Virology panels:** Hungary sentinel detections/positivity with pathogen picker, plus EU/EEA detections and positivity.
- **Accessible data table:** Full record list with sorting and context columns.

Open `index.html` in a browser to see the full layout with the bundled sample; if `nngyk_all.json` exists, it replaces the sample with parsed bulletin data.  
Hungarian UI: open `index.html?lang=hu` (or `index.hu.html`, which redirects with the same language toggle).  
If `erviss_data/erviss_sari.json` exists, EU/EEA detection and positivity panels will populate automatically.

## Running locally

1. Open `index.html` directly in a modern browser, or serve the folder with any static file server.
2. Select the season to update the visuals and table. The dashboard reads ONI observations from `nngyk_all.json`.

Legacy static dashboard files were archived to `archive/legacy-dashboard-2026-02-07/`.

## Serving over HTTP

If you prefer hitting the dashboard via `http://localhost:8000`, you can serve the repo root with Python’s built-in static server:

```bash
cd /workspaces/Respiratory-Virus-Dashboard
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8000/index.html` in your browser. Any updated `nngyk_all.json` or `erviss_data/erviss_sari.json` files will be read on refresh.

If you change the React frontend in `new-dashboard/` and want to refresh the published root site locally, rebuild and sync the generated files back to the repo root:

```bash
cd new-dashboard
npm install
npm run build
cd ..
python3 scripts/sync_frontend_dist.py --dist new-dashboard/dist --repo-root .
```

## Connecting real data (one-shot or continuous)

The updater reads the Hungarian HTML reports linked from the [ONI integrated surveillance index](https://nngyk.gov.hu/hu/integralt-felugyeleti-rendszer-eredmenyei.html). Install dependencies with `python3 -m pip install -r requirements.txt`.

```bash
# Refresh clinical, ERVISS and wastewater data.
python3 nngyk_agent.py --once

# continuous: poll every 3 hours (default) and include ERVISS EU/EEA virology
python3 nngyk_agent.py --interval-hours 3

# Reprocess the full ONI index.
python3 nngyk_agent.py --sync-all --once

# Refresh the two clinical sources.
python3 nngyk_agent.py --once --skip-wastewater
```

Normal runs revisit the most recent eight reports and any indexed weeks without an ONI entry. The importer resolves overlapping rows by ISO week, preferring the report for that week. Each imported week in `nngyk_all.json` records its source URLs. The four archived weeks without usable observations in the integrated index retain their existing bulletin entries.

The national data include reported ARI and ILI consultation estimates and rates, SARI and intensive-care admissions, and primary-care sentinel virology. Interseasonal reports often provide consultation rates only, so their count cells are blank. Published age-specific rates are stored separately from case shares. Sentinel positivity uses the reported percentage when present and otherwise uses the positive count and test denominator from the same observation.

Downloadable historical bulletins and the old PDF utilities are retained for archival use.

### EU/EEA ERVISS SARI feed (virological detections + positivity)

The agent now also pulls weekly EU/EEA SARI virological data from the ERVISS GitHub CSV:
https://github.com/EU-ECDC/Respiratory_viruses_weekly_data/blob/main/data/SARITestsDetectionsPositivity.csv

You can run it standalone if you only need the EU feed:

```bash
python3 erviss_sari_fetch.py \
  --url https://raw.githubusercontent.com/EU-ECDC/Respiratory_viruses_weekly_data/main/data/SARITestsDetectionsPositivity.csv \
  --output erviss_data/erviss_sari.json \
  --csv-copy erviss_data/SARITestsDetectionsPositivity.csv
```

The loader keeps EU/EEA SARI virological observations across all years published in the CSV. Use `--year` to restrict the ISO years. The dashboard uses `erviss_sari.json` in the EU/EEA detections and positivity panels.

Shape of each row in `nngyk_all.json` payload:

```js
{
  dataset: "NNGYK",
  year: 2025,
  virus: "ILI (flu-like illness)",
  week: 46,
  cases: 1234,
  region: "National"
}
```

The dashboard automatically recalculates totals, season-at-a-glance metrics, and all ILI/SARI charts when `nngyk_all.json` is present. It also loads `wastewater.json`, a separate NNGYK national wastewater snapshot for influenza A/B, SARS-CoV-2 and RSV. Wastewater concentrations remain distinct from clinical and sentinel indicators.

To refresh only the wastewater snapshot, run:

```bash
python3 wastewater_fetch.py --output wastewater.json
```

The wastewater values are provisional weekly results. The dashboard links to the official source and does not translate genome-copy concentrations into estimated case counts.

### Seasonal influenza alerting

The dashboard computes the latest ILI total for the selected season. If the most recent week exceeds the default alert threshold of 28,900 cases (≈289/100k for a ~10M population), a warning banner appears above the metric cards. Adjust the threshold in `new-dashboard/src/data/adapter.ts` (`ILI_THRESHOLD`) to match official guidance.

## Background scheduling

- macOS (simple terminal background):  
  `nohup python3 nngyk_agent.py --interval-hours 3 > ~/nngyk_agent.log 2>&1 &`

- Cron (Ubuntu/server): add an entry such as  
  `0 */3 * * * cd /path/to/dashboard && /usr/bin/python3 nngyk_agent.py --once >> /var/log/nngyk_agent.log 2>&1`

- systemd timer: point the service to run `nngyk_agent.py --once` every 3 hours and keep state/output in the project directory.

## Feature ideas you can add next

- **Hover comparisons:** Add chart tooltips that show week-over-week deltas and the previous season’s value for the same week to spotlight unusual jumps.
- **Print/export mode:** Provide a “Download snapshot” button that exports the current filters into a PDF (using `window.print` or a client-side PDF library) for briefing packets.
- **Mobile-first refinements:** Introduce a single-column layout breakpoint for the cards/charts and larger touch targets on filters to keep the view readable on phones.
