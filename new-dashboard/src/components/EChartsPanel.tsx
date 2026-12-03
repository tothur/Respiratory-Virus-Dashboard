import { useEffect, useRef, type ReactNode } from "react";
import type { EChartsOption } from "echarts";
import { init, use, type EChartsType } from "echarts/core";
import { LineChart, BarChart, ScatterChart } from "echarts/charts";
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, AriaComponent, MarkLineComponent, MarkAreaComponent, MarkPointComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { LabelLayout } from "echarts/features";

use([LineChart, BarChart, ScatterChart, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, AriaComponent, MarkLineComponent, MarkAreaComponent, MarkPointComponent, LabelLayout, CanvasRenderer]);

interface EChartsPanelProps {
  title: string;
  subtitle?: string;
  option: EChartsOption | null;
  empty?: string;
  className?: string;
  controls?: ReactNode;
  footer?: ReactNode;
}

function ChartCanvas({ option }: { option: EChartsOption }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<EChartsType | null>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    if (!chartRef.current) {
      chartRef.current = init(node, undefined, { renderer: "canvas" });
    }

    chartRef.current.setOption(option, { notMerge: true, lazyUpdate: true });
    chartRef.current.resize();

    const resize = () => chartRef.current?.resize();
    let observer: ResizeObserver | null = null;

    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => resize());
      observer.observe(node);
    } else {
      window.addEventListener("resize", resize);
    }

    return () => {
      if (observer) {
        observer.disconnect();
        return;
      }
      window.removeEventListener("resize", resize);
    };
  }, [option]);

  useEffect(() => {
    return () => {
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  return <div className="panel-chart" ref={containerRef} />;
}

export function EChartsPanel({ title, subtitle, option, empty, className = "", controls, footer }: EChartsPanelProps) {
  return (
    <article className={`panel chart-panel ${className}`}>
      <header className="panel-header">
        <div>
          <h3>{title}</h3>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {controls}
      </header>
      {option ? <ChartCanvas option={option} /> : <p className="empty-chart">{empty}</p>}
      {option && footer ? <div className="panel-footer">{footer}</div> : null}
    </article>
  );
}
