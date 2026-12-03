import type { EChartsOption, SeriesOption } from "echarts";
import { number, weekLabel, weekRank } from "../app/dashboard-data";
import type { Language } from "../app/copy";

export interface Track {
  name: string;
  values: ReadonlyMap<number, number | null>;
  color: string;
  kind?: "line" | "bar";
  /** A comparison series (an earlier season): thinner, dashed and drawn behind. */
  dashed?: boolean;
  fill?: boolean;
  /** Bars sharing a stack id are drawn on top of each other. */
  stack?: string;
  /** Write the series name at the end of its line. */
  endLabel?: boolean;
}

interface TrendArgs {
  tracks: Track[];
  language: Language;
  dark: boolean;
  compact: boolean;
  year: number;
  unit?: "count" | "rate" | "percent";
  threshold?: { value: number; label: string };
  description?: string;
  /** A fixed top of the value axis, so that small multiples share a scale. */
  yMax?: number;
  height?: "short" | "regular";
}

export function trendColors(dark: boolean) {
  return dark
    ? { accent: "#9cc6ea", hospital: "#c3a8e6", icu: "#ecb77f", muted: "#8d9aa8", text: "#edf2f7", grid: "#24303c", axis: "#374452", panel: "#151d26", alert: "#f0a27f", compare: "#7f8c99" }
    : { accent: "#2b6688", hospital: "#7a5a9e", icu: "#b0662a", muted: "#5a6672", text: "#17212b", grid: "#e5eaf0", axis: "#cfd7e0", panel: "#ffffff", alert: "#b4532f", compare: "#9aa5b0" };
}

/** The smallest round number at or above value (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 or 10 times a power of ten). */
export function niceCeil(value: number): number {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((candidate) => candidate * power >= value - 1e-9) ?? 10;
  return step * power;
}

function lastObserved(data: (number | null)[]): number {
  for (let index = data.length - 1; index >= 0; index -= 1) if (data[index] != null) return index;
  return -1;
}

export function buildBriefingTrend({
  tracks, language, dark, compact, year, unit = "count", threshold, description, yMax,
}: TrendArgs): EChartsOption | null {
  const observed = tracks.flatMap((track) => [...track.values].filter(([, value]) => value != null).map(([week]) => week));
  if (!observed.length) return null;
  const colors = trendColors(dark);
  const ranks = observed.map(weekRank);
  const first = Math.min(...ranks);
  const last = Math.max(...ranks);
  const hasWeek53 = observed.includes(53) || [new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year, 11, 31))].some((date) => date.getUTCDay() === 4);
  const weeks = Array.from({ length: 53 }, (_, index) => index + 1)
    .filter((week) => (week !== 53 || hasWeek53) && weekRank(week) >= first && weekRank(week) <= last)
    .sort((a, b) => weekRank(a) - weekRank(b));
  const tick = new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 });
  const decimals = unit === "count" ? 0 : 1;
  const suffix = unit === "percent" ? "%" : "";
  const format = (value: number) => `${number(value, language, decimals)}${suffix}`;
  const labelled = tracks.some((track) => track.endLabel);
  const hasBars = tracks.some((track) => track.kind === "bar");

  const series: SeriesOption[] = tracks.map((track, index) => {
    const data = weeks.map((week) => track.values.get(week) ?? null);
    if (track.kind === "bar") {
      return {
        name: track.name, type: "bar", data, stack: track.stack, barMaxWidth: track.stack ? 22 : 16, barCategoryGap: "28%",
        itemStyle: { color: track.color, borderRadius: track.stack ? 0 : [3, 3, 0, 0] }, z: 2,
        emphasis: { focus: track.stack ? "series" : "none" },
      };
    }
    const latest = lastObserved(data);
    const emphasised = !track.dashed && latest >= 0;
    return {
      name: track.name, type: "line", data, connectNulls: Boolean(track.dashed), symbol: "circle", symbolSize: 5,
      showSymbol: weeks.length <= 12 && !track.dashed, itemStyle: { color: track.color }, z: track.dashed ? 1 : 3,
      lineStyle: { color: track.color, width: track.dashed ? 1.6 : 2.6, type: track.dashed ? [5, 4] : "solid", opacity: track.dashed ? 0.9 : 1 },
      areaStyle: track.fill ? { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${track.color}2e` }, { offset: 1, color: `${track.color}05` }] } } : undefined,
      endLabel: track.endLabel ? { show: true, formatter: track.name, color: track.color, fontSize: 11, fontWeight: track.dashed ? 500 : 650, distance: 6 } : undefined,
      labelLayout: track.endLabel ? { moveOverlap: "shiftY" } : undefined,
      markPoint: emphasised ? {
        silent: true, symbol: "circle", symbolSize: 8, animation: false,
        itemStyle: { color: track.color, borderColor: colors.panel, borderWidth: 2 }, label: { show: false },
        data: [{ name: "latest", coord: [latest, data[latest] as number] }],
      } : undefined,
      markLine: index === 0 && threshold ? {
        silent: true, symbol: "none", animation: false,
        lineStyle: { color: colors.alert, opacity: 0.75, type: [2, 3], width: 1.3 },
        data: [{ yAxis: threshold.value }],
        label: { show: true, position: "insideStartTop", formatter: threshold.label, color: colors.alert, fontSize: 10, fontWeight: 600 },
      } : undefined,
    };
  });

  return {
    animationDuration: 320,
    aria: { enabled: true, label: { description } },
    textStyle: { fontFamily: 'Inter, "Avenir Next", system-ui, sans-serif', color: colors.muted },
    grid: { top: threshold ? 22 : 14, right: labelled ? (compact ? 64 : 78) : compact ? 12 : 18, left: compact ? 40 : 46, bottom: 30 },
    tooltip: {
      trigger: "axis", confine: true, backgroundColor: colors.panel, borderColor: colors.axis, padding: [8, 11],
      textStyle: { color: colors.text, fontSize: 12 }, axisPointer: { type: hasBars ? "shadow" : "line", lineStyle: { color: colors.axis }, shadowStyle: { color: `${colors.muted}14` } },
      valueFormatter: (value) => value == null || value === "-" ? "–" : format(Number(value)),
    },
    xAxis: {
      type: "category", data: weeks.map((week) => weekLabel(week, language)), boundaryGap: hasBars,
      axisTick: { show: false }, axisLine: { lineStyle: { color: colors.axis } },
      axisLabel: { color: colors.muted, fontSize: 10.5, margin: 10, hideOverlap: true },
    },
    yAxis: {
      type: "value", min: 0,
      max: yMax ?? (unit === "percent"
        ? (extent: { max: number }) => Math.min(100, niceCeil(Math.max(5, extent.max)))
        : threshold ? (extent: { max: number }) => niceCeil(Math.max(extent.max, threshold.value * 1.08)) : undefined),
      splitNumber: 4, minInterval: unit === "count" ? 1 : undefined,
      axisLabel: { color: colors.muted, fontSize: 10.5, formatter: (value: number) => `${tick.format(value)}${suffix}` },
      splitLine: { lineStyle: { color: colors.grid } },
    },
    series,
  };
}
