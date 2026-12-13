// What the agent believes about fusing each pair of types (and heating each
// type), shown as the design's heatmap. Darker blue means it believes the
// recipe works. With the hidden rules revealed, each cell also shows the truth.
import type { SelfModelSnapshot, WorldInfo } from "../types";
import { f2, familyShort } from "../format";
import { TypeIcon } from "./TypeIcon";

const cell = (p: number, n: number) => ({
  background: n ? `color-mix(in srgb, var(--u) ${Math.round(p * 85)}%, var(--panel))` : "var(--panel)",
  color: n && p > 0.55 ? "#fff" : "var(--ink)",
});

export default function BeliefHeatmap({ snapshot, rules }: { snapshot: SelfModelSnapshot; rules?: WorldInfo["rules"] }) {
  const k = snapshot.types.length;
  const fuse = new Map(snapshot.fuse.map((f) => [`${f.a},${f.b}`, f]));
  const heat = new Map(snapshot.heat.map((h) => [h.a, h]));
  const tFuse = new Map((rules?.fuse ?? []).map((f) => [`${Math.min(f.a, f.b)},${Math.max(f.a, f.b)}`, f.works]));
  const tHeat = new Map((rules?.heat ?? []).map((h) => [h.a, h.works]));
  const mark = (works: boolean | undefined) =>
    rules && works != null ? (
      <span className="t" style={{ color: works ? "var(--ok)" : "var(--bad)" }}>
        {works ? "✓" : "✗"}
      </span>
    ) : null;

  const cells = [<div key="corner" />];
  for (let j = 0; j < k; j++) cells.push(<div key={`h${j}`} title={snapshot.types[j]}><TypeIcon type={j} /></div>);
  for (let i = 0; i < k; i++) {
    cells.push(<div key={`r${i}`} title={snapshot.types[i]}><TypeIcon type={i} /></div>);
    for (let j = 0; j < k; j++) {
      const key = `${Math.min(i, j)},${Math.max(i, j)}`;
      const b = fuse.get(key);
      const p = b?.p_works ?? 0.5;
      const n = b?.n ?? 0;
      cells.push(
        <div key={`${i}-${j}`} style={cell(p, n)} title={`fuse ${snapshot.types[i]} + ${snapshot.types[j]}: believed ${f2(p)} from ${n} observation${n === 1 ? "" : "s"}`}>
          {n ? f2(p) : "?"}
          {mark(tFuse.get(key))}
        </div>,
      );
    }
  }
  cells.push(<div key="heat" className="small">heat</div>);
  for (let i = 0; i < k; i++) {
    const h = heat.get(i);
    const p = h?.p_works ?? 0.5;
    const n = h?.n ?? 0;
    cells.push(
      <div key={`heat${i}`} style={cell(p, n)} title={`heat ${snapshot.types[i]}: believed ${f2(p)} from ${n} observation${n === 1 ? "" : "s"}`}>
        {n ? f2(p) : "?"}
        {mark(tHeat.get(i))}
      </div>,
    );
  }

  return (
    <>
      <div className="hm" style={{ gridTemplateColumns: `34px repeat(${k}, minmax(0, 1fr))` }}>
        {cells}
      </div>
      <div className="small" style={{ marginTop: 6 }}>
        Rows and columns are item types. Each cell is the believed chance that the recipe works; "?" means never tried.
        {rules && " ✓/✗ is the hidden rule for the type pair. About 12% of single recipes break it on purpose."}
      </div>
    </>
  );
}

/** Mean of each Beta posterior over task outcomes, one bar per task family. */
export function CompetenceBars({ snapshot }: { snapshot: SelfModelSnapshot }) {
  return (
    <>
      {Object.entries(snapshot.competence).map(([fam, c]) => (
        <div className="hbar" key={fam} title={`${c.n} finished task${c.n === 1 ? "" : "s"} in this family`}>
          <span>{familyShort(fam)}</span>
          <div className="t">
            <i style={{ width: `${c.mean * 100}%` }} />
          </div>
          <span>{f2(c.mean)}</span>
        </div>
      ))}
    </>
  );
}

/** The hidden type rules on their own, for arms that keep no beliefs. */
export function TruthGrid({ rules }: { rules: WorldInfo["rules"] }) {
  const k = rules.types.length;
  const t = new Map(rules.fuse.map((f) => [`${Math.min(f.a, f.b)},${Math.max(f.a, f.b)}`, f.works]));
  const cells = [<div key="c" />];
  for (let j = 0; j < k; j++) cells.push(<div key={`h${j}`}><TypeIcon type={j} /></div>);
  for (let i = 0; i < k; i++) {
    cells.push(<div key={`r${i}`}><TypeIcon type={i} /></div>);
    for (let j = 0; j < k; j++) {
      const w = t.get(`${Math.min(i, j)},${Math.max(i, j)}`);
      cells.push(
        <div key={`${i}-${j}`} style={{ background: w ? "var(--okf)" : "var(--badf)" }}>
          {w ? "✓" : "✗"}
        </div>,
      );
    }
  }
  return (
    <div className="hm" style={{ gridTemplateColumns: `34px repeat(${k}, minmax(0, 1fr))` }}>
      {cells}
    </div>
  );
}
