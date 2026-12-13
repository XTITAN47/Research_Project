// Skill library: every recipe the selected run verified, laid out by depth.
// A recipe that uses two discovered items is a composed skill.
import { useMemo } from "react";
import { useLab, useRunData } from "../data";
import { actText, runInfo } from "../derive";
import { num } from "../format";
import { IconKey, ItemChip } from "../components/TypeIcon";
import RunPicker from "../components/RunPicker";
import SkillDag from "../components/SkillDag";
import { NoRun, NoStudy } from "./common";

export default function SkillsView() {
  const { study, studyId, runId, arm } = useLab();
  if (!study) return <NoStudy />;
  return (
    <section>
      <div className="head">
        <div>
          <h1>Skill library</h1>
          <p className="sub">Every verified recipe the selected run discovered, laid out by depth. A recipe whose two ingredients were both discovered earlier is a composed skill.</p>
        </div>
      </div>
      <div className="bar">
        <RunPicker arms={["C", "D"]} />
      </div>
      {!runId ? <NoRun /> : arm === "A" || arm === "B" ? (
        <div className="empty">Arms A and B never act in the world, so they build no skill library. Choose arm C or D above.</div>
      ) : (
        <Library key={`${studyId}/${runId}`} />
      )}
    </section>
  );
}

function Library() {
  const { studyId, runId, study } = useLab();
  const data = useRunData(studyId, runId);
  const info = useMemo(() => runInfo(data.events, data.world), [data.events, data.world]);
  const row = study?.runs_detail.find((r) => r.run_id === runId);
  const realSteps = row?.tasks.reduce((s, t) => s + t.real_steps, 0) ?? 0;
  const solvedTargets = useMemo(() => {
    const ids = new Set<string>();
    const solved = new Set((row?.tasks ?? []).filter((t) => t.solved).map((t) => t.task_index));
    info.world?.tasks.forEach((t) => solved.has(t.index) && ids.add(t.target_id));
    return ids;
  }, [row, info.world]);

  if (data.loading) return <p className="small">Loading run {runId}…</p>;
  const skills = data.skills;
  const composed = skills.filter((s) => s.composed).length;
  const used = new Map<string, number>();
  skills.forEach((s) => s.inputs.forEach((i) => used.set(i, (used.get(i) ?? 0) + 1)));

  return (
    <>
      <div className="kpis">
        <div className="kpi">
          <b>{skills.length}</b>
          <span>Skills discovered</span>
        </div>
        <div className="kpi">
          <b>{composed}</b>
          <span>Composed from two discovered items</span>
        </div>
        <div className="kpi">
          <b>{realSteps}</b>
          <span>Real steps spent (finished tasks)</span>
        </div>
        <div className="kpi">
          <b>{skills.length ? num(realSteps / skills.length) : "–"}</b>
          <span>Real steps per new skill</span>
        </div>
      </div>
      <div className="card">
        <h3>Composition graph</h3>
        {info.world && <IconKey types={info.world.rules.types} />}
        <SkillDag skills={skills} base={info.world?.base_items ?? []} solvedTargets={solvedTargets} />
        <div className="legend">
          <span>
            <i className="sw" style={{ background: "var(--uf)", outline: "2px solid var(--u)" }} />
            Task target that was solved
          </span>
          <span>
            <i className="sw" style={{ background: "var(--panel)", border: "1px solid var(--line)" }} />
            Other discovered item
          </span>
          <span>
            <i className="sw" style={{ background: "var(--u)", opacity: 0.55, height: 3 }} />
            Ingredient of a composed skill
          </span>
        </div>
      </div>
      <div className="card mt">
        <h3>Recipes (newest first)</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Recipe</th>
                <th className="n">Depth</th>
                <th className="n">Found in task</th>
                <th className="n">Used as ingredient</th>
                <th className="n">Reused for a task</th>
                <th>Kind</th>
              </tr>
            </thead>
            <tbody>
              {[...skills]
                .sort((a, b) => b.learned_in_task - a.learned_in_task || b.learned_at_step - a.learned_at_step)
                .slice(0, 30)
                .map((s) => (
                  <tr key={s.item_id}>
                    <td>
                      <ItemChip name={s.name} type={s.type} depth={s.depth} extra={solvedTargets.has(s.item_id) ? "tgt" : ""} />
                    </td>
                    <td>
                      <code>{actText(s.op, s.inputs, info.names)}</code>
                    </td>
                    <td className="n">{s.depth}</td>
                    <td className="n">
                      {s.learned_in_task + 1}, step {s.learned_at_step}
                    </td>
                    <td className="n">{used.get(s.item_id) ?? 0}</td>
                    <td className="n">{s.uses}</td>
                    <td>{s.composed ? <b>composed</b> : "primitive"}</td>
                  </tr>
                ))}
              {!skills.length && (
                <tr>
                  <td colSpan={7} className="small">
                    Nothing discovered yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {skills.length > 30 && <p className="small">Showing the 30 newest of {skills.length}. The graph above has all of them.</p>}
      </div>
    </>
  );
}
