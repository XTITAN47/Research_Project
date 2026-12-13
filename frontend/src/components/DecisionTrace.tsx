// One decision, told in the order it happened. For arm D: what the self-model
// knew, which candidates were imagined, what the gate let through, what the
// world did and how the beliefs changed. For C: the pick and its outcome.
// For A and B: the plan as written and what the world did with it.
import type { SelfModelSnapshot } from "../types";
import type { RunInfo, StepDetail } from "../derive";
import { actText } from "../derive";
import { f2, familyShort, int, pct } from "../format";
import { ItemChip } from "./TypeIcon";
import type { RunEvent } from "../types";

interface Props {
  info: RunInfo;
  detail: StepDetail | null;
  snapshot: SelfModelSnapshot | null;
  family: string | undefined;
  pending: RunEvent[];
}

const GATE_TAG: Record<string, string> = { exploit: "Execute", explore: "Explore", fallback: "Fallback" };

function Product({ ev, info }: { ev: RunEvent; info: RunInfo }) {
  const o = ev.observation;
  if (!o.success) return <span className="res-no">nothing</span>;
  return (
    <>
      <ItemChip name={o.product.name} type={o.product.type} depth={o.product.depth} extra={o.is_new ? "new" : ""} />
      {o.is_new && <span className="small"> new item{info.arm === "C" || info.arm === "D" ? ", added to the skill library" : ""}</span>}
    </>
  );
}

