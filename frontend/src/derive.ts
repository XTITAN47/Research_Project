// Turns a run's event log into something a person can step through.
//
// A run is a flat list of events. Here it is cut into "steps": one per real
// action (arms C and D) or one per executed plan (arms A and B). Each step
// owns the events that led to it (imagined rounds, gate fallbacks, forecast
// checks) and the ones it caused (new skills, the task finishing). Replaying
// a run means folding the events up to the end of the chosen step.
import type { Item, RunEvent, WorldInfo } from "./types";

const STARTS_NEXT = new Set([
  "llm_call",
  "imagined",
  "gate_fallback",
  "task_started",
  "action",
  "plan_executed",
  "compute_matched",
  "run_finished",
  "run_failed",
]);

export interface Step {
  event: RunEvent; // the action or plan_executed
  start: number; // first event index belonging to this step
  at: number; // index of the action itself
  end: number; // last event index belonging to this step
  task: number;
  step: number;
}

export interface RunInfo {
  arm: string;
  seed: number;
  model: string;
  budget: number;
  config: Record<string, number>;
  tokenBudget: number | null;
  world: WorldInfo | null;
  steps: Step[];
  items: Map<string, Item>;
  names: Map<string, string>;
  finished: boolean;
  failed: string | null;
}

export function runInfo(events: RunEvent[], world: WorldInfo | null): RunInfo {
  const start = events.find((e) => e.kind === "run_started");
  const w: WorldInfo | null = world ?? (start?.world as WorldInfo | undefined) ?? null;
  const items = new Map<string, Item>();
  w?.base_items.forEach((b) => items.set(b.id, b));
  const steps: Step[] = [];
  let groupStart = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.kind === "action" && e.observation?.product) items.set(e.observation.product.id, e.observation.product);
    if (e.kind === "plan_executed") {
      for (const t of e.trace ?? []) if (t.product) items.set(t.product.id, t.product);
    }
    if (e.kind !== "action" && e.kind !== "plan_executed") continue;
    let end = i;
    while (end + 1 < events.length && !STARTS_NEXT.has(events[end + 1].kind)) end++;
    steps.push({ event: e, start: groupStart, at: i, end, task: e.task_index, step: e.step ?? 1 });
    groupStart = end + 1;
  }
  const names = new Map<string, string>();
  items.forEach((it, id) => names.set(id, it.name));
  const fail = events.find((e) => e.kind === "run_failed");
  return {
    arm: start?.arm ?? "?",
    seed: start?.seed ?? 0,
    model: start?.model ?? "",
    budget: start?.agent_config?.step_budget ?? 40,
    config: start?.agent_config ?? {},
    tokenBudget: start?.token_budget ?? null,
    world: w,
    steps,
    items,
    names,
    finished: events.some((e) => e.kind === "run_finished"),
    failed: fail ? String(fail.error ?? "run failed") : null,
  };
}

export interface TaskOutcome {
  solved: boolean;
  claimed: boolean;
  confidence: number | null;
  realSteps: number;
  tokens: number;
}

export interface Forecast {
  p: number;
  y: number;
  task: number;
  step: number;
  key: string;
}

export interface LogRow {
  n: number;
  task: number;
  event: RunEvent;
}

export interface StepDetail {
  step: Step;
  imagined: RunEvent[];
  fallback: RunEvent | null;
  checked: RunEvent | null;
  plan: RunEvent | null;
  matched: RunEvent | null;
  skills: RunEvent[];
  finished: RunEvent | null;
  tokens: number;
}

export interface Replay {
  cutoff: number;
  task: number;
  stepsInTask: number;
  totalSteps: number;
  imagined: number;
  results: Map<number, TaskOutcome>;
  inventory: string[];
  fresh: Set<string>;
  skills: number;
  forecasts: Forecast[];
  tokens: number;
  calls: number;
  log: LogRow[];
  detail: StepDetail | null;
  /** Imagined rounds already logged for the step the agent is working on now. */
  pending: RunEvent[];
  errors: RunEvent[];
}

