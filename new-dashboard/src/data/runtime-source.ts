import type { DashboardDataSource } from "./adapter";
import { createBundledDataSource } from "./adapter";
import { RespiratoryDataSchema, WastewaterPayloadSchema } from "./contracts";

const DEFAULT_DATASET = "NNGYK";
const DEFAULT_ILI_VIRUS = "ILI (flu-like illness)";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function toOptionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length ? normalized : null;
}

function normalizeVirusName(name: unknown): string {
  const raw = toOptionalString(name);
  if (!raw) return DEFAULT_ILI_VIRUS;

  const normalized = raw
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/^ili\s*\(\s*flu[-\s]*like illness\s*\)$/i.test(normalized)) return DEFAULT_ILI_VIRUS;
  if (/^influenza$/i.test(normalized)) return "Influenza";
  if (/^influenza\s+a$/i.test(normalized)) return "Influenza A";
  if (/^influenza\s+b$/i.test(normalized)) return "Influenza B";
  if (/^influenza\s+untyped$/i.test(normalized)) return "Influenza (untyped)";
  if (/^influenza\s+a\s*\(\s*h1n1pdm09\s*\)$/i.test(normalized) || /^influenza\s+a\s*\(\s*h1pdm09\s*\)$/i.test(normalized)) {
    return "Influenza A(H1N1pdm09)";
  }
  if (/^a\s*\(\s*h1\s*\)\s*pdm09$/i.test(normalized)) return "Influenza A(H1N1pdm09)";
  if (/^influenza\s+a\s*\(\s*h3\s*\)$/i.test(normalized)) return "Influenza A(H3)";
  if (/^a\s*\(\s*h3\s*\)$/i.test(normalized)) return "Influenza A(H3)";
  if (/^influenza\s+a\s*\(\s*nt\s*\)$/i.test(normalized)) return "Influenza A(NT)";
  if (/^a\s*\(\s*unknown\s*\)$/i.test(normalized)) return "Influenza A(NT)";
  if (/^sars[-\s]*cov[-\s]*2$/i.test(normalized)) return "SARS-CoV-2";
  if (
    /^rs[-\s]*v(i[íi]rus)?$/i.test(normalized) ||
    /^rs\s+v[íi]rus$/i.test(normalized) ||
    /^l[eé]g[uú]ti\s+[oó]ri[aá]ssejtes\s+v[íi]rus$/i.test(normalized)
  ) {
    return "RSV";
  }

  return normalized;
}

function weekSortValue(week: number): number {
  return week >= 40 ? week : week + 53;
}

function weekCompare(a: number, b: number): number {
  return weekSortValue(a) - weekSortValue(b);
}

function inferFsCandidate(relativePath: string): string | null {
  try {
    if (!import.meta.env.DEV) return null;
    const absolute = new URL(/* @vite-ignore */ relativePath, import.meta.url).pathname;
    if (!absolute) return null;
    return `/@fs${absolute}`;
  } catch {
    return null;
  }
}

interface LoadedPayload { payload: unknown; location: string }

async function fetchJson(url: string): Promise<{ payload: unknown } | null> {
  try {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) return null;
    return { payload: await response.json() };
  } catch {
    return null;
  }
}

async function loadRawNngykPayload(): Promise<LoadedPayload | null> {
  const fsCandidate = inferFsCandidate("../../nngyk_all.json");
  const candidates = ["./nngyk_all.json", "/nngyk_all.json", ...(fsCandidate ? [fsCandidate] : [])];

  for (const candidate of candidates) {
    const loaded = await fetchJson(candidate);
    if (loaded != null) return { ...loaded, location: candidate };
  }

  try {
    const mod = await import("@nngyk-all");
    return { payload: mod.default, location: "@nngyk-all" };
  } catch {
    return null;
  }
}

async function loadRawErvissPayload(): Promise<LoadedPayload | null> {
  const fsCandidates = [
    inferFsCandidate("../../erviss_data/erviss_sari.json"),
    inferFsCandidate("../../erviss_sari.json"),
  ].filter((value): value is string => typeof value === "string");
  const candidates = ["./erviss_data/erviss_sari.json", "/erviss_data/erviss_sari.json", "./erviss_sari.json", "/erviss_sari.json", ...fsCandidates];

  for (const candidate of candidates) {
    const loaded = await fetchJson(candidate);
    if (loaded != null) return { ...loaded, location: candidate };
  }

  try {
    const mod = await import("@erviss-sari");
    return { payload: mod.default, location: "@erviss-sari" };
  } catch {
    return null;
  }
}

