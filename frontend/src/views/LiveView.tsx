// Live run: one arm in one world, step by step. A finished run can be
// replayed with Step and Play. A run that is still going follows the newest
// step on its own, until you step back to look at something earlier.
import { useEffect, useMemo, useState } from "react";
import { useLab, useRunData } from "../data";
import { accuracy, actText, lastStepOfTask, replay, runInfo } from "../derive";
import { ARM_NAMES, f2, FAMILY_NAMES, kilo, pct } from "../format";
import { IconKey, ItemChip, TypeIcon } from "../components/TypeIcon";
import BeliefHeatmap, { CompetenceBars, TruthGrid } from "../components/BeliefHeatmap";
import DecisionTrace from "../components/DecisionTrace";
import RunPicker from "../components/RunPicker";
import StudyControls from "../components/StudyControls";
import { NoRun, NoStudy } from "./common";

const HELP: Record<string, string> = {
  D: "Arm D imagines up to 4 candidates per round, keeps only promising or informative ones, and spends a real step only on the one the gate lets through. Press Step to follow one decision, or Play.",
  C: "Arm C acts in the world and keeps a skill library, but has no self-model. Every guess costs a real step. Compare its real-step count with arm D in the same world.",
  B: "Arm B cannot act. It writes a plan, then keeps revising it until it has spent as many tokens as arm D did, and the plan is run once at the end.",
  A: "Arm A cannot act. It writes one plan without trying anything, the plan is run once, and it has to say how sure it is.",
};

export default function LiveView() {
  const { study, studyId, runId } = useLab();
  return (
    <section>
      <div className="head">
        <div>
          <h1>Live run</h1>
          <p className="sub">Watch the agent work through the curriculum in a world whose rules it cannot know in advance. Every number here comes from the run's event log.</p>
        </div>
      </div>
      <StudyControls />
      {!study ? <NoStudy /> : runId ? <Run key={`${studyId}/${runId}`} /> : (
        <>
          <div className="bar">
            <RunPicker />
          </div>
          <NoRun />
        </>
      )}
    </section>
  );
}

