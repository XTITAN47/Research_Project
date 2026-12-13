// Shapes returned by the Python API (see src/grounded_agent/api/server.py).

export type Arm = "A" | "B" | "C" | "D";

export interface Manifest {
  study_id: string;
  name: string;
  created_at: number;
  finished_at?: number;
  model: string;
  provider?: string;
  effort: string;
  seeds: number[];
  arms: Arm[];
  runs: Record<string, { seed: number; arm: Arm; status: string }>;
  has_results?: boolean;
  active?: boolean;
}

export interface TaskRow {
  run_id: string;
  task_index: number;
  family: string;
  held_out: number;
  solved: number;
  real_steps: number;
  claimed_solved: number;
  claim_confidence: number | null;
  tokens: number;
  calls: number;
}

export interface RunRow {
  run_id: string;
  seed: number;
  arm: Arm;
  model: string;
  status: string;
  started_at: number;
  finished_at: number | null;
  usage: { total: number; calls: number } | null;
  error: string | null;
  tasks: TaskRow[];
}

export interface StudyDetail extends Manifest {
  runs_detail: RunRow[];
}

export interface ArmMetrics {
  runs: number;
  tasks: number;
  train_success: number | null;
  heldout_success: number | null;
  tokens_per_task: number | null;
  brier: number | null;
  n_forecasts: number;
  false_claim_rate: number | null;
  admitted_failure_rate: number | null;
  confident_wrong_rate: number | null;
  real_steps_per_world?: number | null;
  cost_per_task?: number | null;
  steps_per_new_skill?: number | null;
  skills_per_world?: number | null;
  composed_share?: number | null;
  imagined_per_world?: number | null;
  gate_verdicts?: Record<string, number>;
  forecast_accuracy?: number | null;
  accuracy_first_third?: number | null;
  accuracy_last_third?: number | null;
  belief_revision_rate?: number | null;
}

export interface Hypothesis {
  id: string;
  question: string;
  n: number;
  mean_diff: number;
  ci95: [number, number];
  p_wilcoxon: number | null | undefined;
  p_holm?: number;
  significant_after_holm?: boolean;
  unit: string;
  verdict: "supported" | "contradicted" | "not shown" | "not tested";
}

export interface Results {
  study_id: string;
  model: string;
  provider?: string;
  effort: string;
  seeds: number[];
  step_budget: number;
  metrics: Partial<Record<Arm, ArmMetrics>>;
  hypotheses: Hypothesis[];
  learning_curves: Record<string, { steps: number; solved: number }[]>;
}

export interface Item {
  id: string;
  name: string;
  type: number;
  type_label: string;
  depth: number;
  recipe: { op: string; inputs: string[] } | null;
}

export interface Forecast {
  candidate_id: string;
  action_key: string;
  op: string;
  inputs: string[];
  p_success: number;
  p_target_type: number;
  predicted_type: string | null;
  rationale: string;
  kind?: string;
}

// Events are a tagged union on `kind`; fields vary per kind.
export interface RunEvent {
  run_id: string;
  seq: number;
  ts: number;
  kind: string;
  [key: string]: any;
}

export interface SelfModelSnapshot {
  task_index: number;
  version: number;
  competence: Record<string, { mean: number; n: number }>;
  fuse: { a: number; b: number; p_works: number; n: number; result: number[] }[];
  heat: { a: number; p_works: number; n: number; result: number[] }[];
  boundary: Record<"confirmed" | "refuted" | "uncertain" | "untested", string[]>;
  types: string[];
}

export interface Skill {
  item_id: string;
  name: string;
  type: string;
  depth: number;
  op: string;
  inputs: string[];
  composed: boolean;
  learned_in_task: number;
  learned_at_step: number;
  uses: number;
}

export interface WorldInfo {
  seed: number;
  base_items: Item[];
  tasks: { index: number; target_id: string; target_name: string; target_type: string; depth: number; family: string; held_out: boolean }[];
  rules: {
    types: string[];
    fuse: { a: number; b: number; works: boolean; result: number }[];
    heat: { a: number; works: boolean; result: number }[];
  };
}

export interface Health {
  ok: boolean;
  provider?: string;
  model_primary: string;
  model_small: string;
  effort: string;
  arms?: string[]; // arms the server can run; older servers leave this out
}

export interface ActiveStudy {
  study_id: string | null;
  running: boolean;
  error: string | null;
  stopping?: "now" | "after_run" | null; // a stop was asked for and is on its way
  stopped?: boolean; // the last study from this dashboard ended because it was stopped
  log: string[];
}
