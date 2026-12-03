import type { EChartsOption, SeriesOption } from "echarts";
import type { WastewaterPoint } from "../domain/model";
import { virusLabel } from "../app/dashboard-data";
import type { Language } from "../app/copy";
import { pathogenSeriesColor } from "../theme/pathogenColors";
import { trendColors } from "./briefingTrend";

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

/** Same colours as the rest of the dashboard; influenza B is told apart from A by a dashed line. */
export function wastewaterSeriesStyle(virus: string, dark: boolean): { color: string; dashed: boolean } {
  return { color: pathogenSeriesColor(virus, dark), dashed: virus === "Influenza B" };
}

export function buildWastewaterTrendOption({ points, language, dark, belowLimitLabel }: WastewaterTrendArgs): EChartsOption {
  const weeks = Array.from(new Set(points.map((point) => `${point.year}-W${String(point.week).padStart(2, "0")}`))).sort();
  const viruses = Array.from(new Set(points.map((point) => point.virus))).sort();
  const numberFormatter = new Intl.NumberFormat(language === "hu" ? "hu-HU" : "en-US", { maximumFractionDigits: 0 });
  const colors = trendColors(dark);
  const series: SeriesOption[] = viruses.map((virus, index) => {
    const values = new Map(
      points.filter((point) => point.virus === virus).map((point) => [`${point.year}-W${String(point.week).padStart(2, "0")}`, point.concentration])
    );
    const { color, dashed } = wastewaterSeriesStyle(virus, dark);
    return {
      name: virusLabel(virus, language),
      type: "line",
      data: weeks.map((week) => values.get(week) ?? null),
      smooth: 0.2,
      connectNulls: false,
      symbol: "circle",
      symbolSize: 5,
      showSymbol: false,
      lineStyle: { width: 2.4, color, type: dashed ? [5, 4] : "solid" },
      itemStyle: { color },
      emphasis: { focus: "series" },
      ...(index === 0 ? {
        markArea: {
          silent: true,
          itemStyle: { color: `${colors.muted}14` },
          label: { show: true, position: "insideBottomLeft", distance: 4, color: colors.muted, fontSize: 10.5, fontWeight: 500, formatter: belowLimitLabel },
          data: [[{ yAxis: AXIS_MIN }, { yAxis: DETECTION_LIMIT_BAND }]],
        },
      } : {}),
    };
  });

  return {
    animationDuration: 320,
    aria: { enabled: true },
    textStyle: { fontFamily: 'Inter, "Avenir Next", system-ui, sans-serif', color: colors.muted },
    grid: { left: 58, right: 18, top: 30, bottom: 30 },
    tooltip: {
      trigger: "axis", confine: true, backgroundColor: colors.panel, borderColor: colors.axis, padding: [8, 11],
      textStyle: { color: colors.text, fontSize: 12 }, axisPointer: { type: "line", lineStyle: { color: colors.axis } },
      valueFormatter: (value) => `${numberFormatter.format(Number(value))} GC/L`,
    },
    xAxis: {
      type: "category",
      data: weeks,
      boundaryGap: false,
      axisTick: { show: false },
      axisLabel: { color: colors.muted, fontSize: 10.5, margin: 10, hideOverlap: true, formatter: (label: string) => label.slice(-3).replace("W", language === "hu" ? "H" : "W") },
      axisLine: { lineStyle: { color: colors.axis } },
    },
    yAxis: {
      type: "log",
      logBase: 10,
      min: AXIS_MIN,
      name: "GC/L",
      nameGap: 12,
      nameTextStyle: { color: colors.muted, fontSize: 10.5, align: "right" },
      axisLabel: { color: colors.muted, fontSize: 10.5, formatter: (value: number) => numberFormatter.format(value) },
      splitLine: { lineStyle: { color: colors.grid } },
    },
    series,
  };
}