async function loadRawWastewaterPayload(): Promise<LoadedPayload | null> {
  const fsCandidate = inferFsCandidate("../../wastewater.json");
  const candidates = ["./wastewater.json", "/wastewater.json", ...(fsCandidate ? [fsCandidate] : [])];
  for (const candidate of candidates) {
    const loaded = await fetchJson(candidate);
    if (loaded != null) return { ...loaded, location: candidate };
  }
  try {
    const mod = await import("@wastewater");
    return { payload: mod.default, location: "@wastewater" };
  } catch {
    return null;
  }
}

function applyWastewaterPayload(base: DashboardDataSource, payload: unknown, location: string): DashboardDataSource | null {
  const parsed = WastewaterPayloadSchema.safeParse(payload);
  if (!parsed.success || !parsed.data.national.length) return null;
  const points = parsed.data.national
    .map((row) => ({
      year: row.year,
      week: row.week,
      label: `W${String(row.week).padStart(2, "0")}`,
      virus: normalizeVirusName(row.virus),
      concentration: row.concentration,
      unit: row.unit,
    }))
    .sort((a, b) => a.year - b.year || a.week - b.week || a.virus.localeCompare(b.virus));
  return withNote(
    {
      ...base,
      wastewater: {
        available: true,
        sourceUrl: parsed.data.source ?? null,
        sourceUpdatedAt: parsed.data.source_updated_at ?? null,
        provisional: parsed.data.provisional,
        points,
      },
    },
    `Loaded NNGYK wastewater feed from ${location}.`
  );
}

