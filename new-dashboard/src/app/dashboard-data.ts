import { INFLUENZA_ALL_KEY, type DashboardDataSource } from "../data/adapter";
import type { VirologyDetectionRow, VirologyPositivityRow } from "../domain/model";
import type { Language } from "./copy";

export const ONI_URL = "https://nngyk.gov.hu/hu/integralt-felugyeleti-rendszer-eredmenyei.html";
export const ERVISS_URL = "https://www.ecdc.europa.eu/en/publications-data/european-respiratory-virus-surveillance-summary-erviss";
export const MONITORED_VIRUSES = ["Influenza", "RSV", "SARS-CoV-2"] as const;
export type MonitoredVirus = typeof MONITORED_VIRUSES[number];
// Data keys: they must match the "virus" values in nngyk_all.json, so they are not display text.
export const CLINICAL_SYNDROMES = { ili: "ILI (flu-like illness)", ari: "ARI (acute respiratory infection)" } as const;

export function weekRank(week: number): number {
  return week >= 40 ? week : week + 53;
}

export function previousWeek(week: number, season: number): number | null {
  if (week === 40) return null;
  return week === 1 ? isoLastWeek(season) : week - 1;
}

function isoLastWeek(year: number): number {
  return [new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year, 11, 31))].some((date) => date.getUTCDay() === 4) ? 53 : 52;
}

export function weekLabel(week: number, language: Language): string {
  return `${language === "hu" ? "H" : "W"}${String(week).padStart(2, "0")}`;
}

function weekBounds(season: number, week: number, calendarYear?: number | null): { year: number; monday: Date; sunday: Date } {
  const year = calendarYear ?? (week >= 40 ? season : season + 1);
  const january4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(Date.UTC(year, 0, 4 - ((january4.getUTCDay() + 6) % 7) + 7 * (week - 1)));
  return { year, monday, sunday: new Date(monday.getTime() + 6 * 86400000) };
}

export function weekPeriod(season: number, week: number | null, language: Language, calendarYear?: number | null): string {
  if (week == null) return "–";
  const { year, monday, sunday } = weekBounds(season, week, calendarYear);
  const formatter = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" });
  return `${year} ${weekLabel(week, language)} · ${formatter.format(monday)} – ${formatter.format(sunday)}`;
}

/** A compact week label for tight spaces: "W47 · Nov 16 – 22", "H47 · nov. 16–22.". */
export function shortWeekPeriod(season: number, week: number | null, language: Language): string {
  if (week == null) return "–";
  const { monday, sunday } = weekBounds(season, week);
  const formatter = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" }) as Intl.DateTimeFormat & {
    formatRange?: (start: Date, end: Date) => string;
  };
  const range = formatter.formatRange?.(monday, sunday) ?? `${formatter.format(monday)} – ${formatter.format(sunday)}`;
  return `${weekLabel(week, language)} · ${range}`;
}

/** Formats a number; with fixed, always shows the given decimals (1,505.0 rather than 1,505) so table columns line up. */
export function number(value: number | null | undefined, language: Language, decimals = 0, fixed = false): string {
  if (value == null || !Number.isFinite(value)) return "–";
  return new Intl.NumberFormat(language, { maximumFractionDigits: decimals, minimumFractionDigits: fixed ? decimals : 0 }).format(value);
}

