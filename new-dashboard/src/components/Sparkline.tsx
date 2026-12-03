interface SparklineProps {
  values: (number | null)[];
  color: string;
  /** Start the scale at zero (counts) instead of fitting the observed range. */
  zero?: boolean;
  className?: string;
}

const WIDTH = 120;
const HEIGHT = 34;
const PAD = 3;

/** A small trend line without axes, ending in a dot on the latest observation. */
export function Sparkline({ values, color, zero = false, className = "" }: SparklineProps) {
  const points = values.map((value, index) => ({ value, index })).filter((point): point is { value: number; index: number } => point.value != null);
  if (points.length < 2) return <span className={`sparkline sparkline-empty ${className}`} aria-hidden="true" />;
  const observed = points.map((point) => point.value);
  const low = zero ? 0 : Math.min(...observed);
  const high = Math.max(...observed);
  const span = high - low || 1;
  const x = (index: number) => (values.length === 1 ? WIDTH / 2 : (index / (values.length - 1)) * WIDTH);
  const y = (value: number) => PAD + (1 - (value - low) / span) * (HEIGHT - PAD * 2);
  const line = points.map((point, order) => `${order ? "L" : "M"}${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points[points.length - 1].index).toFixed(1)},${HEIGHT} L${x(points[0].index).toFixed(1)},${HEIGHT} Z`;
  const last = points[points.length - 1];
  return <span className={`sparkline ${className}`} aria-hidden="true">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
      <path d={area} fill={color} opacity={0.09} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
    <i style={{ left: `${(x(last.index) / WIDTH) * 100}%`, top: `${(y(last.value) / HEIGHT) * 100}%`, background: color }} />
  </span>;
}
