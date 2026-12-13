// The skill library laid out by depth: base items on the left, each learned
// recipe in its depth column, with lines from its ingredients. Long columns
// wrap into several sub-columns so a large library stays readable.
import { useMemo } from "react";
import type { Item, Skill } from "../types";
import { TypeIcon } from "./TypeIcon";

const ROWS = 18;
const RH = 30;
const NW = 140;
const GAP = 28;

export default function SkillDag({ skills, base, solvedTargets }: { skills: Skill[]; base: Item[]; solvedTargets: Set<string> }) {
  const layout = useMemo(() => {
    const used = new Set(skills.flatMap((s) => s.inputs));
    const cols: { id: string; name: string; type: string; depth: number; composed?: boolean }[][] = [[], [], [], []];
    for (const b of base) if (used.has(b.id)) cols[0].push({ id: b.id, name: b.name, type: b.type_label, depth: 0 });
    for (const s of [...skills].sort((a, b) => a.learned_in_task - b.learned_in_task || a.learned_at_step - b.learned_at_step)) {
      (cols[Math.min(3, s.depth)] ??= []).push({ id: s.item_id, name: s.name, type: s.type, depth: s.depth, composed: s.composed });
    }
    const pos = new Map<string, [number, number]>();
    const heads: { x: number; label: string }[] = [];
    let x = 10;
    cols.forEach((c, d) => {
      if (!c.length) return;
      heads.push({ x, label: `Depth ${d} (${c.length})` });
      const sub = Math.ceil(c.length / ROWS);
      c.forEach((n, i) => pos.set(n.id, [x + Math.floor(i / ROWS) * (NW + 14), 30 + (i % ROWS) * RH]));
      x += sub * (NW + 14) + GAP;
    });
    const rows = Math.min(ROWS, Math.max(1, ...cols.map((c) => c.length)));
    return { cols, pos, heads, width: x, height: 30 + rows * RH + 8 };
  }, [skills, base]);

  if (!skills.length) return <p className="small">Nothing discovered yet.</p>;

  return (
    <div className="scroll">
      <svg className="chart" width={layout.width} height={layout.height} role="img" aria-label="Discovered items by depth, with lines from ingredients to products">
        {layout.heads.map((h) => (
          <text key={h.label} x={h.x} y={16} style={{ fontWeight: 600, fill: "var(--ink)" }}>
            {h.label}
          </text>
        ))}
        {skills.map((s) => {
          const p = layout.pos.get(s.item_id);
          if (!p) return null;
          return s.inputs.map((src) => {
            const q = layout.pos.get(src);
            return q ? (
              <line key={`${s.item_id}-${src}`} x1={q[0] + NW} y1={q[1] + 11} x2={p[0]} y2={p[1] + 11} stroke={s.composed ? "var(--u)" : "var(--line)"} strokeOpacity={s.composed ? 0.55 : 1} strokeWidth={1.2} />
            ) : null;
          });
        })}
        {layout.cols.flat().map((n) => {
          const p = layout.pos.get(n.id)!;
          const tgt = solvedTargets.has(n.id);
          return (
            <g key={n.id} transform={`translate(${p[0]},${p[1]})`}>
              <title>
                {n.name} · {n.type} · depth {n.depth}
                {n.composed ? " · composed from two discovered items" : ""}
                {tgt ? " · a task target that was solved" : ""}
              </title>
              <rect width={NW} height={22} rx={5} fill={tgt ? "var(--uf)" : "var(--panel)"} stroke={tgt ? "var(--u)" : "var(--line)"} strokeWidth={tgt ? 2 : 1} />
              <g transform="translate(6,5)">
                <TypeIcon type={n.type} />
              </g>
              <text x={24} y={15} style={{ fill: "var(--ink)", stroke: "none", font: "12px 'JetBrains Mono', monospace" }}>
                {n.name.length > 14 ? n.name.slice(0, 13) + "…" : n.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
