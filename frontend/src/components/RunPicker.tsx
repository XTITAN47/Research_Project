// Arm buttons and a world picker for the selected study, as in the design's
// controls bar. The choice is shared by Live run, Skill library and Self-model.
import { useLab } from "../data";
import { ARM_NAMES, ARMS } from "../format";
import type { Arm } from "../types";

export default function RunPicker({ arms = ARMS as readonly string[] }: { arms?: readonly string[] }) {
  const { study, seed, arm, setRun } = useLab();
  if (!study) return null;
  const runs = study.runs_detail;
  const seeds = [...new Set(study.seeds)];
  const has = (s: number, a: string) => runs.some((r) => r.seed === s && r.arm === a);
  const status = (s: number, a: string) => runs.find((r) => r.seed === s && r.arm === a)?.status;
  return (
    <>
      <div className="seg" role="group" aria-label="Arm">
        {arms.map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={arm === a}
            disabled={seed == null || !has(seed, a)}
            title={seed != null && !has(seed, a) ? `Arm ${a} has not started in world ${seed}` : undefined}
            onClick={() => seed != null && setRun(seed, a as Arm)}
          >
            {ARM_NAMES[a]}
            {seed != null && status(seed, a) === "running" ? " ●" : ""}
          </button>
        ))}
      </div>
      <label className="f">
        World seed
        <select
          value={seed ?? ""}
          onChange={(e) => {
            const s = Number(e.target.value);
            const a = arm && has(s, arm) ? arm : (runs.find((r) => r.seed === s)?.arm as Arm | undefined);
            if (a) setRun(s, a);
          }}
        >
          {seeds.map((s) => (
            <option key={s} value={s} disabled={!runs.some((r) => r.seed === s)}>
              {s}
              {runs.some((r) => r.seed === s) ? "" : " (not started)"}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