function Run() {
  const { studyId, runId, arm } = useLab();
  const data = useRunData(studyId, runId);
  const info = useMemo(() => runInfo(data.events, data.world), [data.events, data.world]);
  const [pos, setPos] = useState<number | null>(null); // null: follow the newest step
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);
  const [reveal, setReveal] = useState(false);
  const n = info.steps.length;
  const at = pos == null ? n : Math.min(pos, n);
  const following = pos == null;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setPos((p) => {
        const cur = p == null ? n : p;
        if (cur >= n) {
          setPlaying(false);
          return data.live ? null : cur;
        }
        return cur + 1;
      });
    }, Math.max(80, 1000 - speed * 95));
    return () => clearInterval(t);
  }, [playing, speed, n, data.live]);

  const state = useMemo(() => replay(data.events, info, at, following), [data.events, info, at, following]);

  if (data.error) return <div className="err">{data.error}</div>;
  if (data.loading) return <p className="small">Loading run {runId}…</p>;

  const world = info.world;
  const task = world?.tasks.find((t) => t.index === state.task);
  const started = data.events.find((e) => e.kind === "task_started" && e.task.index === state.task);
  const snaps = data.snapshots;
  const done = state.results.has(state.task);
  const snapshot = [...snaps].reverse().find((s) => s.task_index < state.task || (done && s.task_index === state.task)) ?? null;
  const solved = [...state.results.values()].filter((r) => r.solved).length;
  const recent = state.forecasts.slice(-30);
  const allDone = info.finished || info.failed;

  const jump = (p: number) => {
    setPlaying(false);
    setPos(Math.max(0, Math.min(n, p)));
  };

  return (
    <>
      <div className="bar">
        <RunPicker />
        <button className="b" type="button" onClick={() => jump(at - 1)} disabled={at <= 0}>
          ◂ Back
        </button>
        <button className="b" type="button" onClick={() => jump(at + 1)} disabled={at >= n}>
          Step ▸
        </button>
        <button
          className="b pri"
          type="button"
          onClick={() => {
            if (playing) return setPlaying(false);
            if (at >= n) setPos(0);
            setPlaying(true);
          }}
          disabled={!n}
        >
          {playing ? "Pause" : at >= n ? "Replay" : "Play"}
        </button>
        <label className="f">
          Speed <input type="range" min={1} max={10} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
        </label>
        <label className="f">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} /> Show hidden rules
        </label>
      </div>
      <div className="bar" style={{ marginTop: -4 }}>
        <input
          className="wide"
          type="range"
          min={0}
          max={n}
          value={at}
          aria-label="Position in the run"
          onChange={(e) => jump(Number(e.target.value))}
        />
        <span className="small" style={{ minWidth: 130 }}>
          {info.arm === "A" || info.arm === "B" ? "Plan" : "Real step"} {at} of {n}
        </span>
        {data.live ? (
          following ? (
            <span className="pill live">live, following</span>
          ) : (
            <button className="b" type="button" onClick={() => { setPlaying(false); setPos(null); }}>
              Follow live
            </button>
          )
        ) : info.failed ? (
          <span className="pill bad" title={info.failed}>run stopped with an error</span>
        ) : info.finished ? (
          <span className="pill ok">finished</span>
        ) : (
          <span className="pill">not running</span>
        )}
      </div>
      {info.failed && <div className="err">This run stopped: {info.failed}</div>}
      <p className="help">{HELP[arm ?? "D"]}</p>
      {world && <IconKey types={world.rules.types} />}

      <div className="kpis">
        <div className="kpi">
          <b>{allDone && following ? "Done" : `${state.task + 1} / ${world?.tasks.length ?? "?"}`}</b>
          <span>Task</span>
        </div>
        {(info.arm === "C" || info.arm === "D") && (
          <div className="kpi">
            <b>
              {state.stepsInTask} / {info.budget}
            </b>
            <span>Real steps, this task</span>
          </div>
        )}
        <div className="kpi">
          <b>{state.totalSteps}</b>
          <span>Real steps, total</span>
        </div>
        {info.arm === "D" && (
          <div className="kpi">
            <b>{state.imagined}</b>
            <span>Imagined steps</span>
          </div>
        )}
        <div className="kpi">
          <b>
            {solved} / {state.results.size}
          </b>
          <span>Tasks solved</span>
        </div>
        {(info.arm === "C" || info.arm === "D") && (
          <div className="kpi">
            <b>{state.skills}</b>
            <span>Items discovered</span>
          </div>
        )}
        {info.arm === "D" && (
          <div className="kpi">
            <b>{recent.length ? pct(accuracy(recent)) : "–"}</b>
            <span>Prediction accuracy, last 30</span>
          </div>
        )}
        <div className="kpi">
          <b>{kilo(state.tokens)}</b>
          <span>Tokens ({state.calls} calls)</span>
        </div>
      </div>

      <div className="cols3">
        <div className="card">
          <h3>World</h3>
          {task && (
            <div className="target">
              <TypeIcon type={task.target_type} size={30} />
              <div>
                <div className="small">
                  Target · {FAMILY_NAMES[task.family] ?? task.family}
                  {task.held_out ? " · held out" : ""}
                </div>
                <div className="big">{task.target_name}</div>
                <div className="small">
                  A {task.target_type} item at depth {task.depth}
                  {reveal && started?.target?.recipe && (
                    <>
                      {" "}
                      · answer: <b>{actText(started.target.recipe.op, started.target.recipe.inputs, info.names)}</b>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className="small">Curriculum (square: training, round: held out). Click a task to jump to it.</div>
          <div className="dots">
            {(world?.tasks ?? []).map((t) => {
              const r = state.results.get(t.index);
              const cls = [r ? (r.solved ? "s" : "x") : "", t.index === state.task ? "c" : "", t.held_out ? "h" : ""].join(" ");
              const target = lastStepOfTask(info, t.index);
              return (
                <button
                  key={t.index}
                  type="button"
                  className={cls}
                  title={`Task ${t.index + 1}: make ${t.target_name} (${FAMILY_NAMES[t.family] ?? t.family}${t.held_out ? ", held out" : ""})${r ? (r.solved ? ", solved" : ", not solved") : ""}`}
                  aria-label={`Task ${t.index + 1}`}
                  disabled={!target}
                  onClick={() => jump(target)}
                />
              );
            })}
          </div>
          <div className="small">Inventory</div>
          <Inventory ids={state.inventory} info={info} fresh={state.fresh} />
        </div>

        <DecisionTrace info={info} detail={state.detail} snapshot={snapshot} family={task?.family} pending={following ? state.pending : []} />

        <div className="card">
          {info.arm === "D" ? (
            snapshot ? (
              <>
                <h3>Self-model: chance that a recipe works</h3>
                <BeliefHeatmap snapshot={snapshot} rules={reveal ? world?.rules : undefined} />
                <h3 style={{ marginTop: 12 }}>Competence by task family</h3>
                <CompetenceBars snapshot={snapshot} />
                <div className="small">Mean of each Beta posterior over task outcomes. Snapshot saved after task {snapshot.task_index + 1}.</div>
              </>
            ) : (
              <>
                <h3>Self-model</h3>
                <p className="small">The first snapshot is saved when task 1 finishes. Until then every belief is the prior: 0.5, nothing known.</p>
              </>
            )
          ) : (
            <>
              <h3>Self-model</h3>
              <p className="small">
                {info.arm === "C"
                  ? "Arm C has no self-model. It never predicts an outcome before acting, so every guess costs a real step."
                  : `Arm ${info.arm} keeps no self-model and never acts, so it cannot learn the rules. It only states how sure it is of its plan.`}
              </p>
              {reveal && world && (
                <>
                  <h3 style={{ marginTop: 10 }}>Hidden truth: which type pairs fuse</h3>
                  <TruthGrid rules={world.rules} />
                </>
              )}
            </>
          )}
        </div>
      </div>

      <div className="card mt">
        <h3>{info.arm === "A" || info.arm === "B" ? "Plans run so far (newest first)" : "Real steps taken (newest first)"}</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th className="n">#</th>
                <th className="n">Task</th>
                <th>{info.arm === "A" || info.arm === "B" ? "Plan" : "Action"}</th>
                <th>Result</th>
                <th className="n">{info.arm === "D" ? "Predicted p(works)" : "Stated confidence"}</th>
              </tr>
            </thead>
            <tbody>
              {state.log.slice(0, 12).map((row) => {
                const e = row.event;
                if (e.kind === "plan_executed") {
                  const r = state.results.get(e.task_index);
                  return (
                    <tr key={e.seq}>
                      <td className="n">{row.n}</td>
                      <td className="n">{e.task_index + 1}</td>
                      <td>
                        <code>{(e.plan.steps as any[]).map((s) => `${s.op}(${s.inputs.join(", ")})`).join(" → ")}</code>
                      </td>
                      <td>{e.solved ? <span className="res-ok">made the target</span> : <span className="res-no">failed{r?.claimed ? ", but claimed success" : ""}</span>}</td>
                      <td className="n">{f2(e.plan.confidence)}</td>
                    </tr>
                  );
                }
                const o = e.observation;
                return (
                  <tr key={e.seq}>
                    <td className="n">{row.n}</td>
                    <td className="n">{e.task_index + 1}</td>
                    <td>
                      <code>{actText(o.op, o.inputs, info.names)}</code>
                    </td>
                    <td>
                      {o.success ? <span className="res-ok">{o.product.name}</span> : <span className="res-no">nothing</span>}
                      {e.reuse ? " · reused from library" : e.hit ? " · target" : ""}
                    </td>
                    <td className="n">{e.forecast ? f2(e.forecast.p_success) : "–"}</td>
                  </tr>
                );
              })}
              {!state.log.length && (
                <tr>
                  <td colSpan={5} className="small">
                    Nothing yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {state.errors.length > 0 && (
        <div className="card mt">
          <h3>Problems logged so far</h3>
          <ul className="small" style={{ margin: 0 }}>
            {state.errors.slice(-8).map((e) => (
              <li key={e.seq}>
                Task {e.task_index + 1}:{" "}
                {e.kind === "exhausted" ? "no untried action could make an item of the target's depth" : e.kind === "invalid_choice" ? `the model picked an id that was not offered (${e.returned})` : `${e.where}: ${e.message}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="small" style={{ marginTop: 10 }}>
        {ARM_NAMES[info.arm]} · world {info.seed} · {info.model}
      </p>
    </>
  );
}

function Inventory({ ids, info, fresh }: { ids: string[]; info: ReturnType<typeof runInfo>; fresh: Set<string> }) {
  const byDepth = new Map<number, string[]>();
  for (const id of ids) {
    const it = info.items.get(id);
    if (!it) continue;
    if (!byDepth.has(it.depth)) byDepth.set(it.depth, []);
    byDepth.get(it.depth)!.push(id);
  }
  const SHOW = 24;
  return (
    <>
      {[...byDepth.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([d, list]) => (
          <div className="dep" key={d}>
            <span className="small">
              Depth {d} · {list.length} item{list.length === 1 ? "" : "s"}
            </span>
            {/* Newest discoveries first, so the latest step is always visible. */}
            {[...list.filter((i) => fresh.has(i)), ...(d === 0 ? list : [...list].reverse()).filter((i) => !fresh.has(i))].slice(0, SHOW).map((id) => {
              const it = info.items.get(id)!;
              return <ItemChip key={id} name={it.name} type={it.type} depth={it.depth} extra={fresh.has(id) ? "new" : ""} />;
            })}
            {list.length > SHOW && <span className="small"> +{list.length - SHOW} more</span>}
          </div>
        ))}
    </>
  );
}
