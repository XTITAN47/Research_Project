// Guided tour: the project explained in six chapters for someone who has
// never seen it, told with real runs from the selected study. Every example
// (plans, trials, forecasts, results) is taken from one world's event logs.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLab, useManyEvents, useRunData } from "../data";
import { accuracy, actText, forecastsOf, parseKey, replay, runInfo, stepDetail, type RunInfo } from "../derive";
import { ARMS, f2, mean, num, pct } from "../format";
import type { ArmMetrics, RunEvent } from "../types";
import { IconKey, TypeIcon } from "../components/TypeIcon";
import { HypothesisCard } from "./ConclusionsView";
import { NoStudy } from "./common";

const CHAPTERS = [
  { t: "1 · The problem", h: "A language model only knows what it has read", s: "Why language models give confident answers that turn out to be wrong." },
  { t: "2 · Older fix", h: "Letting the agent act: learning by trial and error", s: "The approach of Voyager (2023): act in a world and keep what works." },
  { t: "3 · Our fix", h: "Imagine first, then act only when it is worth it", s: "The new part: a self-model that predicts outcomes before spending a real step." },
  { t: "4 · Inside the backend", h: "What happens inside one decision", s: "The same decision, module by module, with the real values from the run." },
  { t: "5 · Catching wrong beliefs", h: "How the agent catches its own wrong beliefs", s: "Every prediction is checked against reality, and wrong beliefs are corrected." },
  { t: "6 · Results", h: "Compared with older designs, on identical tasks", s: "All four versions of the agent, run on the same worlds." },
];

