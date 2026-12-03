import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { EChartsPanel } from "../components/EChartsPanel";
import { buildBriefingTrend, trendColors, type Track } from "../charts/briefingTrend";
import { buildWastewaterTrendOption } from "../charts/wastewaterTrend";
import { INFLUENZA_ALL_KEY } from "../data/adapter";
import type { DashboardSnapshot, VirologyDetectionRow, VirologyPositivityRow } from "../domain/model";
import { pathogenSeriesColor } from "../theme/pathogenColors";
import type { Copy, Language } from "./copy";
import {
  delta, ERVISS_URL, MONITORED_VIRUSES, number, ONI_URL, previousWeek, relativeChange,
  reportedDetections, reportedValue, type ClinicalWeek, virusLabel, weekLabel, weekPeriod, weekRank,
} from "./dashboard-data";

export interface PageProps {
  snapshot: DashboardSnapshot;
  rows: ClinicalWeek[];
  labels: Copy;
  language: Language;
  dark: boolean;
  compact: boolean;
}

type ClinicalMetric = "ili" | "ari" | "iliRate" | "ariRate" | "sari" | "icu";

function pointMap<T extends { week: number }>(rows: T[], read: (row: T) => number | null): Map<number, number | null> {
  return new Map(rows.map((row) => [row.week, read(row)]));
}

function latestMetric(rows: ClinicalWeek[], field: ClinicalMetric) {
  return rows.slice().reverse().find((row) => row[field] != null);
}

function Percent({ value, language }: { value: number | null; language: Language }) {
  return value == null ? <>–</> : <>{number(value, language, 1)}<span className="value-unit">%</span></>;
}

function Change({ value, label, language, unit }: { value: number | null; label?: string; language: Language; unit?: string }) {
  if (value == null) return null;
  return <span className="change"><span className="change-value">{delta(value, language, unit)}</span>{label ? <span>{label}</span> : null}</span>;
}

