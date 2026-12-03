import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { EChartsPanel } from "../components/EChartsPanel";
import { Sparkline } from "../components/Sparkline";
import { buildBriefingTrend, niceCeil, trendColors, type Track } from "../charts/briefingTrend";
import { DETECTION_LIMIT_BAND, buildWastewaterTrendOption, wastewaterSeriesStyle } from "../charts/wastewaterTrend";
import { INFLUENZA_ALL_KEY } from "../data/adapter";
import type { DashboardSnapshot, VirologyDetectionRow, VirologyPositivityRow } from "../domain/model";
import { pathogenSeriesColor } from "../theme/pathogenColors";
import type { Copy, Language } from "./copy";
import {
  countMovement, delta, ERVISS_URL, MONITORED_VIRUSES, number, ONI_URL, pointMovement, positivitySeries, previousWeek,
  reportedDetections, reportedValue, streak, type ClinicalWeek, type Movement, virusLabel, weekLabel, weekPeriod, weekRank,
} from "./dashboard-data";

export interface SeasonData { snapshot: DashboardSnapshot; rows: ClinicalWeek[] }

export interface PageProps {
  snapshot: DashboardSnapshot;
  rows: ClinicalWeek[];
  /** The season before the selected one, for comparison lines. */
  previous: SeasonData | null;
  labels: Copy;
  language: Language;
  dark: boolean;
  compact: boolean;
}

type ClinicalMetric = "ili" | "ari" | "iliRate" | "ariRate" | "sari" | "icu";

/** Weeks of the previous season shown past the latest week on the Overview, to show where last season went next. */
const LOOK_AHEAD_WEEKS = 8;

function pointMap<T extends { week: number }>(rows: T[], read: (row: T) => number | null): Map<number, number | null> {
  return new Map(rows.map((row) => [row.week, read(row)]));
}

function latestMetric(rows: ClinicalWeek[], field: ClinicalMetric) {
  return rows.slice().reverse().find((row) => row[field] != null);
}

function weekBefore(rows: ClinicalWeek[], week: number, season: number) {
  const target = previousWeek(week, season);
  return rows.find((row) => row.week === target);
}

/** The comparison season within the respiratory season, W40 to W20. */
function inSeason(values: Map<number, number | null>) {
  return new Map([...values].filter(([week]) => week >= 40 || week <= 20));
}

function lookAhead(values: Map<number, number | null>, latestWeek: number, extra = LOOK_AHEAD_WEEKS) {
  return new Map([...values].filter(([week]) => weekRank(week) <= weekRank(latestWeek) + extra));
}

export function shortSeason(year: number) {
  return `${year}–${String(year + 1).slice(-2)}`;
}

function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
}

/* ---------- Small building blocks ---------- */

function Percent({ value, language }: { value: number | null; language: Language }) {
  return value == null ? <>–</> : <>{number(value, language, 1)}<span className="value-unit">%</span></>;
}

function Change({ movement, label, props }: { movement: Movement | null; label?: string; props: PageProps }) {
  const { language, labels: t } = props;
  if (!movement) return null;
  const rounded = movement.kind === "absolute" ? Math.round(movement.value) : Math.round(movement.value * 10) / 10;
  const tone = rounded > 0 ? "rise" : rounded < 0 ? "fall" : "flat";
  const text = movement.kind === "relative" ? delta(movement.value, language)
    : movement.kind === "points" ? delta(movement.value, language, ` ${t.pp}`)
    : `${rounded > 0 ? "+" : rounded < 0 ? "−" : "±"}${number(Math.abs(rounded), language)}`;
  return <span className={`change ${tone}`}>
    <span className="change-value">{text}</span>
    {label ? <span className="change-label">{label}</span> : null}
  </span>;
}

