import type { EChartsOption, SeriesOption } from "echarts";
import type { WastewaterPoint } from "../domain/model";
import { virusLabel } from "../app/dashboard-data";
import type { Language } from "../app/copy";

interface WastewaterTrendArgs {
  points: WastewaterPoint[];
  language: Language;
  dark: boolean;
  /** Label for the shaded band of concentrations at or below the detection limit. */
  belowLimitLabel: string;
}

/**
 * Concentrations up to this level (genome copies per litre) mean the virus is at or below the
 * detection limit at most sites. NNGYK publishes no single limit; it calls this range "low (below
 * or near the detection limit)". Its national averages bottom out at about 1,450-1,700 GC/L for
 * every virus (92 weeks, 2025-2026), and it reported RSV as undetected at every site in 2026 W47
 * at 1,673 GC/L, so 2,000 GC/L marks that floor with a small margin.
 */
export const DETECTION_LIMIT_BAND = 2000;
const AXIS_MIN = 1000;

const COLORS: Record<string, { light: string; dark: string }> = {
  "Influenza A": { light: "#db2777", dark: "#f472b6" },
  "Influenza B": { light: "#9333ea", dark: "#c084fc" },
  RSV: { light: "#0f766e", dark: "#2dd4bf" },
  "SARS-CoV-2": { light: "#2563eb", dark: "#60a5fa" },
};

export function buildWastewaterTrendOption({ points, language, dark, belowLimitLabel }: WastewaterTrendArgs): EChartsOption {
  const weeks = Array.from(new Set(points.map((point) => `${point.year}-W${String(point.week).padStart(2, "0")}`))).sort();
  const viruses = Array.from(new Set(points.map((point) => point.virus))).sort();
  const numberFormatter = new Intl.NumberFormat(language === "hu" ? "hu-HU" : "en-US", { maximumFractionDigits: 0 });
  const muted = dark ? "#cbd5e1" : "#475569";
  const series: SeriesOption[] = viruses.map((virus, index) => {
    const values = new Map(
      points.filter((point) => point.virus === virus).map((point) => [`${point.year}-W${String(point.week).padStart(2, "0")}`, point.concentration])
    );
    const palette = COLORS[virus] ?? { light: "#64748b", dark: "#94a3b8" };
    return {
      name: virusLabel(virus, language),
      type: "line",
      data: weeks.map((week) => values.get(week) ?? null),
      smooth: 0.2,
      connectNulls: false,
      symbol: "circle",
      symbolSize: 6,
      lineStyle: { width: 2.4, color: dark ? palette.dark : palette.light },
      itemStyle: { color: dark ? palette.dark : palette.light },
      emphasis: { focus: "series" },
      ...(index === 0 ? {
        markArea: {
          silent: true,
          itemStyle: { color: dark ? "rgba(148,163,184,.14)" : "rgba(15,23,42,.06)" },
          label: { show: true, position: "insideBottomLeft", distance: 4, color: muted, fontSize: 11, fontWeight: 500, formatter: belowLimitLabel },
          data: [[{ yAxis: AXIS_MIN }, { yAxis: DETECTION_LIMIT_BAND }]],
        },
      } : {}),
    };
  });

  return {
    animationDuration: 450,
    aria: { enabled: true },
    color: viruses.map((virus) => (dark ? COLORS[virus]?.dark : COLORS[virus]?.light) ?? (dark ? "#94a3b8" : "#64748b")),
    grid: { left: 66, right: 24, top: 72, bottom: 52 },
    legend: {
      top: 8,
      type: "scroll",
      textStyle: { color: dark ? "#e2e8f0" : "#0f172a" },
    },
    tooltip: {
      trigger: "axis",
      backgroundColor: dark ? "rgba(15,23,42,.96)" : "rgba(255,255,255,.98)",
      borderColor: dark ? "rgba(148,163,184,.45)" : "rgba(15,23,42,.18)",
      textStyle: { color: dark ? "#e2e8f0" : "#0f172a" },
      valueFormatter: (value) => `${numberFormatter.format(Number(value))} GC/L`,
    },
    xAxis: {
      type: "category",
      data: weeks,
      boundaryGap: false,
      axisLabel: { color: dark ? "#cbd5e1" : "#475569", hideOverlap: true, formatter: (label: string) => label.slice(-3).replace("W", language === "hu" ? "H" : "W") },
      axisLine: { lineStyle: { color: dark ? "rgba(148,163,184,.45)" : "rgba(15,23,42,.2)" } },
    },
    yAxis: {
      type: "log",
      logBase: 10,
      min: AXIS_MIN,
      name: "GC/L",
      nameTextStyle: { color: dark ? "#cbd5e1" : "#475569" },
      axisLabel: {
        color: dark ? "#cbd5e1" : "#475569",
        formatter: (value: number) => numberFormatter.format(value),
      },
      splitLine: { lineStyle: { color: dark ? "rgba(148,163,184,.16)" : "rgba(15,23,42,.1)" } },
    },
    series,
  };
}