export default function TourView() {
  const { study } = useLab();
  const [ch, setCh] = useState(0);
  const c = CHAPTERS[ch];
  return (
    <section>
      <div className="head">
        <div>
          <h1>{c.h}</h1>
          <p className="sub">{c.s}</p>
        </div>
      </div>
      <div className="chaps" role="tablist" aria-label="Chapters">
        {CHAPTERS.map((x, i) => (
          <button key={x.t} type="button" role="tab" aria-selected={i === ch} className={i < ch ? "done" : ""} onClick={() => setCh(i)}>
            {x.t}
          </button>
        ))}
      </div>
      {study ? <Chapters ch={ch} /> : <NoStudy />}
      <div className="tnav">
        <button className="b" type="button" disabled={ch === 0} onClick={() => setCh(ch - 1)}>
          Back
        </button>
        <span className="small">
          Chapter {ch + 1} of {CHAPTERS.length}
        </span>
        <button
          className="b pri"
          type="button"
          onClick={() => {
            if (ch < CHAPTERS.length - 1) {
              setCh(ch + 1);
              window.scrollTo(0, 0);
            } else location.hash = "live";
          }}
        >
          {ch === CHAPTERS.length - 1 ? "Open the lab" : "Next"}
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ data

interface TourData {
  seed: number;
  dInfo: RunInfo | null;
  dEvents: RunEvent[];
  events: Record<string, RunEvent[]>;
  examples: number[];
}

function useTourData(): { data: TourData | null; loading: boolean; snapshots: ReturnType<typeof useRunData>["snapshots"] } {
  const { study, studyId, seed: picked } = useLab();
  const runs = study?.runs_detail ?? [];
  // Use the world picked elsewhere if arm D ran there, else the first world D ran in.
  const seed = runs.some((r) => r.seed === picked && r.arm === "D") ? picked : (runs.find((r) => r.arm === "D")?.seed ?? runs[0]?.seed ?? null);
  const ids = seed == null ? [] : ARMS.filter((a) => a !== "D" && runs.some((r) => r.seed === seed && r.arm === a)).map((a) => `${seed}-${a}`);
  const hasD = seed != null && runs.some((r) => r.seed === seed && r.arm === "D");
  const d = useRunData(studyId, hasD ? `${seed}-D` : null);
  const many = useManyEvents(studyId, ids);
  const data = useMemo(() => {
    if (seed == null) return null;
    const dInfo = hasD ? runInfo(d.events, d.world) : null;
    const events: Record<string, RunEvent[]> = {};
    for (const a of ARMS) events[a] = a === "D" ? d.events : (many.events[`${seed}-${a}`] ?? []);
    const acts = (a: string, t: number) => events[a].filter((e) => e.kind === "action" && e.task_index === t);
    const done = (a: string, t: number) => events[a].find((e) => e.kind === "task_finished" && e.result.task_index === t)?.result;
    const tasks = dInfo?.world?.tasks ?? [];
    // Good examples: both C and D needed more than one try, and at least one solved it.
    let examples = tasks
      .filter((t) => !t.held_out && acts("C", t.index).length > 1 && acts("D", t.index).length > 1 && (done("C", t.index)?.solved || done("D", t.index)?.solved))
      .map((t) => t.index);
    if (!examples.length) examples = tasks.filter((t) => acts("D", t.index).length > 0).map((t) => t.index);
    if (!examples.length) examples = [0];
    return { seed, dInfo, dEvents: d.events, events, examples };
  }, [seed, hasD, d.events, d.world, many.events]);
  return { data, loading: d.loading || many.loading, snapshots: d.snapshots };
}

function Chapters({ ch }: { ch: number }) {
  const { study } = useLab();
  const { data, loading, snapshots } = useTourData();
  const [ex, setEx] = useState(0);
  if (!data) return <div className="empty">This study has no runs yet.</div>;
  if (loading && !data.dEvents.length) return <p className="small">Loading the runs for world {data.seed}…</p>;
  const ti = data.examples[ex % data.examples.length];
  const picker =
    data.examples.length > 1 ? (
      <button className="b" type="button" onClick={() => setEx(ex + 1)}>
        Show another example task
      </button>
    ) : null;
  const types = data.dInfo?.world?.rules.types;
  return (
    <>
      {types && <IconKey types={types} />}
      <p className="small" style={{ marginTop: -4 }}>
        Examples from study {study?.study_id}, world {data.seed}
        {study?.model ? `, model ${study.model}` : ""}.
      </p>
      {ch === 0 && <Ch1 data={data} ti={ti} picker={picker} />}
      {ch === 1 && <Ch2 data={data} ti={ti} picker={picker} />}
      {ch === 2 && <Ch3 data={data} ti={ti} picker={picker} />}
      {ch === 3 && <Ch4 data={data} ti={ti} picker={picker} snapshots={snapshots} />}
      {ch === 4 && <Ch5 data={data} />}
      {ch === 5 && <Ch6 />}
    </>
  );
}

const Needs = ({ arm, seed }: { arm: string; seed: number }) => (
  <div className="empty">
    This chapter needs arm {arm} in world {seed}, which has not run yet. Start it on the <a href="#experiments">Experiments</a> page.
  </div>
);

function TargetBox({ data, ti }: { data: TourData; ti: number }) {
  const tasks = data.dInfo?.world?.tasks ?? [];
  const t = tasks.find((x) => x.index === ti);
  if (!t) return null;
  return (
    <div className="target">
      <TypeIcon type={t.target_type} size={30} />
      <div>
        <div className="small">
          Task {ti + 1} of {tasks.length}
        </div>
        <div className="big">Make {t.target_name}</div>
        <div className="small">
          A {t.target_type} item, {t.depth} crafting step{t.depth > 1 ? "s" : ""} away from the base items
        </div>
      </div>
    </div>
  );
}

const solvedIn = (events: RunEvent[]) => events.filter((e) => e.kind === "task_finished" && e.result.solved).length;
const finishedIn = (events: RunEvent[]) => events.filter((e) => e.kind === "task_finished").length;
const stepsIn = (events: RunEvent[]) => events.filter((e) => e.kind === "task_finished").reduce((s, e) => s + e.result.real_steps, 0);

// ---------------------------------------------------------------- chapter 1

function Ch1({ data, ti, picker }: { data: TourData; ti: number; picker: ReactNode }) {
  const A = data.events.A;
  if (!A.length) return <Needs arm="A" seed={data.seed} />;
  const plans = A.filter((e) => e.kind === "plan_executed");
  const plan = plans.find((e) => e.task_index === ti) ?? plans[0];
  const B = data.events.B;
  if (!plan) return <p className="small">Arm A has not finished a task yet.</p>;
  const steps = plan.plan.steps as { op: string; inputs: string[] }[];
  return (
    <div className="tgrid">
      <div className="story">
        <p>
          Large language models learn from text that other people wrote. They have read <i>about</i> the world but never acted in it and seen what happens. Everything they "know" is secondhand.
        </p>
        <p>To test this fairly, the project uses a small world whose rules no model can have read about: items with made-up names that combine under hidden, randomly generated rules.</p>
        <p>On the right, the plain model (arm A) is asked to make an item. With nothing to go on, it writes a recipe anyway. Then the recipe is run in the world.</p>
        <p className="key">
          This is the reasoning gap: a fluent answer built on no evidence, with no way for the model to notice it is wrong. In this world arm A solved <b>{solvedIn(A)}</b> of {finishedIn(A)} tasks.
          {B.length > 0 && (
            <>
              {" "}
              Thinking much longer (arm B) solved <b>{solvedIn(B)}</b> of {finishedIn(B)}.
            </>
          )}
        </p>
      </div>
      <div className="card">
        <TargetBox data={data} ti={plan.task_index} />
        <h3>The plain model's answer</h3>
        <div className="plan">
          {steps.map((s, i) => (
            <div key={i}>
              {i + 1}. {s.op}({s.inputs.join(", ")})
            </div>
          ))}
        </div>
        <div className="small">Stated confidence that it works: {pct(plan.plan.confidence)}</div>
        <h3 style={{ marginTop: 14 }}>What really happens when it is run</h3>
        <div className="plan">
          {steps.map((s, i) => {
            const tr = (plan.trace as any[]).filter((t) => t.step === i + 1);
            const prob = tr.find((t) => t.problem);
            const ok = tr.find((t) => t.success);
            return (
              <div key={i}>
                {i + 1}. {s.op}({s.inputs.join(", ")}) →{" "}
                {prob ? <span className="res-no">{prob.problem}</span> : ok ? <span className="res-ok">{ok.product?.name}</span> : tr.length ? <span className="res-no">nothing happens</span> : <span className="small">never reached</span>}
              </div>
            );
          })}
        </div>
        <p className="big2" style={{ margin: "14px 0 0", color: plan.solved ? "var(--ok)" : "var(--bad)" }}>
          {plan.solved ? "Correct" : "Wrong, and the model cannot tell"}
        </p>
        <div style={{ marginTop: 10 }}>{picker}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- lanes

type Tile = { kind: "s" | "f" | "r" | "g"; n?: number; title: string };

function laneTiles(events: RunEvent[], info: RunInfo | null, ti: number, withImagined: boolean): Tile[] {
  const out: Tile[] = [];
  const names = info?.names ?? new Map<string, string>();
  if (withImagined && info) {
    for (const s of info.steps.filter((x) => x.task === ti)) {
      const d = stepDetail(events, s);
      const imagined = d.imagined.reduce((n, r) => n + r.forecasts.length, 0);
      const skipped = Math.max(0, imagined - (s.event.forecast ? 1 : 0));
      if (skipped) out.push({ kind: "g", n: skipped, title: `${skipped} guesses tested only in imagination` });
      out.push(tileOf(s.event, names));
    }
    return out;
  }
  for (const e of events) if (e.kind === "action" && e.task_index === ti) out.push(tileOf(e, names));
  return out;
}

const tileOf = (e: RunEvent, names: Map<string, string>): Tile => ({
  kind: e.reuse ? "r" : e.hit ? "s" : "f",
  title: actText(e.observation.op, e.observation.inputs, names),
});

function Lane({ label, sub, tiles, upto }: { label: string; sub: string; tiles: Tile[]; upto?: number }) {
  const shown = upto == null ? tiles : tiles.slice(0, upto);
  let real = 0;
  const imagined = shown.filter((t) => t.kind === "g").reduce((s, t) => s + (t.n ?? 0), 0);
  return (
    <div className="lane">
      <div>
        <b>{label}</b>
        <div className="small">{sub}</div>
      </div>
      <div className="tiles">
        {shown.map((t, i) =>
          t.kind === "g" ? (
            <div key={i} className="tile g" title={t.title}>
              ?{t.n! > 1 ? `×${t.n}` : ""}
            </div>
          ) : (
            <div key={i} className={`tile ${t.kind}`} title={t.title}>
              {++real}
            </div>
          ),
        )}
      </div>
      <div className="cnt">
        <b>{shown.filter((t) => t.kind !== "g").length}</b>real trials
        {imagined > 0 && <div className="small">{imagined} imagined</div>}
      </div>
    </div>
  );
}

const LaneLegend = ({ imagined }: { imagined?: boolean }) => (
  <div className="legend">
    <span>
      <i className="sw" style={{ background: "var(--ok)" }} />
      real trial that made the target
    </span>
    <span>
      <i className="sw" style={{ background: "var(--bad)" }} />
      real trial that did not
    </span>
    <span>
      <i className="sw" style={{ background: "var(--c0)" }} />
      recipe reused from the library
    </span>
    {imagined && (
      <span>
        <i className="sw" style={{ border: "2px dashed var(--u)" }} />
        guesses tested only in imagination (free)
      </span>
    )}
  </div>
);

// ---------------------------------------------------------------- chapter 2

function Ch2({ data, ti, picker }: { data: TourData; ti: number; picker: ReactNode }) {
  const C = data.events.C;
  if (!C.length) return <Needs arm="C" seed={data.seed} />;
  const res = C.find((e) => e.kind === "task_finished" && e.result.task_index === ti)?.result;
  return (
    <div className="tgrid">
      <div className="story">
        <p>
          The first fix, used by <b>Voyager</b>, is to let the agent <b>act</b> in the world and watch what happens. Recipes that work are saved in a <b>skill library</b> and reused later.
        </p>
        <p>
          This grounds the agent in real evidence. But it has a cost: <b>every guess is a real trial</b>. Each red square is an experiment that was spent and failed.
        </p>
        <p className="key">
          The Voyager-style agent (arm C) on this task:{" "}
          {res ? (res.solved ? <>solved after <b>{res.real_steps}</b> real trials</> : <><b>not solved</b> within {res.real_steps} real trials</>) : "still working on it"}. Over the whole curriculum so far it used <b>{stepsIn(C)}</b> real trials and solved <b>{solvedIn(C)}</b> of {finishedIn(C)} tasks.
        </p>
        <p>In robotics, chemistry or medicine, real trials are slow, expensive or risky. That is the gap this project targets.</p>
      </div>
      <div className="card">
        <TargetBox data={data} ti={ti} />
        <Lane label="Voyager-style" sub="acts, no self-model (arm C)" tiles={laneTiles(C, data.dInfo, ti, false)} />
        <LaneLegend />
        <div style={{ marginTop: 10 }}>{picker}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- chapter 3

function Ch3({ data, ti, picker }: { data: TourData; ti: number; picker: ReactNode }) {
  const C = data.events.C;
  const D = data.dEvents;
  const cTiles = useMemo(() => laneTiles(C, data.dInfo, ti, false), [C, data.dInfo, ti]);
  const dTiles = useMemo(() => laneTiles(D, data.dInfo, ti, true), [D, data.dInfo, ti]);
  const n = Math.max(cTiles.length, dTiles.length);
  const [rt, setRt] = useState<number | null>(null);
  useEffect(() => setRt(null), [ti]);
  useEffect(() => {
    if (rt == null) return;
    if (rt >= n) {
      const t = setTimeout(() => setRt(null), 900);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setRt(rt + 1), matchMedia("(prefers-reduced-motion: reduce)").matches ? 150 : 450);
    return () => clearTimeout(t);
  }, [rt, n]);
  if (!D.length) return <Needs arm="D" seed={data.seed} />;
  const imagined = D.filter((e) => e.kind === "imagined").reduce((s, e) => s + e.forecasts.length, 0);
  return (
    <div className="tgrid">
      <div className="story">
        <p>
          People don't try every idea for real. We <b>imagine</b> the outcome first, using a picture of what we know and what we're good at, and only act when an idea looks promising or would teach us something.
        </p>
        <p>
          This project adds that to the Voyager-style agent: a <b>self-model</b> (after SARSI) that records what the agent has learned, and an <b>imagination step</b> (after MUSE) where the same language model, in a separate forecaster role, predicts each candidate's outcome before acting. A <b>gate</b> decides which candidates deserve a real trial.
        </p>
        <p className="key">
          Dashed squares are guesses tested only in imagination, at no real cost. Over the curriculum so far, our agent (arm D) used <b>{stepsIn(D)}</b> real trials{C.length ? <> against arm C's <b>{stepsIn(C)}</b></> : null} and solved <b>{solvedIn(D)}</b> of {finishedIn(D)} tasks{C.length ? <> against <b>{solvedIn(C)}</b> of {finishedIn(C)}</> : null}, while imagining {imagined} candidate actions.
        </p>
      </div>
      <div className="card">
        <TargetBox data={data} ti={ti} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="b pri" type="button" onClick={() => setRt(rt == null ? 0 : null)}>
            {rt == null ? "Play side by side" : "Stop"}
          </button>
          {picker}
        </div>
        {C.length > 0 && <Lane label="Voyager-style" sub="acts, no self-model (arm C)" tiles={cTiles} upto={rt ?? undefined} />}
        <Lane label="Our architecture" sub="imagines first (arm D)" tiles={dTiles} upto={rt ?? undefined} />
        <LaneLegend imagined />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- chapter 4

const STAGES: [string, string][] = [
  ["Task", "what to make"],
  ["Self-model", "how good am I?"],
  ["Skill library", "what can I combine?"],
  ["Imagination", "predict outcomes"],
  ["Gate", "is it worth a trial?"],
  ["Environment", "one real trial"],
  ["Compare & learn", "was I right?"],
];

function Pipeline({ stage }: { stage: number }) {
  const gap = 1000 / STAGES.length;
  return (
    <div className="scroll">
      <svg className="pipe" viewBox="0 0 1000 120" style={{ minWidth: 720, width: "100%", height: "auto" }} role="img" aria-label="The seven stages of one decision, with the current stage highlighted">
        <defs>
          <marker id="pa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L10 5L0 10z" fill="var(--mute)" />
          </marker>
        </defs>
        {STAGES.map(([a, b], i) => {
          const x = i * gap + 6;
          const on = i === stage;
          const past = i < stage;
          const ours = i === 1 || i === 3 || i === 4;
          return (
            <g key={a}>
              {i > 0 && <line x1={x - 14} y1={48} x2={x - 2} y2={48} stroke="var(--mute)" strokeWidth={1.5} markerEnd="url(#pa)" />}
              <rect x={x} y={20} width={gap - 22} height={56} rx={8} fill={on ? "var(--u)" : past ? "var(--uf)" : "var(--panel)"} stroke={ours ? "var(--u)" : "var(--line)"} strokeWidth={ours ? 2 : 1} strokeDasharray={ours ? "5 3" : undefined} />
              <text x={x + (gap - 22) / 2} y={45} textAnchor="middle" style={{ fontWeight: 600, fill: on ? "#fff" : "var(--ink)" }}>
                {a}
              </text>
              <text x={x + (gap - 22) / 2} y={63} textAnchor="middle" style={{ fontSize: 11, fill: on ? "#dfe3ff" : "var(--mute)" }}>
                {b}
              </text>
            </g>
          );
        })}
        <text x={6} y={108} style={{ fontSize: 12, fill: "var(--u)" }}>
          Dashed blue: modules this project adds to the Voyager-style design
        </text>
      </svg>
    </div>
  );
}

function Ch4({ data, ti, picker, snapshots }: { data: TourData; ti: number; picker: ReactNode; snapshots: ReturnType<typeof useRunData>["snapshots"] }) {
  const [stage, setStage] = useState(0);
  useEffect(() => setStage(0), [ti]);
  const info = data.dInfo;
  if (!info || !data.dEvents.length) return <Needs arm="D" seed={data.seed} />;
  const steps = info.steps.filter((s) => s.task === ti && !s.event.reuse);
  const s = steps.find((x) => x.event.hit) ?? steps[steps.length - 1];
  if (!s) return <div className="empty">Arm D made no imagined decision on this task. {picker}</div>;
  const d = stepDetail(data.dEvents, s);
  const ev = s.event;
  const task = info.world?.tasks.find((t) => t.index === ti);
  const snap = [...snapshots].reverse().find((x) => x.task_index < ti);
  const comp = task && snap ? snap.competence[task.family] : undefined;
  const before = replay(data.dEvents, info, info.steps.indexOf(s), false);
  const cands = d.imagined.flatMap((r) => r.forecasts as any[]);
  const top = [...cands].sort((a, b) => b.p_success * b.p_target_type - a.p_success * a.p_target_type).slice(0, 4);
  const gate = ev.gate ?? "exploit";
  const o = ev.observation;
  const chk = d.checked;
  const caps: [string, ReactNode][] = [
    [
      "The task arrives",
      <>
        Make <b>{task?.target_name}</b>, a {task?.target_type} item at depth {task?.depth}. This is real step {s.step} of the agent's work on task {ti + 1}.
      </>,
    ],
    [
      "The self-model is consulted",
      comp ? (
        <>
          It reads its own track record: in {task?.family} tasks its competence is <b>{f2(comp.mean)}</b> after {comp.n} earlier task{comp.n === 1 ? "" : "s"}. Its beliefs about every type pair go into the forecaster's prompt. A plain model has no record like this.
        </>
      ) : (
        "This is early in the run, so the self-model has no track record for this kind of task yet. Every belief starts at 0.5."
      ),
    ],
    [
      "The skill library offers options",
      <>
        The agent holds <b>{before.inventory.length}</b> items, the base items plus everything it has verified so far. The actor picks candidates from up to {info.config.shortlist_size ?? 30} untried combinations of them. Trying them all for real would be slow.
      </>,
    ],
    [
      "Imagination predicts outcomes, without acting",
      <>
        It imagined <b>{cands.length}</b> candidate{cands.length === 1 ? "" : "s"}
        {d.imagined.length > 1 ? ` over ${d.imagined.length} rounds` : ""}. The best ones:
        <br />
        {top.map((c) => (
          <span key={c.candidate_id + c.action_key}>
            <code>{actText(c.op, c.inputs, info.names)}</code>: works {pct(c.p_success)}, right type {pct(c.p_target_type)}
            <br />
          </span>
        ))}
        <span className="small">The forecaster is the same language model as everywhere else, in a separate role with its own instructions.</span>
      </>,
    ],
    [
      "The gate decides",
      gate === "exploit" ? (
        <>
          <code>{actText(o.op, o.inputs, info.names)}</code> scored {f2(ev.forecast ? ev.forecast.p_success * ev.forecast.p_target_type : null)}, above the {f2(info.config.exploit_threshold ?? 0.3)} threshold, so it earns a real trial. The other {Math.max(0, cands.length - 1)} cost nothing.
        </>
      ) : gate === "explore" ? (
        <>
          Nothing looked promising, but <code>{actText(o.op, o.inputs, info.names)}</code> involves a type pair the agent knows almost nothing about. Trying it teaches the most, so it earns a real trial.
        </>
      ) : (
        "After every round nothing looked promising, so the best guess gets a real trial anyway."
      ),
    ],
    [
      "One real trial in the environment",
      <>
        <code>{actText(o.op, o.inputs, info.names)}</code> → {o.success ? <span className="res-ok">{o.product.name}</span> : <span className="res-no">nothing</span>}
        {ev.hit && <b className="res-ok"> · the target!</b>}. This result comes from the world, not from the model, so it cannot be a hallucination.
      </>,
    ],
    [
      "Compare and learn",
      chk ? (
        <>
          It predicted "works" with {pct(chk.entry.p_success)} confidence, and it {chk.entry.correct ? <span className="res-ok">was right</span> : <span className="res-no">was wrong</span>}.
          {chk.revision ? ` Its belief about this type pair moved from ${f2(chk.revision.belief_before)} to ${f2(chk.revision.belief_after)}.` : " The belief about this type pair gets one more observation."}
          {d.skills.length > 0 && " The verified recipe is saved to the skill library."} Only results the world confirmed are stored.
        </>
      ) : (
        "The outcome is recorded against the forecast, and the beliefs about this type pair are updated."
      ),
    ],
  ];
  return (
    <>
      <div className="story" style={{ marginBottom: 10 }}>
        <p>
          Here is the decision {ev.hit ? `that solved task ${ti + 1}` : `from task ${ti + 1}`}, taken straight from the run log. Step through it to see what each part of the backend does.
        </p>
      </div>
      <Pipeline stage={stage} />
      <div className="cap" aria-live="polite">
        <b className="t">
          {stage + 1}. {caps[stage][0]}
        </b>
        {caps[stage][1]}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <button className="b" type="button" disabled={!stage} onClick={() => setStage(stage - 1)}>
          Previous stage
        </button>
        <button className="b pri" type="button" disabled={stage >= STAGES.length - 1} onClick={() => setStage(stage + 1)}>
          Next stage
        </button>
        {picker}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- chapter 5

function Ch5({ data }: { data: TourData }) {
  const info = data.dInfo;
  const fc = useMemo(() => forecastsOf(data.dEvents), [data.dEvents]);
  if (!info || !fc.length) return <Needs arm="D" seed={data.seed} />;
  const wrong = fc.filter((f) => (f.p >= 0.5) !== (f.y === 1));
  const conf = fc.find((f) => f.p >= 0.7 && !f.y && f.revision) ?? wrong.find((f) => f.revision);
  const third = Math.floor(fc.length / 3);
  const bins = [
    [0, 0.2],
    [0.2, 0.4],
    [0.4, 0.6],
    [0.6, 0.8],
    [0.8, 1.01],
  ]
    .map(([lo, hi]) => {
      const g = fc.filter((f) => f.p >= lo && f.p < hi);
      return g.length ? { lo, hi, said: mean(g.map((f) => f.p)), was: mean(g.map((f) => f.y)), n: g.length } : null;
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);
  const a = conf ? parseKey(conf.key) : null;
  return (
    <div className="tgrid">
      <div className="story">
        <p>
          A plain model's wrong answer stays wrong because nothing ever checks it. In this architecture every prediction is <b>written down before acting and compared with what really happened</b>.
        </p>
        <p>Three safeguards follow from this:</p>
        <p>
          1. <b>Wrong beliefs get corrected.</b> A failed prediction changes the agent's belief about that kind of recipe, so the mistake is not repeated with the same confidence.
        </p>
        <p>
          2. <b>Memory holds only verified facts.</b> A recipe enters the skill library only after the world confirmed it.
        </p>
        <p>
          3. <b>Its confidence can be checked.</b> If it says 80%, we can measure how often it is right when it says that.
        </p>
        <p className="key">
          In world {data.seed} the agent made <b>{fc.length}</b> checked predictions. <b>{wrong.length}</b> were wrong, and every one was caught and fed back.
          {third > 0 && (
            <>
              {" "}
              Accuracy went from <b>{pct(accuracy(fc.slice(0, third)))}</b> in the first third to <b>{pct(accuracy(fc.slice(-third)))}</b> in the last third.
            </>
          )}
        </p>
      </div>
      <div>
        <div className="card">
          {conf && a ? (
            <>
              <h3>A {conf.p >= 0.7 ? "confident " : ""}mistake, caught</h3>
              <p style={{ margin: "0 0 6px" }}>
                Before acting, the agent predicted that <code>{actText(a.op, a.inputs, info.names)}</code> would {conf.p >= 0.5 ? "work" : "fail"}, with <b>{pct(conf.p >= 0.5 ? conf.p : 1 - conf.p)}</b> confidence.
              </p>
              <p style={{ margin: "0 0 6px" }}>Reality: {conf.y ? <span className="res-ok">it worked</span> : <span className="res-no">nothing happened</span>}.</p>
              <p style={{ margin: 0 }}>
                Its belief about this type pair moved from <b>{f2(conf.revision.belief_before)}</b> to <b>{f2(conf.revision.belief_after)}</b>. A plain model would state the same wrong recipe again, just as sure.
              </p>
            </>
          ) : (
            <p>No wrong prediction in this run yet.</p>
          )}
        </div>
        <div className="card mt">
          <h3>Does its confidence match reality?</h3>
          {bins.map((b) => (
            <div className="calrow" key={b.lo}>
              <span>
                Said {Math.round(b.lo * 100)}–{Math.min(100, Math.round(b.hi * 100))}%
              </span>
              <div className="t">
                <i style={{ width: `${b.was * 100}%` }} />
                <b style={{ left: `${b.said * 100}%` }} />
              </div>
              <span>
                right {pct(b.was)} <span className="small">({b.n})</span>
              </span>
            </div>
          ))}
          <div className="small">Blue bar: how often the recipe really worked. Black mark: how sure the agent said it was. The closer they are, the more honest its confidence.</div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- chapter 6

function Ch6() {
  const { study, results } = useLab();
  if (!results || !study) return <div className="empty">The comparison appears once runs in this study have finished. Results so far are on the <a href="#experiments">Experiments</a> page.</div>;
  const g = (a: string) => results.metrics[a as keyof typeof results.metrics] as ArmMetrics | undefined;
  const row = (label: string, f: (m: ArmMetrics) => string) => (
    <tr>
      <td>{label}</td>
      {ARMS.map((a) => {
        const m = g(a);
        return (
          <td key={a} className={`n ${a === "D" ? "ours" : ""}`}>
            {m ? f(m) : "n/a"}
          </td>
        );
      })}
    </tr>
  );
  const finishedWorlds = new Set(study.runs_detail.filter((r) => r.status === "finished").map((r) => r.seed)).size;
  return (
    <>
      <div className="story">
        <p>
          All four versions of the agent run on the same {finishedWorlds} world{finishedWorlds === 1 ? "" : "s"} with the same model ({results.model}) and the same budget. The only difference is the design, which is exactly what the study needs to isolate.
        </p>
      </div>
      <div className="grid2">
        <div className="card">
          <h3>What each design has</h3>
          <div className="scroll">
            <table className="yesno">
              <thead>
                <tr>
                  <th>Design</th>
                  <th>Acts in world</th>
                  <th>Self-model</th>
                  <th>Imagines first</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Plain model (A, B)</td>
                  <td className="res-no">No</td>
                  <td className="res-no">No</td>
                  <td className="res-no">No</td>
                </tr>
                <tr>
                  <td>Voyager (C)</td>
                  <td className="res-ok">Yes</td>
                  <td className="res-no">No</td>
                  <td className="res-no">No</td>
                </tr>
                <tr>
                  <td>SARSI</td>
                  <td>Partly</td>
                  <td className="res-ok">Yes</td>
                  <td>After acting only</td>
                </tr>
                <tr>
                  <td>MUSE</td>
                  <td>Partly</td>
                  <td className="res-no">No</td>
                  <td className="res-ok">Yes</td>
                </tr>
                <tr className="ours">
                  <td>
                    <b>This project (D)</b>
                  </td>
                  <td className="res-ok">Yes</td>
                  <td className="res-ok">Yes</td>
                  <td className="res-ok">Yes</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>Measured on identical tasks</h3>
          <div className="scroll">
            <table className="cmp">
              <thead>
                <tr>
                  <th />
                  <th className="n">Plain</th>
                  <th className="n">+ more thinking</th>
                  <th className="n">Voyager-style</th>
                  <th className="n ours">Ours</th>
                </tr>
              </thead>
              <tbody>
                {row("Training tasks solved", (m) => pct(m.train_success))}
                {row("Held-out tasks solved", (m) => pct(m.heldout_success))}
                {row("Real trials per task (a failure counts as the full budget)", (m) => (m.cost_per_task == null ? "n/a" : num(m.cost_per_task)))}
                {row("Confidence error (Brier, lower is better)", (m) => f2(m.brier))}
                {row("False claims stated as true", (m) => pct(m.false_claim_rate))}
              </tbody>
            </table>
          </div>
          <div className="small">Brier .25 means no idea how sure it should be. Full charts are on the Experiments and Hallucination check pages.</div>
        </div>
      </div>
      <h2 style={{ margin: "20px 0 10px" }}>What the evidence says</h2>
      {results.hypotheses.length ? (
        <div className="grid2">
          {[...results.hypotheses]
            .sort((a, b) => ["H1", "H2", "H3", "H4", "H0"].indexOf(a.id) - ["H1", "H2", "H3", "H4", "H0"].indexOf(b.id))
            .map((h) => (
              <HypothesisCard key={h.id} h={h} budget={results.step_budget} showQuestion={false} />
            ))}
        </div>
      ) : (
        <p className="small">Each hypothesis compares two arms in the same world, so both have to finish before it can be tested.</p>
      )}
      <p className="sum" style={{ marginTop: 14 }}>
        <b>Limits to state honestly.</b> One model, a few synthetic worlds, and a deliberately hidden rule set. The results say how the designs compare when nothing can be known in advance. More worlds narrow the intervals, and a second model size shows whether the gap is about structure or scale.
      </p>
    </>
  );
}