/** The agent's state after step `pos` (1-based); pos 0 means before the first step. */
export function replay(events: RunEvent[], info: RunInfo, pos: number, toEnd: boolean): Replay {
  const lastStep = pos > 0 ? info.steps[pos - 1] : null;
  const cutoff = toEnd ? events.length - 1 : lastStep ? lastStep.end : Math.max(0, (info.steps[0]?.start ?? 1) - 1);
  const results = new Map<number, TaskOutcome>();
  const base = info.world?.base_items.map((b) => b.id) ?? [];
  const inventory = [...base];
  const have = new Set(base);
  const fresh = new Set<string>();
  const forecasts: Forecast[] = [];
  const log: LogRow[] = [];
  const errors: RunEvent[] = [];
  let task = 0;
  let stepsInTask = 0;
  let totalSteps = 0;
  let imagined = 0;
  let skills = 0;
  let tokens = 0;
  let calls = 0;

  for (let i = 0; i <= cutoff && i < events.length; i++) {
    const e = events[i];
    switch (e.kind) {
      case "llm_call":
        tokens += e.total ?? (e.input_tokens ?? 0) + (e.output_tokens ?? 0);
        calls += 1;
        break;
      case "task_started":
        task = e.task.index;
        stepsInTask = 0;
        break;
      case "imagined":
        imagined += e.forecasts.length;
        break;
      case "forecast_checked":
        forecasts.push({ p: e.entry.p_success, y: e.entry.success ? 1 : 0, task: e.task_index, step: e.step, key: e.entry.action_key });
        break;
      case "skill_learned":
        skills += 1;
        break;
      case "action": {
        totalSteps = e.total_steps ?? totalSteps + 1;
        stepsInTask = e.step;
        const p = e.observation.product;
        if (p && !have.has(p.id)) {
          have.add(p.id);
          inventory.push(p.id);
          if (lastStep && i === lastStep.at) fresh.add(p.id);
        }
        log.push({ n: totalSteps, task: e.task_index, event: e });
        break;
      }
      case "plan_executed":
        for (const t of e.trace ?? []) {
          if (t.product && !have.has(t.product.id)) {
            have.add(t.product.id);
            inventory.push(t.product.id);
          }
        }
        log.push({ n: log.length + 1, task: e.task_index, event: e });
        break;
      case "task_finished": {
        const r = e.result;
        results.set(r.task_index, {
          solved: !!r.solved,
          claimed: !!r.claimed_solved,
          confidence: r.claim_confidence ?? null,
          realSteps: r.real_steps,
          tokens: r.tokens,
        });
        if (info.arm === "A" || info.arm === "B") totalSteps += r.real_steps;
        break;
      }
      case "error":
      case "invalid_choice":
      case "exhausted":
        errors.push(e);
        break;
    }
  }

  const detail = lastStep ? stepDetail(events, lastStep) : null;
  // While a run is going, show the rounds the agent has imagined since its last real step.
  const pending: RunEvent[] = [];
  if (toEnd) {
    const from = info.steps.length ? info.steps[info.steps.length - 1].end + 1 : 0;
    for (let i = from; i < events.length; i++) if (events[i].kind === "imagined") pending.push(events[i]);
  }
  return {
    cutoff,
    task,
    stepsInTask,
    totalSteps,
    imagined,
    results,
    inventory,
    fresh,
    skills,
    forecasts,
    tokens,
    calls,
    log: log.reverse(),
    detail,
    pending,
    errors,
  };
}

export function stepDetail(events: RunEvent[], s: Step): StepDetail {
  const d: StepDetail = { step: s, imagined: [], fallback: null, checked: null, plan: null, matched: null, skills: [], finished: null, tokens: 0 };
  for (let i = s.start; i <= s.end; i++) {
    const e = events[i];
    if (e.kind === "imagined") d.imagined.push(e);
    else if (e.kind === "gate_fallback") d.fallback = e;
    else if (e.kind === "forecast_checked") d.checked = e;
    else if (e.kind === "plan_executed") d.plan = e;
    else if (e.kind === "compute_matched") d.matched = e;
    else if (e.kind === "skill_learned") d.skills.push(e);
    else if (e.kind === "task_finished") d.finished = e;
    else if (e.kind === "llm_call") d.tokens += e.total ?? 0;
  }
  return d;
}

export const actText = (op: string, inputs: string[], names: Map<string, string>) =>
  `${op}(${inputs.map((i) => names.get(i) ?? i).join(", ")})`;

/** Index of the last step that belongs to a task, for jumping straight to it. */
export function lastStepOfTask(info: RunInfo, task: number): number {
  let pos = 0;
  info.steps.forEach((s, i) => {
    if (s.task === task) pos = i + 1;
  });
  return pos;
}

/** All of D's checked forecasts in a run, in order. */
export function forecastsOf(events: RunEvent[]): (Forecast & { revision: any; predicted: string | null; actual: string | null })[] {
  return events
    .filter((e) => e.kind === "forecast_checked")
    .map((e) => ({
      p: e.entry.p_success,
      y: e.entry.success ? 1 : 0,
      task: e.task_index,
      step: e.step,
      key: e.entry.action_key,
      revision: e.revision,
      predicted: e.entry.predicted_type ?? null,
      actual: e.entry.actual_type ?? null,
    }));
}

/** Reads "fuse:b01,i3f2" back into an operation and its inputs. */
export function parseKey(key: string): { op: string; inputs: string[] } {
  const [op, rest = ""] = key.split(":");
  return { op, inputs: rest.split(",").filter(Boolean) };
}

export const accuracy = (fs: { p: number; y: number }[]) => (fs.length ? fs.filter((f) => (f.p >= 0.5) === (f.y === 1)).length / fs.length : NaN);
export const brier = (fs: { p: number; y: number }[]) => (fs.length ? fs.reduce((s, f) => s + (f.p - f.y) ** 2, 0) / fs.length : NaN);