function buildDataSourceFromNngyk(payload: unknown, location: string): DashboardDataSource | null {
  if (!Array.isArray(payload)) return null;

  const weekly = new Map<string, {
    dataset: string;
    year: number;
    week: number;
    virus: string;
    cases: number | null;
    ratePer100k?: number;
    region: string;
  }>();
  const sari = new Map<string, { year: number; week: number; admissions: number | null; icu: number | null; detections?: Record<string, number> }>();
  const viroDetections = new Map<string, { year: number; week: number; virus: string; detections: number }>();
  const viroPositivity = new Map<string, { year: number; week: number; virus: string; positivity: number }>();
  const years = new Set<number>();
  const viruses = new Set<string>();

  for (const entry of payload) {
    if (!isRecord(entry)) continue;
    const payloadObj = isRecord(entry.payload) ? entry.payload : null;
    if (!payloadObj) continue;

    const weeklyRowsRaw = Array.isArray(payloadObj.weekly) ? payloadObj.weekly : [];
    const metadata = isRecord(payloadObj.metadata) ? payloadObj.metadata : null;
    const seasonYear =
      toFiniteNumber(entry.season_year) ??
      toFiniteNumber(metadata?.season_year) ??
      toFiniteNumber(isRecord(weeklyRowsRaw[0]) ? weeklyRowsRaw[0].year : null);
    const baseWeek =
      toFiniteNumber(entry.week) ?? toFiniteNumber(isRecord(weeklyRowsRaw[0]) ? weeklyRowsRaw[0].week : null);

    for (const rowValue of weeklyRowsRaw) {
      if (!isRecord(rowValue)) continue;
      const year = toFiniteNumber(rowValue.year) ?? seasonYear;
      const week = toFiniteNumber(rowValue.week) ?? baseWeek;
      if (year == null || week == null) continue;

      const dataset = toOptionalString(rowValue.dataset) ?? DEFAULT_DATASET;
      const virus = normalizeVirusName(rowValue.virus);
      const region = toOptionalString(rowValue.region) ?? "National";
      const cases = toFiniteNumber(rowValue.cases);
      const ratePer100k = toFiniteNumber(rowValue.rate_per_100k);
      if (cases == null && ratePer100k == null) continue;

      const key = `${dataset}::${year}::${week}::${virus}::${region}`;
      const current = weekly.get(key);
      if (current) {
        if (cases != null) current.cases = (current.cases ?? 0) + cases;
        if (ratePer100k != null) current.ratePer100k = ratePer100k;
      } else {
        weekly.set(key, { dataset, year, week, virus, cases, ratePer100k: ratePer100k ?? undefined, region });
      }
      years.add(year);
      viruses.add(virus);
    }

    const sariObj = isRecord(payloadObj.sari) ? payloadObj.sari : null;
    if (sariObj && seasonYear != null) {
      const week = toFiniteNumber(sariObj.week) ?? baseWeek;
      const admissions = toFiniteNumber(sariObj.admissions);
      const icu = toFiniteNumber(sariObj.icu);
      if (week != null && (admissions != null || icu != null)) {
        const key = `${seasonYear}::${week}`;
        const current = sari.get(key) ?? { year: seasonYear, week, admissions: null, icu: null };
        if (admissions != null) current.admissions = (current.admissions ?? 0) + admissions;
        if (icu != null) current.icu = (current.icu ?? 0) + icu;
        if (isRecord(sariObj.detections)) {
          const detections: Record<string, number> = { ...(current.detections ?? {}) };
          for (const [name, value] of Object.entries(sariObj.detections)) {
            const count = toFiniteNumber(value);
            if (count != null && count >= 0) detections[normalizeVirusName(name)] = count;
          }
          if (Object.keys(detections).length) current.detections = detections;
        }
        sari.set(key, current);
        years.add(seasonYear);
      }
    }

    const virologyObj = isRecord(payloadObj.virology) ? payloadObj.virology : null;
    if (virologyObj && seasonYear != null && baseWeek != null) {
      const detections = Array.isArray(virologyObj.detections) ? virologyObj.detections : [];
      const positivity = Array.isArray(virologyObj.positivity) ? virologyObj.positivity : [];

      for (const rowValue of detections) {
        if (!isRecord(rowValue)) continue;
        const virus = normalizeVirusName(rowValue.virus);
        const detectionsValue = toFiniteNumber(rowValue.detections);
        if (detectionsValue == null) continue;
        years.add(seasonYear);
        const key = `${seasonYear}::${baseWeek}::${virus}`;
        const current = viroDetections.get(key);
        if (current) {
          current.detections += detectionsValue;
        } else {
          viroDetections.set(key, { year: seasonYear, week: baseWeek, virus, detections: detectionsValue });
        }
      }

      for (const rowValue of positivity) {
        if (!isRecord(rowValue)) continue;
        const virus = normalizeVirusName(rowValue.virus);
        const positivityValue = toFiniteNumber(rowValue.positivity);
        if (positivityValue == null) continue;
        years.add(seasonYear);
        const key = `${seasonYear}::${baseWeek}::${virus}`;
        const current = viroPositivity.get(key);
        if (!current || positivityValue > current.positivity) {
          viroPositivity.set(key, { year: seasonYear, week: baseWeek, virus, positivity: positivityValue });
        }
      }
    }
  }

  if (!years.size) return null;

  const inferredSeasonLabels: Record<string, string> = {};
  const sortedYears = Array.from(years).sort((a, b) => a - b);
  for (const year of sortedYears) {
    inferredSeasonLabels[String(year)] = `${year}-${year + 1}`;
  }

  const candidate = RespiratoryDataSchema.parse({
    years: sortedYears,
    weekly: Array.from(weekly.values()).sort(
      (a, b) => a.year - b.year || weekCompare(a.week, b.week) || a.virus.localeCompare(b.virus)
    ),
    sariWeekly: Array.from(sari.values()).sort((a, b) => a.year - b.year || weekCompare(a.week, b.week)),
    virologyDetections: Array.from(viroDetections.values()).sort(
      (a, b) => a.year - b.year || weekCompare(a.week, b.week) || a.virus.localeCompare(b.virus)
    ),
    virologyPositivity: Array.from(viroPositivity.values()).sort(
      (a, b) => a.year - b.year || weekCompare(a.week, b.week) || a.virus.localeCompare(b.virus)
    ),
    ervissDetections: [],
    ervissPositivity: [],
    viruses: Array.from(viruses).sort((a, b) => a.localeCompare(b)),
    datasets: {
      NNGYK: {
        name: "ONI (Hungary)",
        description: "National clinical surveillance from ONI integrated reports.",
      },
    },
  });

  return {
    source: "nngyk_all",
    respiratoryData: candidate,
    seasonLabels: inferredSeasonLabels,
    wastewater: {
      available: false,
      sourceUrl: null,
      sourceUpdatedAt: null,
      provisional: true,
      points: [],
    },
    note: `Loaded live bulletin extract from ${location}.`,
  };
}

function withNote(base: DashboardDataSource, note: string): DashboardDataSource {
  const existing = base.note ? `${base.note} ${note}` : note;
  return {
    ...base,
    note: existing,
  };
}

