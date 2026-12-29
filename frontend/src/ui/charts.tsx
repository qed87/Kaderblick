import type { ReactNode } from 'react';

// Diagramme als SVG in der Größe ihres Koordinatensystems; die Werte stehen zusätzlich als Text daran.

const WIDTH = 420;
const HEIGHT = 230;
const MARGIN = { top: 12, right: 10, bottom: 30, left: 54 };

export type Point = { key: string; x: number; y: number; label: string };
export type Series = { name: string; tone: 'first' | 'second'; points: readonly Point[] };

type LineChartProps = {
  title: string;
  series: readonly Series[];
  yMin: number;
  yMax: number;
  yTicks: readonly number[];
  formatY: (value: number) => string;
  /** Beschriftungen der x-Achse an ihren Positionen von 0 bis 1. */
  xLabels: readonly { x: number; label: string }[];
  /** Bei Schulnoten steht die 1 oben. */
  inverted?: boolean;
};

export function LineChart({ title, series, yMin, yMax, yTicks, formatY, xLabels, inverted = false }: LineChartProps) {
  const innerWidth = WIDTH - MARGIN.left - MARGIN.right;
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const toX = (x: number) => MARGIN.left + x * innerWidth;
  const toY = (y: number) => {
    const share = (y - yMin) / (yMax - yMin);
    return MARGIN.top + (inverted ? share : 1 - share) * innerHeight;
  };
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {series.length > 1 && (
        <p className="legend">
          {series.map(({ name, tone }) => (
            <span key={name} className={tone}>
              {name}
            </span>
          ))}
        </p>
      )}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={title}>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line className="grid" x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={toY(tick)} y2={toY(tick)} />
            <text x={MARGIN.left - 8} y={toY(tick) + 5} textAnchor="end">
              {formatY(tick)}
            </text>
          </g>
        ))}
        {xLabels.map(({ x, label }, index) => (
          <text
            key={`${x}-${label}`}
            x={toX(x)}
            y={HEIGHT - 8}
            textAnchor={xLabels.length === 1 ? 'middle' : index === 0 ? 'start' : index === xLabels.length - 1 ? 'end' : 'middle'}
          >
            {label}
          </text>
        ))}
        {series.map(({ name, tone, points }) => (
          <g key={name} className={`line ${tone}`}>
            <polyline points={points.map(({ x, y }) => `${toX(x)},${toY(y)}`).join(' ')} />
            {points.map(({ key, x, y, label }) => (
              <circle key={key} cx={toX(x)} cy={toY(y)} r={5}>
                <title>{label}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
    </figure>
  );
}

/** Lage der Tage auf der x-Achse, maßstäblich zwischen dem ersten und dem letzten. */
export function dateScale(dates: readonly string[]) {
  const times = dates.map((date) => Date.parse(date));
  const first = Math.min(...times);
  const span = Math.max(...times) - first;
  return (date: string): number => (span === 0 ? 0.5 : (Date.parse(date) - first) / span);
}

export function BarChart({ title, bars }: { title: string; bars: readonly { label: string; value: number }[] }) {
  const highest = Math.max(1, ...bars.map(({ value }) => value));
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <dl className="bars">
        {bars.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <span className="bar" style={{ width: `${(value / highest) * 100}%` }} />
              <span className="bar-value">{value}</span>
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

type RadarProps = { title: string; axes: readonly string[]; max: number; areas: readonly { name: string; tone: 'first' | 'second'; values: readonly (number | null)[] }[] };

const RADAR = { width: 420, height: 330, center: { x: 210, y: 172 }, radius: 112 };

/** Netzdiagramm; ein Wert ohne Grundlage liegt in der Mitte und bekommt keinen Punkt. */
export function RadarChart({ title, axes, max, areas }: RadarProps) {
  const at = (index: number, share: number): [number, number] => {
    const angle = (index / axes.length) * 2 * Math.PI - Math.PI / 2;
    return [RADAR.center.x + Math.cos(angle) * share * RADAR.radius, RADAR.center.y + Math.sin(angle) * share * RADAR.radius];
  };
  const polygon = (shares: readonly number[]) => shares.map((share, index) => at(index, share).join(',')).join(' ');
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <p className="legend">
        {areas.map(({ name, tone }) => (
          <span key={name} className={tone}>
            {name}
          </span>
        ))}
      </p>
      <svg viewBox={`0 0 ${RADAR.width} ${RADAR.height}`} role="img" aria-label={title}>
        {Array.from({ length: max }, (_, ring) => (
          <polygon key={ring} className="grid" points={polygon(axes.map(() => (ring + 1) / max))} />
        ))}
        {axes.map((axis, index) => {
          const [x, y] = at(index, 1);
          const [labelX, labelY] = at(index, 1.14);
          const side = Math.abs(labelX - RADAR.center.x) < 10 ? 'middle' : labelX > RADAR.center.x ? 'start' : 'end';
          return (
            <g key={axis}>
              <line className="grid" x1={RADAR.center.x} y1={RADAR.center.y} x2={x} y2={y} />
              <text x={labelX} y={labelY + 5} textAnchor={side}>
                {axis}
              </text>
            </g>
          );
        })}
        {areas.map(({ name, tone, values }) => (
          <g key={name} className={`area ${tone}`}>
            <polygon points={polygon(values.map((value) => (value ?? 0) / max))} />
            {values.map((value, index) => {
              if (value === null) return null;
              const [cx, cy] = at(index, value / max);
              return <circle key={axes[index]} cx={cx} cy={cy} r={4} />;
            })}
          </g>
        ))}
      </svg>
    </figure>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="figures">{children}</dl>;
}

export function Fact({ label, value, note }: { label: string; value: ReactNode; note?: string | undefined }) {
  return (
    <div>
      <dt>
        {label}
        {note && <small>{note}</small>}
      </dt>
      <dd>{value}</dd>
    </div>
  );
}
