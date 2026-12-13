import { useId } from "react";
import type { MetricPoint } from "../../shared/types";
import { formatNumber } from "../lib/format";

interface SparklineProps {
  points: MetricPoint[];
  metricName: string;
}

const WIDTH = 600;
const HEIGHT = 160;
const PADDING = 10;

export function Sparkline({ points, metricName }: SparklineProps) {
  const gradientId = useId();

  if (points.length === 0) {
    return <div className="sparkline-empty">No points yet for this metric.</div>;
  }

  let min = points[0].metric_value;
  let max = points[0].metric_value;
  for (const point of points) {
    if (point.metric_value < min) min = point.metric_value;
    if (point.metric_value > max) max = point.metric_value;
  }
  const span = max - min || 1;
  const stepX = points.length > 1 ? (WIDTH - PADDING * 2) / (points.length - 1) : 0;

  const coordinates = points.map((point, index) => {
    const x = PADDING + index * stepX;
    const y = HEIGHT - PADDING - ((point.metric_value - min) / span) * (HEIGHT - PADDING * 2);
    return [x, y] as const;
  });

  const line = coordinates
    .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(" ");
  const lastX = coordinates[coordinates.length - 1][0];
  const area = `${line} L${lastX.toFixed(2)},${HEIGHT - PADDING} L${PADDING},${HEIGHT - PADDING} Z`;
  const latest = points[points.length - 1];

  return (
    <div className="sparkline">
      <div className="sparkline-head">
        <span className="mono small muted">{metricName}</span>
        <span className="sparkline-stats">
          <span className="muted small">min {formatNumber(min)}</span>
          <span className="muted small">max {formatNumber(max)}</span>
          <span className="sparkline-latest">{formatNumber(latest.metric_value)}</span>
        </span>
      </div>
      <svg
        className="sparkline-svg"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${metricName} sparkline: latest ${formatNumber(latest.metric_value)}`}
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(79, 70, 229, 0.28)" />
            <stop offset="100%" stopColor="rgba(79, 70, 229, 0.02)" />
          </linearGradient>
        </defs>
        <line
          x1={PADDING}
          y1={HEIGHT - PADDING}
          x2={WIDTH - PADDING}
          y2={HEIGHT - PADDING}
          className="sparkline-axis"
        />
        <path d={area} fill={`url(#${gradientId})`} />
        <path d={line} className="sparkline-line" />
        <circle
          cx={lastX}
          cy={coordinates[coordinates.length - 1][1]}
          r={3.5}
          className="sparkline-dot"
        />
      </svg>
      <p className="sparkline-foot muted small">
        Steps {points[0].step.toLocaleString()}–{latest.step.toLocaleString()} · showing{" "}
        {points.length.toLocaleString()} point{points.length === 1 ? "" : "s"}
      </p>
    </div>
  );
}
