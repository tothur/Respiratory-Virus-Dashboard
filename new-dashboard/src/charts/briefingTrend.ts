import type { EChartsOption, SeriesOption } from "echarts";
import { number, weekLabel, weekRank } from "../app/dashboard-data";
import type { Language } from "../app/copy";

export interface Track {
  name: string;
  values: ReadonlyMap<number, number | null>;
  color: string;
  kind?: "line" | "bar";
  dashed?: boolean;
  fill?: boolean;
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
}

export function trendColors(dark: boolean) {
  return dark
    ? { accent: "#87cdc2", hospital: "#93b7f0", icu: "#eab681", muted: "#8e9da9", text: "#e7eeed", grid: "#30424b", panel: "#18272d", alert: "#eab681" }
    : { accent: "#286f66", hospital: "#5279ab", icu: "#a3612b", muted: "#65747b", text: "#182b33", grid: "#e1e7e7", panel: "#ffffff", alert: "#8a5329" };
}

export function buildBriefingTrend({ tracks, language, dark, compact, year, unit = "count", threshold, description }: TrendArgs): EChartsOption | null {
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
  const series: SeriesOption[] = tracks.map((track, i) => {
    const data = weeks.map((week) => track.values.get(week) ?? null);
    if (track.kind === "bar") {
      return { name: track.name, type: "bar", data, barMaxWidth: 18, itemStyle: { color: track.color, borderRadius: [3, 3, 0, 0] } };
    }
    return {
      name: track.name, type: "line", data, connectNulls: false, symbol: "circle", symbolSize: 5,
      showSymbol: weeks.length <= 16, itemStyle: { color: track.color },
      lineStyle: { color: track.color, width: track.dashed ? 1.8 : 2.7, type: track.dashed ? "dashed" : "solid" },
      areaStyle: track.fill ? { color: track.color, opacity: 0.075 } : undefined,
      markLine: i === 0 && threshold ? {
        silent: true, symbol: "none", lineStyle: { color: colors.alert, opacity: 0.67, type: "dashed" },
        data: [{ yAxis: threshold.value, name: threshold.label }], label: { show: false },
      } : undefined,
    };
  });
  return {
    animationDuration: 280, aria: { enabled: true, label: { description } },
    textStyle: { fontFamily: 'Inter, "Avenir Next", system-ui, sans-serif', color: colors.muted },
    grid: { top: 16, right: compact ? 14 : 22, left: compact ? 43 : 48, bottom: 34 },
    tooltip: { trigger: "axis", confine: true, backgroundColor: colors.panel, borderColor: colors.grid,
      textStyle: { color: colors.text, fontSize: 12 },
      valueFormatter: (value) => value == null || value === "-" ? "–" : `${number(Number(value), language, unit === "count" ? 0 : 1)}${unit === "percent" ? "%" : ""}`,
    },
    xAxis: { type: "category", data: weeks.map((week) => weekLabel(week, language)),
      boundaryGap: tracks.some((track) => track.kind === "bar"),
      axisTick: { show: false }, axisLine: { lineStyle: { color: colors.grid } },
      axisLabel: { color: colors.muted, fontSize: 11, margin: 11, hideOverlap: true, showMaxLabel: true },
    },
    yAxis: { type: "value", min: 0, max: unit === "percent" ? (extent) => Math.min(100, Math.max(10, Math.ceil(extent.max / 10) * 10))
      : threshold ? (extent) => Math.ceil(Math.max(extent.max, threshold.value) * 1.08 / 5000) * 5000 : undefined,
      splitNumber: 4, minInterval: unit === "count" ? 1 : undefined,
      axisLabel: { color: colors.muted, fontSize: 11, formatter: (value: number) => `${tick.format(value)}${unit === "percent" ? "%" : ""}` },
      splitLine: { lineStyle: { color: colors.grid, type: "solid" } },
    },
    series,
  };
}