function Reading({ name, value, meta, color, change }: {
  name: string; value: ReactNode; meta?: ReactNode; color?: string; change?: ReactNode;
}) {
  return <article className="panel reading" style={{ "--reading-color": color } as CSSProperties}>
    <h3>{name}</h3>
    <div className="reading-value">{value}</div>
    {meta ? <div className="metric-meta">{meta}</div> : null}
    {change}
  </article>;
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

function Legend({ tracks, reference }: { tracks: Track[]; reference?: { color: string; label: string } }) {
  return <ul className="legend">
    {tracks.map((track) => <li key={track.name}><i className={track.dashed ? "dashed" : track.kind === "bar" ? "bar" : ""} style={{ color: track.color }} />{track.name}</li>)}
    {reference ? <li><i className="dashed" style={{ color: reference.color }} />{reference.label}</li> : null}
  </ul>;
}

function Chart({ title, note, tracks, unit, reference, className, controls, props }: {
  title: string; note?: string; tracks: Track[]; unit?: "count" | "rate" | "percent"; reference?: number;
  className?: string; controls?: ReactNode; props: PageProps;
}) {
  const { labels: t, snapshot, language, dark, compact } = props;
  const thresholdLabel = reference == null ? null : `${t.reference} · ${number(reference, language)}`;
  const legendTracks = tracks.filter((track) => [...track.values.values()].some((value) => value != null));
  const option = buildBriefingTrend({
    tracks: legendTracks, language, dark, compact, year: snapshot.selectedYear, unit,
    description: [title, note, ...legendTracks.map((track) => track.name)].filter(Boolean).join(". "),
    threshold: reference != null && thresholdLabel ? { value: reference, label: thresholdLabel } : undefined,
  });
  return <EChartsPanel title={title} subtitle={note} option={option} empty={t.unavailable} className={className} controls={controls}
    footer={<Legend tracks={legendTracks} reference={thresholdLabel ? { color: trendColors(dark).alert, label: thresholdLabel } : undefined} />} />;
}

function VirusName({ virus, language, dark }: { virus: string; language: Language; dark: boolean }) {
  return <span className="virus-name"><i style={{ backgroundColor: pathogenSeriesColor(virus, dark) }} aria-hidden="true" />{virusLabel(virus, language)}</span>;
}

function PositivitySummary({ title, note, rows, week, link, props }: {
  title: string; note?: string; rows: VirologyPositivityRow[]; week: number | null;
  link?: { href: string; text: string }; props: PageProps;
}) {
  const { language, snapshot, labels: t, dark } = props;
  return <article className="panel summary-panel">
    <div className="summary-heading"><h2>{title}</h2>{note ? <p>{note}</p> : null}</div>
    <p className="period-line">{week == null ? t.unavailable : weekPeriod(snapshot.selectedYear, week, language)}</p>
    <div className="signal-list">
      {MONITORED_VIRUSES.map((virus) => {
        const value = reportedValue(rows, virus, week);
        const prev = week == null ? null : reportedValue(rows, virus, previousWeek(week, snapshot.selectedYear));
        return <div className="signal-row" key={virus}>
          <VirusName virus={virus} language={language} dark={dark} />
          <strong><Percent value={value} language={language} /></strong>
          <Change value={value == null || prev == null ? null : value - prev} language={language} unit={` ${t.pp}`} />
        </div>;
      })}
    </div>
    <div className="summary-foot">{t.weeklyChange}{link ? <a href={link.href}>{link.text} <span aria-hidden="true">→</span></a> : null}</div>
  </article>;
}

export function OverviewPage(props: PageProps) {
  const { snapshot, rows, labels: t, language, dark } = props;
  const latest = latestMetric(rows, "ili");
  const hospital = latestMetric(rows, "sari");
  const colors = trendColors(dark);
  const previous = latest && rows.find((row) => row.week === previousWeek(latest.week, snapshot.selectedYear));
  const baseline = latest && snapshot.historical.ili.points.find((point) => point.week === latest.week)?.previous;
  const tracks: Track[] = [{ name: snapshot.seasonLabel, values: pointMap(rows, (row) => row.ili), color: colors.accent, fill: true }];
  if (snapshot.historical.compareSeasonLabel && latest) {
    const comparable = snapshot.historical.ili.points.filter((point) => weekRank(point.week) <= weekRank(latest.week));
    tracks.push({ name: snapshot.historical.compareSeasonLabel, values: pointMap(comparable, (point) => point.previous), color: colors.muted, dashed: true });
  }
  return <div className="page-stack">
    <div className="overview-lead">
      <article className="panel headline-panel">
        <header><h2>{t.iliCount}</h2><p>{t.estimate} · {t.hungary}</p></header>
        <strong className="headline-value">{number(latest?.ili, language)}</strong>
        <p className="period-line">{latest ? weekPeriod(snapshot.selectedYear, latest.week, language) : t.unavailable}</p>
        <div className="headline-context">
          <Change value={relativeChange(latest?.ili ?? null, previous?.ili)} label={t.vsWeek} language={language} />
          <Change value={relativeChange(latest?.ili ?? null, baseline)} label={t.vsSeason} language={language} />
          {latest?.iliRate != null ? <div className="supporting-metric"><strong>{number(latest.iliRate, language, 1)}</strong><span>{t.reportedRate}</span></div> : null}
        </div>
        <a className="panel-link" href="#/hungary">{t.showHungary} <span aria-hidden="true">→</span></a>
      </article>
      <Chart title={t.ili} note={`${t.hungary} · ${t.consultations}`} tracks={tracks} reference={snapshot.iliThreshold} className="overview-trend" props={props} />
      <PositivitySummary title={t.euLab} note={t.positivityNote} rows={snapshot.euVirology.positivityRows} week={snapshot.euVirology.latestWeek}
        link={{ href: "#/eu", text: t.showEu }} props={props} />
    </div>
    <div className="overview-secondary">
      <article className="panel summary-panel hospital-summary">
        <div className="summary-heading"><h2>{t.hospital}</h2><p>{t.sariLong} · {t.hungary}</p></div>
        <p className="period-line">{hospital ? weekPeriod(snapshot.selectedYear, hospital.week, language) : t.unavailable}</p>
        <div className="summary-numbers">
          <div><strong>{number(hospital?.sari, language)}</strong><span>{t.sari}</span></div>
          <div><strong>{number(hospital?.icu, language)}</strong><span>{t.icu}</span></div>
        </div>
        <a className="panel-link" href="#/hungary/hospital">{t.showHospital} <span aria-hidden="true">→</span></a>
      </article>
      <PositivitySummary title={t.huLab} note={t.huLabNote} rows={snapshot.virology.positivityRows} week={snapshot.virology.latestWeek}
        link={{ href: "#/hungary/sentinel", text: t.showHuLab }} props={props} />
    </div>
  </div>;
}

function ClinicalReadings({ props }: { props: PageProps }) {
  const { rows, snapshot, language, labels: t, dark } = props;
  const colors = trendColors(dark);
  const metrics = [["ari", t.ariCount, colors.accent], ["ili", t.iliCount, colors.accent],
    ["sari", t.sari, colors.hospital], ["icu", t.icu, colors.icu]] as const;
  return <div className="reading-grid four">
    {metrics.map(([field, name, color]) => {
      const point = latestMetric(rows, field);
      const earlier = point && rows.find((candidate) => candidate.week === previousWeek(point.week, snapshot.selectedYear));
      return <Reading key={field} name={name} value={number(point?.[field], language)} color={color}
        meta={point ? weekPeriod(snapshot.selectedYear, point.week, language) : t.notReported}
        change={<Change value={relativeChange(point?.[field] ?? null, earlier?.[field])} label={t.vsWeek} language={language} />} />;
    })}
  </div>;
}

function CommunityTrend({ props }: { props: PageProps }) {
  const { rows, snapshot, labels: t, dark } = props;
  const [metric, setMetric] = useState<"ili" | "ari">("ili");
  const [requestedUnit, setUnit] = useState<"count" | "rate">("count");
  const rateField = metric === "ili" ? "iliRate" : "ariRate";
  const countAvailable = rows.some((row) => row[metric] != null);
  const rateAvailable = rows.some((row) => row[rateField] != null);
  const unit = rateAvailable && (!countAvailable || requestedUnit === "rate") ? "rate" : "count";
  const field = unit === "rate" ? rateField : metric;
  const controls = <div className="chart-controls">
    <div className="segmented" role="group" aria-label={t.community}>
      <button type="button" aria-pressed={metric === "ili"} onClick={() => setMetric("ili")}>ILI</button>
      <button type="button" aria-pressed={metric === "ari"} onClick={() => setMetric("ari")}>ARI</button>
    </div>
    <div className="segmented" role="group" aria-label={t.compareType}>
      <button type="button" disabled={!countAvailable} aria-pressed={unit === "count"} onClick={() => setUnit("count")}>{t.consultations}</button>
      <button type="button" disabled={!rateAvailable} aria-pressed={unit === "rate"} onClick={() => setUnit("rate")}>{t.rates}</button>
    </div>
  </div>;
  const tracks = [{ name: t[field === "ili" ? "iliCount" : field === "ari" ? "ariCount" : field], color: trendColors(dark).accent, values: pointMap(rows, (row) => row[field]), fill: true }];
  return <Chart title={t[metric]} note={unit === "rate" ? t.reportedRate : t.estimate} tracks={tracks} unit={unit} controls={controls}
    reference={field === "ili" ? snapshot.iliThreshold : undefined} className="feature-chart" props={props} />;
}

function HospitalTrend({ props }: { props: PageProps }) {
  const { rows, labels: t, dark } = props;
  const colors = trendColors(dark);
  const tracks: Track[] = [
    { name: t.sari, color: colors.hospital, values: pointMap(rows, (row) => row.sari), fill: true },
    { name: t.icu, color: colors.icu, values: pointMap(rows, (row) => row.icu), kind: "bar" },
  ];
  return <Chart title={t.hospitalTrend} note={t.sariLong} tracks={tracks} className="feature-chart" props={props} />;
}

function PositivityTrend({ rows, props, className }: { rows: VirologyPositivityRow[]; props: PageProps; className?: string }) {
  const { labels: t, dark } = props;
  const tracks = MONITORED_VIRUSES.map((virus) => ({
    name: virus, color: pathogenSeriesColor(virus, dark), values: pointMap(rows.filter((row) => row.virus === virus), (row) => row.positivity),
  }));
  return <Chart title={t.positivityTrend} note={t.positivityNote} unit="percent" tracks={tracks} className={className} props={props} />;
}

function DetectionTrend({ rows, props, eu = false }: { rows: VirologyDetectionRow[]; props: PageProps; eu?: boolean }) {
  const { labels: t, language, dark } = props;
  const [selection, select] = useState("");
  const extraViruses = Array.from(new Set(rows.map((row) => row.virus)))
    .filter((virus) => !MONITORED_VIRUSES.some((name) => name === virus) && virus !== INFLUENZA_ALL_KEY)
    .sort();
  const selected = [...MONITORED_VIRUSES, ...extraViruses].includes(selection) ? selection : "";
  const viruses = selected ? [selected] : MONITORED_VIRUSES;
  const weeks = [...new Set(rows.map((row) => row.week))];
  const tracks = viruses.map((virus) => ({
    name: virusLabel(virus, language), color: pathogenSeriesColor(virus, dark),
    values: new Map(weeks.map((week) => [week, reportedDetections(rows, virus, week)])),
  }));
  return <Chart title={t.detectionTrend} note={eu ? t.euDetectionNote : t.detectionNote} tracks={tracks} className={eu ? "feature-chart" : undefined} props={props}
    controls={rows.length ? <label className="chart-select"><span className="sr-only">{t.virusFilter}</span><select value={selected} onChange={(event) => select(event.target.value)}>
      <option value="">{t.coreViruses}</option>
      {[...MONITORED_VIRUSES, ...extraViruses].map((virus) => <option value={virus} key={virus}>{virusLabel(virus, language)}</option>)}
    </select></label> : null} />;
}

function SeasonComparison({ props }: { props: PageProps }) {
  const { snapshot, labels: t, language, dark } = props;
  const [metric, select] = useState<"ili" | "sariAdmissions" | "sariIcu">("ili");
  const { historical } = snapshot;
  const comparison = historical[metric];
  const colors = trendColors(dark);
  const tracks: Track[] = [
    { name: historical.currentSeasonLabel, color: colors.accent, values: pointMap(comparison.points, (point) => point.current) },
    { name: historical.compareSeasonLabel ?? t.previousSeason, color: colors.muted, dashed: true, values: pointMap(comparison.points, (point) => point.previous) },
  ];
  const comparable = comparison.points.slice().reverse().find((point) => point.current != null && point.previous != null);
  const change = relativeChange(comparable?.current ?? null, comparable?.previous);
  const metrics = [["ili", "ILI"], ["sariAdmissions", "SARI"], ["sariIcu", t.icu]] as const;
  return <>
    {change != null && comparable ? <p className="detail-note"><Change value={change} label={`${weekLabel(comparable.week, language)} · ${t.vsSeason}`} language={language} /></p> : null}
    <Chart title={metric === "ili" ? t.iliCount : metric === "sariAdmissions" ? t.sari : t.icu} tracks={tracks} className="inset-chart" props={props}
      controls={<div className="segmented" role="group" aria-label={t.compareType}>
        {metrics.map(([id, name]) => <button key={id} type="button" aria-pressed={metric === id} onClick={() => select(id)}>{name}</button>)}
      </div>} />
  </>;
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
    { key: "ari", label: t.ariCount }, { key: "ariRate", label: t.ariRate, decimals: 2 },
    { key: "ili", label: t.iliCount }, { key: "iliRate", label: t.iliRate, decimals: 2 },
    { key: "sari", label: t.sari }, { key: "icu", label: t.icu },
  ];
  if (!rows.length) return <p className="empty-chart">{t.unavailable}</p>;
  return <div className="table-region" role="region" tabIndex={0} aria-label={t.weeklyHu}>
    <table><caption className="sr-only">{t.tableHuNote}</caption><thead><tr>
      {sortHeading("week", t.week)}
      {fields.map((field) => field.key === "ili"
        ? <Fragment key={field.key}>{sortHeading("ili", field.label)}</Fragment>
        : <th scope="col" key={field.key}>{field.label}</th>)}
      <th scope="col">{t.highestPositivity}</th>
    </tr></thead><tbody>
      {ordered.map((row) => {
        const leader = snapshot.virology.positivityRows.filter((point) => point.week === row.week).sort((a, b) => b.positivity - a.positivity)[0];
        return <tr key={row.week}><th scope="row">{weekLabel(row.week, language)}</th>
          {fields.map((field) => <td key={field.key}>{number(row[field.key], language, field.decimals)}</td>)}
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
  return <Disclosure id="hu-wastewater" title={t.wastewater} note={wastewater.latestWeek == null ? undefined : weekPeriod(snapshot.selectedYear, wastewater.latestWeek, language, wastewater.latestYear)}>
    {() => <>
      <EChartsPanel title={t.wastewaterTrend} subtitle={t.wastewaterNote} className="feature-chart inset-chart"
        option={wastewater.available ? buildWastewaterTrendOption({ points: wastewater.points, language, dark }) : null} empty={t.unavailable} />
      {latest.length ? <div className="water-readings" aria-label={t.wastewaterLatest}>{latest.map((row) => (
        <div key={row.virus}><VirusName virus={row.virus} language={language} dark={dark} /><strong>{number(row.concentration, language)} <small>GC/L</small></strong></div>
      ))}</div> : null}
      {wastewater.sourceUrl ? <a className="section-link" href={wastewater.sourceUrl} target="_blank" rel="noreferrer">{t.wastewaterSource} ↗</a> : null}
    </>}
  </Disclosure>;
}

export function HungaryPage(props: PageProps) {
  const { snapshot, labels: t } = props;
  return <div className="page-stack detail-stack">
    <ClinicalReadings props={props} />
    <Chapter id="community" title={t.community} note={t.communityNote}><CommunityTrend props={props} /></Chapter>
    <Chapter id="hospital" title={t.hospital} note={t.hospitalNote}><HospitalTrend props={props} /></Chapter>
    <Chapter id="sentinel" title={t.huLab} note={t.huLabNote}>
      <div className="chart-pair">
        <PositivityTrend rows={snapshot.virology.positivityRows} props={props} />
        <DetectionTrend rows={snapshot.virology.detectionRows} props={props} />
      </div>
    </Chapter>
    <div className="detail-disclosures">
      <Disclosure id="season-comparison" title={t.compare} note={t.compareNote}>{() => <SeasonComparison props={props} />}</Disclosure>
      <Disclosure id="clinical-data" title={t.weeklyHu} note={t.tableHuNote}>{() => <ClinicalTable props={props} />}</Disclosure>
      <Wastewater props={props} />
      <a className="section-link" href={ONI_URL} target="_blank" rel="noreferrer">{t.oni} ↗</a>
    </div>
  </div>;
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
  const { snapshot, labels: t, language, dark } = props;
  const { positivityRows, detectionRows, latestWeek } = snapshot.euVirology;
  return <div className="page-stack detail-stack">
    <div className="reading-grid three">
      {MONITORED_VIRUSES.map((virus) => {
        const row = positivityRows.find((item) => item.virus === virus && item.week === latestWeek);
        const previous = latestWeek == null ? null : reportedValue(positivityRows, virus, previousWeek(latestWeek, snapshot.selectedYear));
        const change = row == null || previous == null ? null : row.positivity - previous;
        return <Reading key={virus} name={virus} value={<Percent value={row?.positivity ?? null} language={language} />} color={pathogenSeriesColor(virus, dark)}
          meta={row ? <>{row.tests != null ? `${number(row.tests, language)} ${t.tests.toLocaleLowerCase(language)} · ` : ""}{weekPeriod(snapshot.selectedYear, latestWeek, language)}</> : t.notReported}
          change={<Change value={change} label={t.vsWeek} language={language} unit={` ${t.pp}`} />} />;
      })}
    </div>
    <Chapter id="positivity" title={t.euLab} note={t.euLabNote}>
      <PositivityTrend rows={positivityRows} props={props} className="feature-chart" />
    </Chapter>
    <Chapter id="detections" title={t.detections}>
      <DetectionTrend rows={detectionRows} props={props} eu />
    </Chapter>
    <div className="detail-disclosures">
      <Disclosure id="eu-data" title={t.weeklyEu} note={t.tableEuNote}>{() => <EuTable props={props} />}</Disclosure>
      <a className="section-link" href={ERVISS_URL} target="_blank" rel="noreferrer">{t.erviss} ↗</a>
    </div>
  </div>;
}
