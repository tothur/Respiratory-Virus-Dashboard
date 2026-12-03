import { INFLUENZA_ALL_KEY, type DashboardDataSource } from "../data/adapter";
import type { DashboardSnapshot, VirologyDetectionRow, VirologyPositivityRow } from "../domain/model";
import type { Language } from "./copy";

export const ONI_URL = "https://nngyk.gov.hu/hu/integralt-felugyeleti-rendszer-eredmenyei.html";
export const ERVISS_URL = "https://www.ecdc.europa.eu/en/publications-data/european-respiratory-virus-surveillance-summary-erviss";
export const MONITORED_VIRUSES = ["Influenza", "RSV", "SARS-CoV-2"] as const;
export type MonitoredVirus = typeof MONITORED_VIRUSES[number];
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

export function weekPeriod(season: number, week: number | null, language: Language, calendarYear?: number | null): string {
  if (week == null) return "–";
  const year = calendarYear ?? (week >= 40 ? season : season + 1);
  const january4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(Date.UTC(year, 0, 4 - ((january4.getUTCDay() + 6) % 7) + 7 * (week - 1)));
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  const formatter = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" });
  return `${year} ${weekLabel(week, language)} · ${formatter.format(monday)} – ${formatter.format(sunday)}`;
}

export function number(value: number | null | undefined, language: Language, decimals = 0): string {
  if (value == null || !Number.isFinite(value)) return "–";
  return new Intl.NumberFormat(language, { maximumFractionDigits: decimals }).format(value);
}

export function delta(value: number, language: Language, unit = "%"): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${number(Math.abs(rounded), language, 1)}${unit}`;
}

export function relativeChange(value: number | null, previous: number | null | undefined): number | null {
  return value == null || previous == null || previous <= 0 ? null : (100 * (value - previous)) / previous;
}

export function virusLabel(virus: string, language: Language): string {
  if (virus === INFLUENZA_ALL_KEY) return language === "hu" ? "Influenza (összes)" : "Influenza (all)";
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
}

export function clinicalWeeks(source: DashboardDataSource, snapshot: DashboardSnapshot): ClinicalWeek[] {
  const weeks = new Map<number, ClinicalWeek>();
  function record(week: number): ClinicalWeek {
    const existing = weeks.get(week);
    if (existing) return existing;
    const created = { week, ili: null, ari: null, iliRate: null, ariRate: null, sari: null, icu: null };
    weeks.set(week, created);
    return created;
  }
  for (const row of source.respiratoryData.weekly) {
    if (row.year !== snapshot.selectedYear || (row.dataset ?? "NNGYK") !== "NNGYK" || (row.region ?? "National") !== "National") continue;
    if (row.virus === CLINICAL_SYNDROMES.ili) {
      Object.assign(record(row.week), { ili: row.cases ?? null, iliRate: row.ratePer100k ?? null });
    } else if (row.virus === CLINICAL_SYNDROMES.ari) {
      Object.assign(record(row.week), { ari: row.cases ?? null, ariRate: row.ratePer100k ?? null });
    }
  }
  for (const row of source.respiratoryData.sariWeekly) {
    if (row.year === snapshot.selectedYear) Object.assign(record(row.week), { sari: row.admissions ?? null, icu: row.icu ?? null });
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