function applyErvissPayload(base: DashboardDataSource, payload: unknown, location: string): DashboardDataSource | null {
  if (!isRecord(payload)) return null;
  const latestYear = toFiniteNumber(payload.latest_year);
  const detectionsRaw = Array.isArray(payload.detections) ? payload.detections : [];
  const positivityRaw = Array.isArray(payload.positivity) ? payload.positivity : [];

  const detections = detectionsRaw
    .map((entry) => {
      if (!isRecord(entry)) return null;
      const year = toFiniteNumber(entry.year) ?? latestYear;
      const week = toFiniteNumber(entry.week);
      const detectionsValue = toFiniteNumber(entry.detections);
      const virus = normalizeVirusName(entry.virus);
      if (year == null || week == null || detectionsValue == null || !virus) return null;
      return { year, week, virus, detections: detectionsValue };
    })
    .filter((row): row is { year: number; week: number; virus: string; detections: number } => row !== null)
    .sort((a, b) => a.year - b.year || a.week - b.week || a.virus.localeCompare(b.virus));

  const positivity = positivityRaw
    .map((entry) => {
      if (!isRecord(entry)) return null;
      const year = toFiniteNumber(entry.year) ?? latestYear;
      const week = toFiniteNumber(entry.week);
      const positivityValue = toFiniteNumber(entry.positivity);
      const tests = toFiniteNumber(entry.tests);
      const virus = normalizeVirusName(entry.virus);
      if (year == null || week == null || positivityValue == null || !virus) return null;
      return { year, week, virus, positivity: positivityValue, tests: tests != null && Number.isInteger(tests) && tests >= 0 ? tests : undefined };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => a.year - b.year || a.week - b.week || a.virus.localeCompare(b.virus));

  if (!detections.length && !positivity.length) return null;

  const merged = RespiratoryDataSchema.parse({
    ...base.respiratoryData,
    ervissDetections: detections,
    ervissPositivity: positivity,
    datasets: {
      ...(isRecord(base.respiratoryData.datasets) ? base.respiratoryData.datasets : {}),
      ERVISS: {
        name: "ERVISS (EU/EEA)",
        description: "EU/EEA SARI virological detections and positivity from ECDC ERVISS.",
      },
    },
  });

  return withNote(
    {
      ...base,
      respiratoryData: merged,
    },
    `Loaded ERVISS feed from ${location}.`
  );
}

function timestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

async function loadDataStatus(): Promise<unknown> {
  const fsCandidate = inferFsCandidate("../../data_status.json");
  for (const candidate of ["./data_status.json", "/data_status.json", ...(fsCandidate ? [fsCandidate] : [])]) {
    const loaded = await fetchJson(candidate);
    if (loaded != null) return loaded.payload;
  }
  try {
    return (await import("@data-status")).default;
  } catch {
    return null;
  }
}

/** When the data last actually changed. The updater stamps changed_at in data_status.json for
 * each feed only when its content changes, so routine checks that find nothing new do not move
 * the date. Without that file, falls back to the generated_at stamps of the feeds. */
function latestUpdate(status: unknown, ...loaded: (LoadedPayload | null)[]): string | null {
  const stamped = isRecord(status)
    ? Object.values(status).map((entry) => (isRecord(entry) ? timestamp(entry.changed_at) : null))
    : [];
  const generated = loaded.map((entry) => (entry && isRecord(entry.payload) ? timestamp(entry.payload.generated_at) : null));
  const times = (stamped.some((time) => time != null) ? stamped : generated).filter((time): time is number => time != null);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

export async function loadRuntimeDataSource(): Promise<DashboardDataSource> {
  const [loadedNngyk, loadedWastewater, loadedErviss, status] = await Promise.all([
    loadRawNngykPayload(), loadRawWastewaterPayload(), loadRawErvissPayload(), loadDataStatus(),
  ]);
  return { ...combineFeeds(loadedNngyk, loadedWastewater, loadedErviss), updatedAt: latestUpdate(status, loadedNngyk, loadedWastewater, loadedErviss) };
}

function combineFeeds(loadedNngyk: LoadedPayload | null, loadedWastewater: LoadedPayload | null, loadedErviss: LoadedPayload | null): DashboardDataSource {
  let base: DashboardDataSource;

  if (!loadedNngyk) {
    base = createBundledDataSource("nngyk_all.json not found; using bundled sample.");
  } else {
    const parsed = buildDataSourceFromNngyk(loadedNngyk.payload, loadedNngyk.location);
    base =
      parsed ??
      createBundledDataSource("nngyk_all.json present but invalid for weekly aggregation; using bundled sample.");
  }

  if (loadedWastewater) {
    base =
      applyWastewaterPayload(base, loadedWastewater.payload, loadedWastewater.location) ??
      withNote(base, "Wastewater feed present but invalid.");
  } else {
    base = withNote(base, "Wastewater feed not found.");
  }

  if (!loadedErviss) {
    return withNote(base, "ERVISS feed not found.");
  }

  const merged = applyErvissPayload(base, loadedErviss.payload, loadedErviss.location);
  if (!merged) {
    return withNote(base, "ERVISS feed present but invalid.");
  }

  return merged;
}
