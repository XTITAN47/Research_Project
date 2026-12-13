// Small SVG charts in the style of the design: thin grid lines, muted labels,
// ultramarine for arm D. Each chart fills its container and redraws on resize.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ARM_COLORS, f2 } from "../format";

function useSize<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** A chart area that fills its card; `draw` gets the pixel size. */
export function Fig({ height = 220, label, draw }: { height?: number; label: string; draw: (w: number, h: number) => ReactNode }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  return (
    <div className="fig" ref={ref} style={{ minHeight: height }}>
      <svg role="img" aria-label={label} viewBox={`0 0 ${w || 1} ${h || 1}`}>
        {w > 0 && draw(w, h)}
      </svg>
    </div>
  );
}

const M = { l: 40, r: 14, t: 12, b: 26 };

export interface Series {
  points: { x: number; y: number }[];
  color: string;
  label?: string;
  width?: number;
  opacity?: number;
  dash?: string;
}

/** Lines on shared axes. y runs from 0 to yMax; x from 0 to the largest x. */
export function LineChart({ series, yMax, yTicks, xLabel, yFmt = (v) => String(v), label, height, hLines = [] }: {
  series: Series[];
  yMax: number;
  yTicks: number[];
  xLabel: string;
  yFmt?: (v: number) => string;
  label: string;
  height?: number;
  hLines?: { y: number; color: string; text: string }[];
}) {
  const xMax = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.x)));
  return (
    <Fig
      height={height}
      label={label}
      draw={(W, H) => {
        const X = (v: number) => M.l + (v / xMax) * (W - M.l - M.r);
        const Y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / (yMax || 1));
        return (
          <>
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={M.l} x2={W - M.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
                <text x={M.l - 6} y={Y(v) + 4} textAnchor="end">
                  {yFmt(v)}
                </text>
              </g>
            ))}
            <text x={M.l} y={H - 6}>
              0
            </text>
            <text x={W - M.r} y={H - 6} textAnchor="end">
              {xLabel}
            </text>
            {hLines.map((l) => (
              <g key={l.text}>
                <line x1={M.l} x2={W - M.r} y1={Y(l.y)} y2={Y(l.y)} stroke={l.color} strokeWidth={2} strokeDasharray="6 4" />
                <text x={W - M.r} y={Y(l.y) - 6} textAnchor="end" style={{ fill: l.color }}>
                  {l.text}
                </text>
              </g>
            ))}
            {series.map((s, i) =>
              s.points.length > 1 ? (
                <path
                  key={i}
                  d={s.points.map((p, k) => `${k ? "L" : "M"}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join("")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.width ?? 2}
                  strokeOpacity={s.opacity ?? 0.9}
                  strokeDasharray={s.dash}
                >
                  {s.label && <title>{s.label}</title>}
                </path>
              ) : null,
            )}
          </>
        );
      }}
    />
  );
}

/** Reliability diagram: stated confidence against how often it came true. */
export function Calibration({ forecasts, label }: { forecasts: { p: number; y: number }[]; label: string }) {
  const bins = [0, 0.2, 0.4, 0.6, 0.8]
    .map((lo) => {
      const g = forecasts.filter((f) => f.p >= lo && (lo === 0.8 ? f.p <= 1 : f.p < lo + 0.2));
      return g.length ? { x: g.reduce((a, f) => a + f.p, 0) / g.length, y: g.reduce((a, f) => a + f.y, 0) / g.length, n: g.length } : null;
    })
    .filter((b): b is { x: number; y: number; n: number } => b !== null);
  return (
    <Fig
      label={label}
      draw={(W, H) => {
        const X = (v: number) => M.l + v * (W - M.l - M.r);
        const Y = (v: number) => M.t + (H - M.t - M.b) * (1 - v);
        return (
          <>
            {[0, 0.5, 1].map((v) => (
              <g key={v}>
                <line x1={M.l} x2={W - M.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
                <text x={M.l - 6} y={Y(v) + 4} textAnchor="end">
                  {v}
                </text>
              </g>
            ))}
            <text x={W - M.r} y={H - 6} textAnchor="end">
              stated confidence →
            </text>
            <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} stroke="var(--mute)" strokeDasharray="4 4" />
            {bins.map((b) => (
              <circle key={b.x} cx={X(b.x)} cy={Y(b.y)} r={Math.min(12, 3 + Math.sqrt(b.n))} fill="var(--u)" fillOpacity={0.75}>
                <title>
                  Said {f2(b.x)} on average, came true {f2(b.y)} of the time ({b.n} forecasts)
                </title>
              </circle>
            ))}
          </>
        );
      }}
    />
  );
}

/** One horizontal bar per arm, as on the design's Experiments page. */
export function ArmBars({ title, values, fmt, lower, note }: {
  title: string;
  values: [string, number | null | undefined][];
  fmt: (v: number) => string;
  lower?: boolean;
  note?: ReactNode;
}) {
  const max = Math.max(...values.map(([, v]) => (v == null || Number.isNaN(v) ? 0 : v))) || 1;
  return (
    <div className="card">
      <h3>
        {title} <span className="small">({lower ? "lower" : "higher"} is better)</span>
      </h3>
      {values.map(([arm, v]) => {
        const missing = v == null || Number.isNaN(v);
        return (
          <div className="abar" key={arm}>
            <span>Arm {arm}</span>
            <div className="t">{!missing && <i style={{ width: `${(v! / max) * 100}%`, background: ARM_COLORS[arm] }} />}</div>
            <span>{missing ? "n/a" : fmt(v!)}</span>
          </div>
        );
      })}
      {note && <div className="small">{note}</div>}
    </div>
  );
}

/** Rolling share of right forecasts, for "is the self-model learning?". */
export function rolling(fs: { p: number; y: number }[], window = 20) {
  return fs.map((_, i) => {
    const sl = fs.slice(Math.max(0, i - window + 1), i + 1);
    return { x: i + 1, y: sl.filter((f) => (f.p >= 0.5) === (f.y === 1)).length / sl.length };
  });
}