export function delta(value: number, language: Language, unit = "%"): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${number(Math.abs(rounded), language, 1)}${unit}`;
}

export function relativeChange(value: number | null, previous: number | null | undefined): number | null {
  return value == null || previous == null || previous <= 0 ? null : (100 * (value - previous)) / previous;
}

export function virusLabel(virus: string, language: Language): string {
  if (virus === INFLUENZA_ALL_KEY) return language === "hu" ? "Influenza (összes típus)" : "Influenza (all types)";
  if (virus === "Influenza A(H1N1pdm09)") return "Influenza A(H1N1)pdm09";
  if (virus === "Influenza A(NT)") return language === "hu" ? "Influenza A, altípus nem meghatározott" : "Influenza A, not subtyped";
  return virus;
}

export interface ClinicalWeek {
  week: number;
  ili: number | null;
  ari: number | null;
  iliRate: number | null;
  ariRate: number | null;
  sari: number | null;
  icu: number | null;
  /** Viruses detected in samples from SARI patients that week, by virus. */
  sariDetections: Record<string, number> | null;
}

export function clinicalWeeks(source: DashboardDataSource, season: number): ClinicalWeek[] {
  const weeks = new Map<number, ClinicalWeek>();
  function record(week: number): ClinicalWeek {
    const existing = weeks.get(week);
    if (existing) return existing;
    const created: ClinicalWeek = { week, ili: null, ari: null, iliRate: null, ariRate: null, sari: null, icu: null, sariDetections: null };
    weeks.set(week, created);
    return created;
  }
  for (const row of source.respiratoryData.weekly) {
    if (row.year !== season || (row.dataset ?? "NNGYK") !== "NNGYK" || (row.region ?? "National") !== "National") continue;
    if (row.virus === CLINICAL_SYNDROMES.ili) {
      Object.assign(record(row.week), { ili: row.cases ?? null, iliRate: row.ratePer100k ?? null });
    } else if (row.virus === CLINICAL_SYNDROMES.ari) {
      Object.assign(record(row.week), { ari: row.cases ?? null, ariRate: row.ratePer100k ?? null });
    }
  }
  for (const row of source.respiratoryData.sariWeekly) {
    if (row.year !== season) continue;
    const detections = (row as { detections?: unknown }).detections;
    Object.assign(record(row.week), {
      sari: row.admissions ?? null, icu: row.icu ?? null,
      sariDetections: detections && typeof detections === "object" ? detections as Record<string, number> : null,
    });
  }
  return [...weeks.values()].sort((a, b) => weekRank(a.week) - weekRank(b.week));
}

export function reportedValue(rows: VirologyPositivityRow[], virus: string, week: number | null): number | null {
  return rows.find((row) => row.week === week && row.virus === virus)?.positivity ?? null;
}

export function reportedDetections(rows: VirologyDetectionRow[], virus: string, week: number): number | null {
  const exact = rows.find((row) => row.week === week && row.virus === virus);
  if (exact) return exact.detections;
  if (virus === "Influenza") return rows.find((row) => row.week === week && row.virus === INFLUENZA_ALL_KEY)?.detections ?? null;
  return null;
}

/** A week-on-week change. Counts below 50 change by whole people, where a percentage would overstate the move. */
export interface Movement { value: number; kind: "relative" | "absolute" | "points" }

export function countMovement(current: number | null | undefined, previous: number | null | undefined): Movement | null {
  if (current == null || previous == null) return null;
  if (previous < 50) return { value: current - previous, kind: "absolute" };
  return { value: (100 * (current - previous)) / previous, kind: "relative" };
}

export function pointMovement(current: number | null | undefined, previous: number | null | undefined): Movement | null {
  return current == null || previous == null ? null : { value: current - previous, kind: "points" };
}

/** Consecutive weekly rises (positive) or falls (negative) ending at the latest observation. */
export function streak(values: (number | null)[]): number {
  const observed = values.filter((value): value is number => value != null);
  let count = 0;
  let direction = 0;
  for (let index = observed.length - 1; index > 0; index -= 1) {
    const step = Math.sign(observed[index] - observed[index - 1]);
    if (step === 0 || (direction !== 0 && step !== direction)) break;
    direction = step;
    count += 1;
  }
  return direction * count;
}

export function dateLabel(iso: string | null | undefined, language: Language): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "–";
  return new Intl.DateTimeFormat(language === "hu" ? "hu-HU" : "en-GB", { year: "numeric", month: "short", day: "numeric", timeZone: "Europe/Budapest" }).format(date);
}

/** Positivity of one virus across the season's weeks, for sparklines. */
export function positivitySeries(rows: VirologyPositivityRow[], virus: string): (number | null)[] {
  const weeks = [...new Set(rows.map((row) => row.week))].sort((a, b) => weekRank(a) - weekRank(b));
  return weeks.map((week) => reportedValue(rows, virus, week));
}