function Chip({ tone = "neutral", children }: { tone?: "alert" | "calm" | "neutral"; children: ReactNode }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

function Chapter({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return <section className="chapter" id={id} aria-labelledby={`${id}-title`}>
    <header className="chapter-heading"><h2 id={`${id}-title`}>{title}</h2>{note ? <p>{note}</p> : null}</header>
    {children}
  </section>;
}

function Disclosure({ id, title, note, children }: { id: string; title: string; note?: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="panel disclosure" id={id} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><span className="disclosure-copy"><strong>{title}</strong>{note ? <span>{note}</span> : null}</span><span className="disclosure-icon" aria-hidden="true" /></summary>
    {open ? <div className="disclosure-content">{children()}</div> : null}
  </details>;
}

function Legend({ tracks }: { tracks: Track[] }) {
  return <ul className="legend">
    {tracks.map((track) => <li key={track.name}><i className={track.dashed ? "dashed" : track.kind === "bar" ? "bar" : ""} style={{ color: track.color }} />{track.name}</li>)}
  </ul>;
}

function Chart({ title, note, tracks, unit, threshold, className, controls, legend = true, yMax, props }: {
  title: string; note?: string; tracks: Track[]; unit?: "count" | "rate" | "percent"; threshold?: number;
  className?: string; controls?: ReactNode; legend?: boolean; yMax?: number; props: PageProps;
}) {
  const { labels: t, snapshot, language, dark, compact } = props;
  const visible = tracks.filter((track) => [...track.values.values()].some((value) => value != null));
  const option = buildBriefingTrend({
    tracks: visible, language, dark, compact, year: snapshot.selectedYear, unit, yMax,
    description: [title, note, ...visible.map((track) => track.name)].filter(Boolean).join(". "),
    threshold: threshold != null ? { value: threshold, label: `${t.threshold} · ${number(threshold, language)}` } : undefined,
  });
  return <EChartsPanel title={title} subtitle={note} option={option} empty={t.unavailable} className={className} controls={controls}
    footer={legend ? <Legend tracks={visible} /> : undefined} />;
}

function VirusName({ virus, language, dark }: { virus: string; language: Language; dark: boolean }) {
  return <span className="virus-name"><i style={{ backgroundColor: pathogenSeriesColor(virus, dark) }} aria-hidden="true" />{virusLabel(virus, language)}</span>;
}

function Kpi({ title, note, value, color, movement, period, spark, sparkZero, props }: {
  title: string; note?: string; value: ReactNode; color: string; movement: Movement | null; period: string;
  spark: (number | null)[]; sparkZero?: boolean; props: PageProps;
}) {
  return <article className="panel kpi" style={{ "--kpi-color": color } as CSSProperties}>
    <header><h3>{title}</h3>{note ? <p>{note}</p> : null}</header>
    <div className="kpi-value">{value}</div>
    <Sparkline values={spark} color={color} zero={sparkZero} />
    <footer className="kpi-foot"><span>{period}</span><Change movement={movement} label={props.labels.vsWeek} props={props} /></footer>
  </article>;
}

/** Viruses found in the latest week's SARI samples, as one proportional bar. */
function SariMix({ row, props }: { row: ClinicalWeek | undefined; props: PageProps }) {
  const { labels: t, language, dark, snapshot } = props;
  if (!row?.sariDetections) return null;
  const entries = MONITORED_VIRUSES.map((virus) => [virus, row.sariDetections?.[virus] ?? null] as const).filter(([, count]) => count != null);
  const total = entries.reduce((sum, [, count]) => sum + (count ?? 0), 0);
  return <div className="sari-mix">
    <p className="mini-heading">{fill(t.sariVirusesWeek, { week: weekLabel(row.week, language) })}</p>
    <div className="mix-bar" role="img" aria-label={entries.map(([virus, count]) => `${virusLabel(virus, language)} ${count}`).join(", ")}>
      {total ? entries.filter(([, count]) => count).map(([virus, count]) => <span key={virus} style={{ flexGrow: count ?? 0, background: pathogenSeriesColor(virus, dark) }} />)
        : <span className="mix-empty" />}
    </div>
    <ul className="mix-legend">
      {entries.map(([virus, count]) => <li key={virus}><VirusName virus={virus} language={language} dark={dark} /><strong>{number(count, language)}</strong></li>)}
    </ul>
    <p className="fine-print">{t.sariVirusesNote} {weekPeriod(snapshot.selectedYear, row.week, language)}</p>
  </div>;
}

/* ---------- Overview ---------- */

function LeadCard(props: PageProps) {
  const { snapshot, rows, previous, labels: t, language, dark } = props;
  const colors = trendColors(dark);
  const latest = latestMetric(rows, "ili");
  const earlier = latest && weekBefore(rows, latest.week, snapshot.selectedYear);
  const lastSeason = latest && previous?.rows.find((row) => row.week === latest.week);
  const ari = latestMetric(rows, "ari");
  const ariEarlier = ari && weekBefore(rows, ari.week, snapshot.selectedYear);
  const threshold = snapshot.iliThreshold;
  const run = streak(rows.map((row) => row.ili));
  const tracks: Track[] = [{ name: shortSeason(snapshot.selectedYear), values: pointMap(rows, (row) => row.ili), color: colors.accent, fill: true, endLabel: true }];
  if (previous && latest) {
    tracks.push({ name: shortSeason(previous.snapshot.selectedYear), values: lookAhead(pointMap(previous.rows, (row) => row.ili), latest.week), color: colors.compare, dashed: true, endLabel: true });
  }
  return <article className="panel lead-card">
    <div className="lead-figure">
      <header><h2>{t.leadTitle}</h2><p>{t.leadNote}</p></header>
      <strong className="headline-value">{number(latest?.ili, language)}</strong>
      <p className="period-line">{latest ? `${t.consultationsInWeek} · ${weekPeriod(snapshot.selectedYear, latest.week, language)}` : t.unavailable}</p>
      {latest?.ili != null ? <div className="chip-row">
        {latest.ili >= threshold ? <Chip tone="alert">{t.aboveThreshold}</Chip>
          : <Chip>{fill(t.belowThreshold, { share: number((100 * latest.ili) / threshold, language) })}</Chip>}
        {run >= 2 ? <Chip tone="alert">{fill(t.risingFor, { n: run })}</Chip> : run <= -2 ? <Chip tone="calm">{fill(t.fallingFor, { n: -run })}</Chip> : null}
      </div> : null}
      <dl className="lead-stats">
        <div><dt>{t.vsWeek}</dt><dd><Change movement={countMovement(latest?.ili, earlier?.ili)} props={props} /></dd></div>
        <div><dt>{t.vsSeason}</dt><dd><Change movement={countMovement(latest?.ili, lastSeason?.ili)} props={props} />{lastSeason?.ili == null ? "–" : null}</dd></div>
        <div><dt>{t.per100k}</dt><dd>{number(latest?.iliRate, language, 1)}</dd></div>
        <div><dt>{t.allAri}</dt><dd>{number(ari?.ari, language)} <Change movement={countMovement(ari?.ari, ariEarlier?.ari)} props={props} /></dd></div>
      </dl>
      <a className="panel-link" href="#/hungary/community">{t.showCommunity} <span aria-hidden="true">→</span></a>
    </div>
    <Chart title={t.leadChart} note={previous ? fill(t.leadChartNote, { season: shortSeason(previous.snapshot.selectedYear) }) : undefined}
      tracks={tracks} threshold={threshold} className="lead-chart inset-chart" props={props} />
  </article>;
}

function MixCell({ rows, week, virus, props }: { rows: VirologyPositivityRow[]; week: number | null; virus: string; props: PageProps }) {
  const { snapshot, language, labels: t, dark } = props;
  const value = reportedValue(rows, virus, week);
  const earlier = week == null ? null : reportedValue(rows, virus, previousWeek(week, snapshot.selectedYear));
  return <td>
    <div className="mix-cell">
      <strong>{value == null ? <span className="not-reported">{t.notReported}</span> : <Percent value={value} language={language} />}</strong>
      <Change movement={pointMovement(value, earlier)} props={props} />
      <Sparkline values={positivitySeries(rows, virus)} color={pathogenSeriesColor(virus, dark)} zero />
    </div>
  </td>;
}

function VirusMixCard(props: PageProps) {
  const { snapshot, labels: t, language, dark } = props;
  const hu = snapshot.virology;
  const eu = snapshot.euVirology;
  return <article className="panel mix-card">
    <header className="card-heading"><h2>{t.mixTitle}</h2><p>{t.mixNote}</p></header>
    <table className="mix-table">
      <caption className="sr-only">{t.mixTitle}. {t.mixNote}</caption>
      <thead><tr>
        <th scope="col"><span className="sr-only">{t.pathogen}</span></th>
        <th scope="col">{t.hungary}<small>{t.primaryCare} · {hu.latestWeek == null ? "–" : weekLabel(hu.latestWeek, language)}</small></th>
        <th scope="col">{t.eu}<small>{t.hospitals} · {eu.latestWeek == null ? "–" : weekLabel(eu.latestWeek, language)}</small></th>
      </tr></thead>
      <tbody>
        {MONITORED_VIRUSES.map((virus) => <tr key={virus}>
          <th scope="row"><VirusName virus={virus} language={language} dark={dark} /></th>
          <MixCell rows={hu.positivityRows} week={hu.latestWeek} virus={virus} props={props} />
          <MixCell rows={eu.positivityRows} week={eu.latestWeek} virus={virus} props={props} />
        </tr>)}
      </tbody>
    </table>
    <p className="fine-print">{t.mixCaveat}</p>
    <div className="card-links">
      <a href="#/hungary/sentinel">{t.showHuLab} <span aria-hidden="true">→</span></a>
      <a href="#/eu">{t.showEu} <span aria-hidden="true">→</span></a>
    </div>
  </article>;
}

function HospitalCard(props: PageProps) {
  const { snapshot, rows, previous, labels: t, language, dark } = props;
  const colors = trendColors(dark);
  const latest = latestMetric(rows, "sari");
  const earlier = latest && weekBefore(rows, latest.week, snapshot.selectedYear);
  const lastSeason = latest && previous?.rows.find((row) => row.week === latest.week);
  const tracks: Track[] = [
    { name: `${t.sari} ${shortSeason(snapshot.selectedYear)}`, values: pointMap(rows, (row) => row.sari), color: colors.hospital, fill: true },
  ];
  if (previous && latest) tracks.push({ name: `${t.sari} ${shortSeason(previous.snapshot.selectedYear)}`, values: lookAhead(pointMap(previous.rows, (row) => row.sari), latest.week), color: colors.compare, dashed: true });
  tracks.push({ name: t.icu, values: pointMap(rows, (row) => row.icu), color: colors.icu, kind: "bar" });
  return <article className="panel hospital-card">
    <header className="card-heading"><h2>{t.hospitalTitle}</h2><p>{t.hospitalCardNote}</p></header>
    <div className="figure-pair">
      <div style={{ "--figure-color": colors.hospital } as CSSProperties}>
        <span>{t.sari}</span><strong>{number(latest?.sari, language)}</strong>
        <Change movement={countMovement(latest?.sari, earlier?.sari)} label={t.vsWeek} props={props} />
        <Change movement={countMovement(latest?.sari, lastSeason?.sari)} label={t.vsSeason} props={props} />
      </div>
      <div style={{ "--figure-color": colors.icu } as CSSProperties}>
        <span>{t.icu}</span><strong>{number(latest?.icu, language)}</strong>
        <Change movement={countMovement(latest?.icu, earlier?.icu)} label={t.vsWeek} props={props} />
        <Change movement={countMovement(latest?.icu, lastSeason?.icu)} label={t.vsSeason} props={props} />
      </div>
    </div>
    <p className="period-line">{latest ? weekPeriod(snapshot.selectedYear, latest.week, language) : t.unavailable}</p>
    <Chart title={t.hospitalTrend} tracks={tracks} className="inset-chart compact-chart" props={props} />
    <SariMix row={latest} props={props} />
    <a className="panel-link" href="#/hungary/hospital">{t.showHospital} <span aria-hidden="true">→</span></a>
  </article>;
}

function EuropeCard(props: PageProps) {
  const { snapshot, labels: t, language, dark } = props;
  const { positivityRows, latestWeek } = snapshot.euVirology;
  const tracks: Track[] = MONITORED_VIRUSES.map((virus) => ({
    name: virusLabel(virus, language), color: pathogenSeriesColor(virus, dark), endLabel: true,
    values: pointMap(positivityRows.filter((row) => row.virus === virus), (row) => row.positivity),
  }));
  const leader = MONITORED_VIRUSES.map((virus) => [virus, reportedValue(positivityRows, virus, latestWeek)] as const)
    .filter(([, value]) => value != null).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
  return <article className="panel europe-card">
    <header className="card-heading"><h2>{t.europeTitle}</h2><p>{t.europeNote}</p></header>
    {leader ? <p className="card-lede">{fill(t.europeLede, { virus: virusLabel(leader[0], language), value: number(leader[1], language, 1), week: weekLabel(latestWeek ?? 0, language) })}</p> : null}
    <Chart title={t.positivityTrend} note={latestWeek == null ? undefined : weekPeriod(snapshot.selectedYear, latestWeek, language)} unit="percent" tracks={tracks}
      className="inset-chart compact-chart" legend={false} props={props} />
    <a className="panel-link" href="#/eu">{t.showEu} <span aria-hidden="true">→</span></a>
  </article>;
}

export function OverviewPage(props: PageProps) {
  return <div className="overview-grid">
    <LeadCard {...props} />
    <VirusMixCard {...props} />
    <HospitalCard {...props} />
    <EuropeCard {...props} />
  </div>;
}

/* ---------- Hungary ---------- */

function ClinicalKpis({ props }: { props: PageProps }) {
  const { rows, snapshot, language, labels: t, dark } = props;
  const colors = trendColors(dark);
  const metrics = [
    ["ari", t.ariShort, t.consultationsShort, colors.accent], ["ili", t.iliShort, t.consultationsShort, colors.accent],
    ["sari", t.sari, t.hospitalAdmissions, colors.hospital], ["icu", t.icu, t.ofSari, colors.icu],
  ] as const;
  return <div className="kpi-grid four">
    {metrics.map(([field, name, note, color]) => {
      const point = latestMetric(rows, field);
      const earlier = point && weekBefore(rows, point.week, snapshot.selectedYear);
      return <Kpi key={field} title={name} note={note} color={color} value={number(point?.[field], language)}
        movement={countMovement(point?.[field], earlier?.[field])} spark={rows.map((row) => row[field])} sparkZero={field === "icu"}
        period={point ? weekPeriod(snapshot.selectedYear, point.week, language) : t.notReported} props={props} />;
    })}
  </div>;
}

function CommunityTrend({ props }: { props: PageProps }) {
  const { rows, previous, snapshot, labels: t, dark } = props;
  const colors = trendColors(dark);
  const [metric, setMetric] = useState<"ili" | "ari">("ili");
  const [requestedUnit, setUnit] = useState<"count" | "rate">("count");
  const rateField = metric === "ili" ? "iliRate" : "ariRate";
  const countAvailable = rows.some((row) => row[metric] != null);
  const rateAvailable = rows.some((row) => row[rateField] != null);
  const unit = rateAvailable && (!countAvailable || requestedUnit === "rate") ? "rate" : "count";
  const field = unit === "rate" ? rateField : metric;
  const controls = <div className="chart-controls">
    <div className="segmented" role="group" aria-label={t.community}>
      <button type="button" aria-pressed={metric === "ili"} onClick={() => setMetric("ili")}>{t.iliShort}</button>
      <button type="button" aria-pressed={metric === "ari"} onClick={() => setMetric("ari")}>{t.ariShort}</button>
    </div>
    <div className="segmented" role="group" aria-label={t.compareType}>
      <button type="button" disabled={!countAvailable} aria-pressed={unit === "count"} onClick={() => setUnit("count")}>{t.consultations}</button>
      <button type="button" disabled={!rateAvailable} aria-pressed={unit === "rate"} onClick={() => setUnit("rate")}>{t.rates}</button>
    </div>
  </div>;
  const tracks: Track[] = [{ name: shortSeason(snapshot.selectedYear), color: colors.accent, values: pointMap(rows, (row) => row[field]), fill: true, endLabel: true }];
  if (previous) tracks.push({ name: shortSeason(previous.snapshot.selectedYear), color: colors.compare, values: inSeason(pointMap(previous.rows, (row) => row[field])), dashed: true, endLabel: true });
  return <Chart title={t[metric]} note={unit === "rate" ? t.reportedRate : t.estimate} tracks={tracks} unit={unit} controls={controls}
    threshold={field === "ili" ? snapshot.iliThreshold : undefined} className="feature-chart" props={props} />;
}

function HospitalTrend({ props }: { props: PageProps }) {
  const { rows, previous, snapshot, labels: t, dark } = props;
  const colors = trendColors(dark);
  const tracks: Track[] = [{ name: `${t.sari} ${shortSeason(snapshot.selectedYear)}`, color: colors.hospital, values: pointMap(rows, (row) => row.sari), fill: true }];
  if (previous) tracks.push({ name: `${t.sari} ${shortSeason(previous.snapshot.selectedYear)}`, color: colors.compare, values: inSeason(pointMap(previous.rows, (row) => row.sari)), dashed: true });
  tracks.push({ name: t.icu, color: colors.icu, values: pointMap(rows, (row) => row.icu), kind: "bar" });
  return <Chart title={t.hospitalTrend} note={t.hospitalChartNote} tracks={tracks} className="feature-chart" props={props} />;
}

function SariVirusTrend({ props }: { props: PageProps }) {
  const { rows, labels: t, language, dark } = props;
  const tracks: Track[] = MONITORED_VIRUSES.map((virus) => ({
    name: virusLabel(virus, language), color: pathogenSeriesColor(virus, dark), kind: "bar", stack: "sari",
    values: pointMap(rows, (row) => row.sariDetections ? row.sariDetections[virus] ?? null : null),
  }));
  return <Chart title={t.sariVirusesTitle} note={t.sariVirusesNote} tracks={tracks} className="feature-chart" props={props} />;
}

function PositivityTrend({ rows, props, title, note, className }: { rows: VirologyPositivityRow[]; props: PageProps; title: string; note?: string; className?: string }) {
  const { language, dark } = props;
  const tracks: Track[] = MONITORED_VIRUSES.map((virus) => ({
    name: virusLabel(virus, language), color: pathogenSeriesColor(virus, dark), endLabel: true,
    values: pointMap(rows.filter((row) => row.virus === virus), (row) => row.positivity),
  }));
  return <Chart title={title} note={note} unit="percent" tracks={tracks} className={className} legend={false} props={props} />;
}

function DetectionTrend({ rows, props }: { rows: VirologyDetectionRow[]; props: PageProps }) {
  const { labels: t, language, dark } = props;
  const [selection, select] = useState("");
  const extraViruses = Array.from(new Set(rows.map((row) => row.virus)))
    .filter((virus) => !MONITORED_VIRUSES.some((name) => name === virus) && virus !== INFLUENZA_ALL_KEY)
    .sort();
  const selected = [...MONITORED_VIRUSES, ...extraViruses].includes(selection) ? selection : "";
  const viruses = selected ? [selected] : MONITORED_VIRUSES;
  const weeks = [...new Set(rows.map((row) => row.week))];
  const tracks: Track[] = viruses.map((virus) => ({
    name: virusLabel(virus, language), color: pathogenSeriesColor(virus, dark), kind: "bar", stack: "detections",
    values: new Map(weeks.map((week) => [week, reportedDetections(rows, virus, week)])),
  }));
  return <Chart title={t.detectionTrend} note={t.detectionNote} tracks={tracks} props={props}
    controls={extraViruses.length ? <label className="chart-select"><span className="sr-only">{t.virusFilter}</span><select value={selected} onChange={(event) => select(event.target.value)}>
      <option value="">{t.coreViruses}</option>
      {[...MONITORED_VIRUSES, ...extraViruses].map((virus) => <option value={virus} key={virus}>{virusLabel(virus, language)}</option>)}
    </select></label> : null} />;
}

function sariVirusText(row: ClinicalWeek, language: Language) {
  if (!row.sariDetections) return "–";
  return MONITORED_VIRUSES.filter((virus) => row.sariDetections?.[virus] != null)
    .map((virus) => `${virusLabel(virus, language)} ${number(row.sariDetections?.[virus], language)}`).join(" · ") || "–";
}

function ClinicalTable({ props }: { props: PageProps }) {
  const { rows, language, labels: t, snapshot } = props;
  const [sort, setSort] = useState<{ by: "week" | "ili"; descending: boolean }>({ by: "week", descending: true });
  const ordered = [...rows].sort((a, b) => {
    const direction = sort.descending ? -1 : 1;
    if (sort.by === "week") return direction * (weekRank(a.week) - weekRank(b.week));
    if (a.ili == null || b.ili == null) return Number(a.ili == null) - Number(b.ili == null);
    return direction * (a.ili - b.ili);
  });
  function sortHeading(by: "week" | "ili", label: string) {
    return <th scope="col" aria-sort={sort.by === by ? (sort.descending ? "descending" : "ascending") : "none"}>
      <button type="button" className="sort-button" onClick={() => setSort({ by, descending: sort.by !== by || !sort.descending })}>
        {label} {sort.by === by ? (sort.descending ? "↓" : "↑") : ""}
      </button>
    </th>;
  }
  const fields: { key: ClinicalMetric; label: string; decimals?: number }[] = [
    { key: "ari", label: t.ariCount }, { key: "ariRate", label: t.ariRate, decimals: 1 },
    { key: "ili", label: t.iliCount }, { key: "iliRate", label: t.iliRate, decimals: 1 },
    { key: "sari", label: t.sari }, { key: "icu", label: t.icu },
  ];
  if (!rows.length) return <p className="empty-chart">{t.unavailable}</p>;
  return <div className="table-region" role="region" tabIndex={0} aria-label={t.weeklyHu}>
    <table><caption className="sr-only">{t.tableHuNote}</caption><thead><tr>
      {sortHeading("week", t.week)}
      {fields.map((field) => field.key === "ili"
        ? <Fragment key={field.key}>{sortHeading("ili", field.label)}</Fragment>
        : <th scope="col" key={field.key}>{field.label}</th>)}
      <th scope="col">{t.sariVirusesShort}</th>
      <th scope="col">{t.highestPositivity}</th>
    </tr></thead><tbody>
      {ordered.map((row) => {
        const leader = snapshot.virology.positivityRows.filter((point) => point.week === row.week).sort((a, b) => b.positivity - a.positivity)[0];
        return <tr key={row.week}><th scope="row">{weekLabel(row.week, language)}</th>
          {fields.map((field) => <td key={field.key}>{number(row[field.key], language, field.decimals, true)}</td>)}
          <td className="text-cell">{sariVirusText(row, language)}</td>
          <td>{leader ? <>{virusLabel(leader.virus, language)} · <Percent value={leader.positivity} language={language} /></> : "–"}</td>
        </tr>;
      })}
    </tbody></table>
  </div>;
}

function Wastewater({ props }: { props: PageProps }) {
  const { snapshot, labels: t, language, dark } = props;
  const { wastewater } = snapshot;
  const latest = wastewater.points.filter((point) => point.week === wastewater.latestWeek && point.year === wastewater.latestYear);
  const period = wastewater.latestWeek == null ? null : weekPeriod(snapshot.selectedYear, wastewater.latestWeek, language, wastewater.latestYear);
  const viruses = Array.from(new Set(wastewater.points.map((point) => point.virus))).sort();
  const footer = <>
    <ul className="legend">{viruses.map((virus) => {
      const { color, dashed } = wastewaterSeriesStyle(virus, dark);
      return <li key={virus}><i className={dashed ? "dashed" : ""} style={{ color }} />{virusLabel(virus, language)}</li>;
    })}</ul>
    {latest.length ? <div className="water-readings" aria-label={period ? `${t.wastewaterLatest}, ${period}` : t.wastewaterLatest}>{latest.map((row) => (
      <div key={row.virus}>
        <VirusName virus={row.virus} language={language} dark={dark} />
        <strong>{number(row.concentration, language)} <small>GC/L</small></strong>
        {row.concentration <= DETECTION_LIMIT_BAND ? <span className="water-below-limit">{t.belowDetectionLimit}</span> : null}
      </div>
    ))}</div> : null}
    {wastewater.sourceUrl ? <a className="section-link" href={wastewater.sourceUrl} target="_blank" rel="noreferrer">{t.wastewaterSource} ↗</a> : null}
  </>;
  return <EChartsPanel title={t.wastewaterTrend} subtitle={t.wastewaterNote} className="feature-chart"
    option={wastewater.available ? buildWastewaterTrendOption({ points: wastewater.points, language, dark, belowLimitLabel: t.belowDetectionLimit }) : null}
    empty={t.unavailable} footer={footer} />;
}

export function HungaryPage(props: PageProps) {
  const { snapshot, labels: t } = props;
  return <div className="page-stack detail-stack">
    <ClinicalKpis props={props} />
    <Chapter id="community" title={t.community} note={t.communityNote}><CommunityTrend props={props} /></Chapter>
    <Chapter id="hospital" title={t.hospital} note={t.hospitalNote}>
      <div className="chart-pair">
        <HospitalTrend props={props} />
        <SariVirusTrend props={props} />
      </div>
    </Chapter>
    <Chapter id="sentinel" title={t.huLab} note={t.huLabNote}>
      <div className="chart-pair">
        <PositivityTrend rows={snapshot.virology.positivityRows} title={t.positivityTrend} note={t.positivityNote} props={props} />
        <DetectionTrend rows={snapshot.virology.detectionRows} props={props} />
      </div>
    </Chapter>
    <Chapter id="hu-wastewater" title={t.wastewater} note={t.wastewaterChapterNote}><Wastewater props={props} /></Chapter>
    <div className="detail-disclosures">
      <Disclosure id="clinical-data" title={t.weeklyHu} note={t.tableHuNote}>{() => <ClinicalTable props={props} />}</Disclosure>
      <a className="section-link" href={ONI_URL} target="_blank" rel="noreferrer">{t.oni} ↗</a>
    </div>
  </div>;
}

/* ---------- EU/EEA ---------- */

const FLU_SUBTYPES = [
  { key: "Influenza A(H1N1pdm09)", label: "A(H1N1)pdm09", light: "#8e2c27", dark: "#f3a093" },
  { key: "Influenza A(H3)", label: "A(H3)", light: "#c5573e", dark: "#f6b9a2" },
  { key: "Influenza A(NT)", label: "aUnsubtyped", light: "#e3a487", dark: "#c47d68" },
  { key: "B/Vic", label: "B/Victoria", light: "#5f4ea3", dark: "#bcaef0" },
  { key: "B (unknown)", label: "bUnknown", light: "#aa9fd6", dark: "#8579bd" },
  { key: "Influenza (untyped)", label: "untyped", light: "#a3aca7", dark: "#75837f" },
] as const;

function EuKpis({ props }: { props: PageProps }) {
  const { snapshot, labels: t, language, dark } = props;
  const { positivityRows, latestWeek } = snapshot.euVirology;
  return <div className="kpi-grid three">
    {MONITORED_VIRUSES.map((virus) => {
      const row = positivityRows.find((item) => item.virus === virus && item.week === latestWeek);
      const earlier = latestWeek == null ? null : reportedValue(positivityRows, virus, previousWeek(latestWeek, snapshot.selectedYear));
      return <Kpi key={virus} title={virusLabel(virus, language)} note={row?.tests != null ? fill(t.testsCount, { n: number(row.tests, language) }) : t.positivity}
        color={pathogenSeriesColor(virus, dark)} value={<Percent value={row?.positivity ?? null} language={language} />}
        movement={pointMovement(row?.positivity, earlier)} spark={positivitySeries(positivityRows, virus)} sparkZero
        period={row ? weekPeriod(snapshot.selectedYear, latestWeek, language) : t.notReported} props={props} />;
    })}
  </div>;
}

function PositivityMultiples({ props }: { props: PageProps }) {
  const { snapshot, previous, labels: t, language, dark } = props;
  const colors = trendColors(dark);
  const current = snapshot.euVirology.positivityRows;
  const earlier = previous?.snapshot.euVirology.positivityRows ?? [];
  const peak = Math.max(5, ...current.map((row) => row.positivity), ...earlier.filter((row) => MONITORED_VIRUSES.some((virus) => virus === row.virus)).map((row) => row.positivity));
  const yMax = Math.min(100, niceCeil(peak));
  return <div className="chart-trio">
    {MONITORED_VIRUSES.map((virus) => {
      const tracks: Track[] = [{ name: shortSeason(snapshot.selectedYear), color: pathogenSeriesColor(virus, dark), fill: true, endLabel: true,
        values: pointMap(current.filter((row) => row.virus === virus), (row) => row.positivity) }];
      if (previous) tracks.push({ name: shortSeason(previous.snapshot.selectedYear), color: colors.compare, dashed: true, endLabel: true,
        values: pointMap(earlier.filter((row) => row.virus === virus), (row) => row.positivity) });
      return <Chart key={virus} title={virusLabel(virus, language)} unit="percent" tracks={tracks} yMax={yMax} legend={false} className="multiple-chart" props={props} />;
    })}
  </div>;
}

function EuDetections({ props }: { props: PageProps }) {
  const { snapshot, labels: t, language, dark } = props;
  const [mode, setMode] = useState<"virus" | "subtype">("virus");
  const rows = snapshot.euVirology.detectionRows;
  const weeks = [...new Set(rows.map((row) => row.week))];
  const subtypes = FLU_SUBTYPES.filter((subtype) => rows.some((row) => row.virus === subtype.key));
  const tracks: Track[] = mode === "virus"
    ? MONITORED_VIRUSES.map((virus) => ({ name: virusLabel(virus, language), color: pathogenSeriesColor(virus, dark), kind: "bar", stack: "eu",
      values: new Map(weeks.map((week) => [week, reportedDetections(rows, virus, week)])) }))
    : subtypes.map((subtype) => ({ name: subtype.label in t ? t[subtype.label as keyof Copy] : subtype.label, color: dark ? subtype.dark : subtype.light, kind: "bar", stack: "eu",
      values: new Map(weeks.map((week) => [week, rows.find((row) => row.week === week && row.virus === subtype.key)?.detections ?? null])) }));
  return <Chart title={mode === "virus" ? t.detectionTrend : t.fluSubtypes} note={t.euDetectionNote} tracks={tracks} className="feature-chart" props={props}
    controls={subtypes.length ? <div className="segmented" role="group" aria-label={t.detections}>
      <button type="button" aria-pressed={mode === "virus"} onClick={() => setMode("virus")}>{t.byVirus}</button>
      <button type="button" aria-pressed={mode === "subtype"} onClick={() => setMode("subtype")}>{t.fluSubtypesShort}</button>
    </div> : null} />;
}

function EuTable({ props }: { props: PageProps }) {
  const { snapshot, language, labels: t, dark } = props;
  const [descending, setDescending] = useState(true);
  const { positivityRows, detectionRows } = snapshot.euVirology;
  const weeks = [...new Set([...positivityRows, ...detectionRows].map((row) => row.week))]
    .sort((a, b) => (descending ? -1 : 1) * (weekRank(a) - weekRank(b)));
  if (!weeks.length) return <p className="empty-chart">{t.unavailable}</p>;
  return <div className="table-region" role="region" tabIndex={0} aria-label={t.weeklyEu}>
    <table><caption className="sr-only">{t.tableEuNote}</caption><thead><tr>
      <th scope="col" aria-sort={descending ? "descending" : "ascending"}>
        <button type="button" className="sort-button" aria-label={`${t.sortWeek} · ${descending ? t.descending : t.ascending}`} onClick={() => setDescending(!descending)}>{t.week} {descending ? "↓" : "↑"}</button>
      </th>
      <th scope="col">{t.pathogen}</th><th scope="col">{t.positives}</th><th scope="col">{t.tests}</th><th scope="col">{t.positivity}</th>
    </tr></thead><tbody>
      {weeks.flatMap((week) => MONITORED_VIRUSES.map((virus) => {
        const row = positivityRows.find((candidate) => candidate.virus === virus && candidate.week === week);
        const detections = reportedDetections(detectionRows, virus, week);
        if (row == null && detections == null) return null;
        return <tr key={`${week}-${virus}`}><td>{weekLabel(week, language)}</td>
          <th scope="row"><VirusName virus={virus} language={language} dark={dark} /></th>
          <td>{number(detections, language)}</td><td>{number(row?.tests, language)}</td><td><Percent value={row?.positivity ?? null} language={language} /></td>
        </tr>;
      }))}
    </tbody></table>
  </div>;
}

export function EuPage(props: PageProps) {
  const { labels: t, previous } = props;
  return <div className="page-stack detail-stack">
    <EuKpis props={props} />
    <Chapter id="positivity" title={t.euLab} note={previous ? fill(t.euLabNoteCompare, { season: shortSeason(previous.snapshot.selectedYear) }) : t.euLabNote}>
      <PositivityMultiples props={props} />
    </Chapter>
    <Chapter id="detections" title={t.detections} note={t.euDetectionsChapter}>
      <EuDetections props={props} />
    </Chapter>
    <div className="detail-disclosures">
      <Disclosure id="eu-data" title={t.weeklyEu} note={t.tableEuNote}>{() => <EuTable props={props} />}</Disclosure>
      <a className="section-link" href={ERVISS_URL} target="_blank" rel="noreferrer">{t.erviss} ↗</a>
    </div>
  </div>;
}