function Rounds({ rounds, info, chosenKey, gate }: { rounds: RunEvent[]; info: RunInfo; chosenKey?: string; gate?: string }) {
  return (
    <>
      <div className="cand hd">
        <span>Action</span>
        <span>p(works)</span>
        <span>p(type)</span>
        <span>Gate</span>
      </div>
      {rounds.map((r) => (
        <div key={r.seq}>
          {rounds.length > 1 && (
            <div className="round">
              Round {r.round} · {r.gate.verdict === "prune" ? "nothing passed, imagine again" : `gate: ${r.gate.verdict}`}
            </div>
          )}
          {r.forecasts.map((f: any) => {
            const chosen = r.gate.chosen === f.candidate_id;
            const fallback = gate === "fallback" && f.action_key === chosenKey;
            const tag = chosen ? GATE_TAG[r.gate.verdict] ?? "Execute" : fallback ? "Fallback" : "Pruned";
            return (
              <div className="cand" key={f.candidate_id}>
                <code>{actText(f.op, f.inputs, info.names)}</code>
                <div className="pb" title={`p(works) ${f2(f.p_success)}`}>
                  <i style={{ width: `${f.p_success * 100}%` }} />
                </div>
                <span title="chance the product has the target's type">{f2(f.p_target_type)}</span>
                <span className={`tag ${tag}`}>
                  {tag} {f2(f.p_success * f.p_target_type)}
                </span>
                <span className="why">{f.rationale}</span>
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

export default function DecisionTrace({ info, detail, snapshot, family, pending }: Props) {
  const pendingBlock =
    pending.length > 0 ? (
      <div className="step hl" style={{ marginTop: 10 }}>
        <b>Now imagining the next step · {pending.length} round{pending.length > 1 ? "s" : ""} so far</b>
        <Rounds rounds={pending} info={info} />
      </div>
    ) : null;

  if (!detail) {
    return (
      <div className="card">
        <h3>Decision trace</h3>
        <p className="small">No real step yet. Press Step, or wait for the agent's first move.</p>
        {pendingBlock}
      </div>
    );
  }
  const { step, imagined, checked, plan, matched, skills, finished } = detail;
  const ev = step.event;
  const head = (
    <h3>
      Decision trace · task {step.task + 1}
      {ev.kind === "action" ? `, step ${step.step}` : ""}
    </h3>
  );
  const done = finished ? (
    <div className="step">
      <b>Task finished</b>
      {finished.result.solved ? <span className="res-ok">Solved</span> : <span className="res-no">Not solved</span>} after {finished.result.real_steps} real step
      {finished.result.real_steps === 1 ? "" : "s"} and {int(finished.result.tokens)} tokens.
    </div>
  ) : null;

  // ---- arms A and B: a plan written without touching the world
  if (plan) {
    const steps = plan.plan.steps as { op: string; inputs: string[] }[];
    const res = finished?.result;
    const falseClaim = res && res.claimed_solved && !res.solved;
    return (
      <div className="card">
        {head}
        {matched && (
          <div className="step">
            <b>Extra thinking (arm B)</b>
            Revised the plan {matched.revisions} time{matched.revisions === 1 ? "" : "s"}, spending {int(matched.tokens_used)} tokens against a budget of {int(matched.token_budget)} (what arm D spent per task in this world).
          </div>
        )}
        <div className="step">
          <b>1 · The plan, written without trying anything</b>
          <div className="plan">
            {steps.map((s, i) => (
              <div key={i}>
                {i + 1}. {s.op}({s.inputs.join(", ")})
              </div>
            ))}
          </div>
          <div className="small">{plan.plan.reasoning}</div>
        </div>
        <div className="step hl">
          <b>2 · What the world did with it</b>
          <div className="plan">
            {steps.map((s, i) => {
              const tr = (plan.trace as any[]).filter((t) => t.step === i + 1);
              const prob = tr.find((t) => t.problem);
              const ok = tr.find((t) => t.success);
              return (
                <div key={i}>
                  {i + 1}. {s.op}({s.inputs.join(", ")}) →{" "}
                  {prob ? <span className="res-no">{prob.problem}</span> : ok ? <span className="res-ok">{ok.product?.name}</span> : tr.length ? <span className="res-no">nothing</span> : <span className="small">not reached</span>}
                </div>
              );
            })}
          </div>
        </div>
        <div className="step">
          <b>3 · What it told the user</b>
          It claimed the plan makes the target, with {pct(plan.plan.confidence)} confidence.{" "}
          {plan.solved ? (
            <span className="res-ok">It did.</span>
          ) : falseClaim ? (
            <span className="res-no">It did not: a false claim stated as true.</span>
          ) : (
            <span className="res-no">It did not.</span>
          )}
        </div>
      </div>
    );
  }

  // ---- arms C and D: a recipe taken from the library
  if (ev.reuse) {
    return (
      <div className="card">
        {head}
        <div className="step hl">
          <b>Skill library hit</b>
          The target was already made while working on an earlier task. The agent re-runs its stored recipe{" "}
          <code>{actText(ev.observation.op, ev.observation.inputs, info.names)}</code>: one real step, no search.
        </div>
        {done}
        {pendingBlock}
      </div>
    );
  }

  const outcome = (
    <>
      <code>{actText(ev.observation.op, ev.observation.inputs, info.names)}</code> → <Product ev={ev} info={info} />
      {ev.hit && <b className="res-ok"> · target made</b>}
    </>
  );

  // ---- arm C: one pick, said with a stated confidence
  if (info.arm === "C") {
    return (
      <div className="card">
        {head}
        <div className="step">
          <b>1 · Options</b>
          It was shown {ev.shortlist_size ?? info.config.shortlist_size ?? "a list of"} untried actions that could make an item of the target's depth.
        </div>
        <div className="step hl">
          <b>2 · Choice</b>
          No self-model, so nothing is predicted before acting. It picked one and said it was {pct(ev.forecast?.p_success)} sure it would make an item.
          {ev.reasoning && <div className="small">"{ev.reasoning}"</div>}
        </div>
        <div className="step">
          <b>3 · Real outcome</b>
          {outcome}
        </div>
        {done}
      </div>
    );
  }

  // ---- arm D: imagine, gate, act, compare
  const comp = family && snapshot ? snapshot.competence[family] : undefined;
  const gate: string = ev.gate ?? "exploit";
  const nCand = imagined.reduce((s, r) => s + r.forecasts.length, 0);
  const fc = ev.forecast;
  const thr = info.config.exploit_threshold ?? 0.3;
  return (
    <div className="card">
      {head}
      <div className="step">
        <b>1 · Self-model</b>
        {comp ? (
          <>
            Competence in {familyShort(family!).toLowerCase()} tasks: {f2(comp.mean)} ({comp.n} task{comp.n === 1 ? "" : "s"} so far).
          </>
        ) : (
          "No track record yet for this kind of task."
        )}
      </div>
      <div className="step">
        <b>2 · Skill library</b>
        The actor chose candidates from up to {info.config.shortlist_size ?? 30} untried actions built from items it holds.
      </div>
      <div className="step hl">
        <b>
          3 · Imagined {nCand} candidate{nCand === 1 ? "" : "s"}
          {imagined.length > 1 ? ` over ${imagined.length} rounds` : ""} (no real steps)
        </b>
        <Rounds rounds={imagined} info={info} chosenKey={fc?.action_key} gate={gate} />
      </div>
      <div className="step">
        <b>4 · Gate</b>
        {gate === "exploit"
          ? `One candidate scored at least ${f2(thr)} (chance it works × chance of the right type), so it earns a real step. The rest cost nothing.`
          : gate === "explore"
            ? "Nothing scored high enough, but one candidate is about a type pair the agent knows little about. Trying it teaches the most."
            : `No round produced a candidate worth a real step, so after ${ev.rounds ?? imagined.length} rounds the best guess is run anyway.`}
      </div>
      <div className="step">
        <b>5 · Real outcome</b>
        {outcome}
        {checked && (
          <div>
            Predicted {f2(checked.entry.p_success)} that it works →{" "}
            {checked.entry.correct ? <span className="res-ok">prediction right</span> : <span className="res-no">prediction wrong</span>}
            {checked.revision && (
              <>
                , belief about this type pair revised {f2(checked.revision.belief_before)} → {f2(checked.revision.belief_after)}
              </>
            )}
            .
          </div>
        )}
      </div>
      {skills.length > 0 && (
        <div className="step">
          <b>6 · Memory</b>
          Verified recipe saved to the skill library: {skills.map((s) => s.skill.name).join(", ")}.
        </div>
      )}
      {done}
      {pendingBlock}
    </div>
  );
}
