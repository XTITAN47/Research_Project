// Experiments: start a study, watch its progress, and compare the four arms
// on identical tasks in the same worlds.
import { useLab } from "../data";
import { ARM_COLORS, ARMS, f2, int, kilo, num, pct, when } from "../format";
import { ArmBars, LineChart } from "../components/Charts";
import StudyControls from "../components/StudyControls";
import type { ArmMetrics } from "../types";
import { NoResults, NoStudy } from "./common";

export default function ExperimentsView() {
  const { study } = useLab();
  return (
    <section>
      <div className="head">
        <div>
          <h1>Experiments</h1>
          <p className="sub">The ablation study: all four arms on identical tasks in the same worlds, with the same model. Start a study here or from a terminal; either way it appears below.</p>
        </div>
      </div>
      <StudyControls />
      {study ? <StudyResults /> : <NoStudy />}
    </section>
  );
}

function StudyResults() {
  const { study, results } = useLab();
  if (!study) return null;
  const runs = study.runs_detail;
  const total = study.seeds.length * study.arms.length;
  const finished = runs.filter((r) => r.status === "finished").length;
  const m = (a: string) => results?.metrics[a as keyof typeof results.metrics] as ArmMetrics | undefined;
  const vals = (key: keyof ArmMetrics) => ARMS.filter((a) => study.arms.includes(a)).map((a) => [a, m(a)?.[key] as number | null | undefined] as [string, number | null | undefined]);
  const D = m("D");
  const C = m("C");

  return (
    <>
      <div className="bar">
        <span>
          <b>{study.study_id}</b>
        </span>
        <span className="small">
          {study.model}
          {study.provider ? ` via ${study.provider}` : ""} · started {when(study.created_at)}
        </span>
        <span className="small">
          {study.seeds.length} world{study.seeds.length === 1 ? "" : "s"} × {study.arms.length} arms · {finished} of {total} runs finished
        </span>
        <div className="prog" aria-label="Runs finished">
          <i style={{ width: `${(finished / total) * 100}%` }} />
        </div>
      </div>

      {!results ? (
        <NoResults what="Results" />
      ) : (
        <>
          <div className="sum">
            {D && C ? (
              <>
                Across {new Set(runs.filter((r) => r.status === "finished").map((r) => r.seed)).size} finished world(s), arm D solved {pct(D.train_success)} of training tasks and arm C {pct(C.train_success)}. D spent{" "}
                {int(D.real_steps_per_world)} real steps per world against C's {int(C.real_steps_per_world)}, while imagining about {int(D.imagined_per_world)} actions it never had to try for real.
              </>
            ) : (
              <>Some arms have not finished yet, so not every comparison can be made. Bars marked n/a fill in as runs finish.</>
            )}
          </div>
          <div className="grid3">
            <ArmBars title="Training task success" values={vals("train_success")} fmt={(v) => pct(v)} />
            <ArmBars title="Held-out success (compose)" values={vals("heldout_success")} fmt={(v) => pct(v)} note="Tasks that fuse two earlier targets, a combination never practised." />
            <ArmBars title="Real steps per task" values={vals("cost_per_task")} fmt={(v) => num(v)} lower note={`A failed task counts as the full budget of ${results.step_budget}. A and B never act.`} />
            <ArmBars title="Real steps per new skill" values={vals("steps_per_new_skill")} fmt={(v) => num(v)} lower />
            <ArmBars title="Brier score" values={vals("brier")} fmt={f2} lower note="How well stated confidence matches reality. .25 is what an uninformed 0.5 scores." />
            <ArmBars title="Tokens per task" values={vals("tokens_per_task")} fmt={kilo} lower note="B is matched to what D spent in the same world." />
          </div>
          <Curves />
        </>
      )}

      <div className="card mt">
        <h3>Per-world results</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>World</th>
                {study.arms.map((a) => (
                  <th key={a} className="n">
                    {a} solved
                  </th>
                ))}
                {study.arms.includes("C") && <th className="n">C real steps</th>}
                {study.arms.includes("D") && <th className="n">D real steps</th>}
              </tr>
            </thead>
            <tbody>
              {study.seeds.map((s) => {
                const cell = (a: string) => runs.find((r) => r.seed === s && r.arm === a);
                const steps = (a: string) => cell(a)?.tasks.reduce((x, t) => x + t.real_steps, 0);
                return (
                  <tr key={s}>
                    <td>{s}</td>
                    {study.arms.map((a) => {
                      const r = cell(a);
                      return (
                        <td key={a} className="n">
                          {r ? (
                            <>
                              {r.tasks.filter((t) => t.solved).length} / {r.tasks.length}
                              {r.status !== "finished" && <span className={`pill ${r.status === "running" ? "live" : "bad"}`} style={{ marginLeft: 6 }}>{r.status}</span>}
                            </>
                          ) : (
                            <span className="small">not started</span>
                          )}
                        </td>
                      );
                    })}
                    {study.arms.includes("C") && <td className="n">{steps("C") ?? "–"}</td>}
                    {study.arms.includes("D") && <td className="n">{steps("D") ?? "–"}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {runs.some((r) => r.error) && (
          <ul className="small">
            {runs
              .filter((r) => r.error)
              .map((r) => (
                <li key={r.run_id}>
                  {r.run_id}: {r.error}
                </li>
              ))}
          </ul>
        )}
      </div>
    </>
  );
}

function Curves() {
  const { results } = useLab();
  if (!results) return null;
  const entries = Object.entries(results.learning_curves);
  if (!entries.length) return null;
  const yMax = Math.max(1, ...entries.flatMap(([, pts]) => pts.map((p) => p.solved)));
  return (
    <div className="card mt">
      <h3>Tasks solved against real steps spent, one line per world</h3>
      <LineChart
        height={280}
        label="Cumulative tasks solved against cumulative real steps for arms C and D"
        series={entries.map(([run, pts]) => ({
          points: pts.map((p) => ({ x: p.steps, y: p.solved })),
          color: ARM_COLORS[run.split("-").pop() ?? "D"],
          label: run,
        }))}
        yMax={yMax}
        yTicks={[0, Math.round(yMax / 2), yMax]}
        xLabel="real steps"
      />
      <div className="legend">
        <span>
          <i className="sw" style={{ background: ARM_COLORS.D }} />
          Arm D
        </span>
        <span>
          <i className="sw" style={{ background: ARM_COLORS.C }} />
          Arm C
        </span>
        <span>A line that climbs faster solves more tasks for the same number of real trials.</span>
      </div>
    </div>
  );
}
