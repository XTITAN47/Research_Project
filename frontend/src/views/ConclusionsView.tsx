// Conclusions: one card per hypothesis, with a verdict computed by the
// backend from paired tests. Supported if the 95% bootstrap interval excludes
// zero in the predicted direction, contradicted if it excludes zero the other
// way, otherwise not shown.
import { useLab } from "../data";
import type { Hypothesis } from "../types";
import { num } from "../format";
import { NoResults, NoStudy } from "./common";

export const H_TITLES: Record<string, string> = {
  H1: "H1 · Imagination saves real trials",
  H2: "H2 · Acting beats extra thinking",
  H3: "H3 · The self-model learns from experience",
  H4: "H4 · Better composition on held-out tasks",
  H0: "H0 · More thinking alone helps (control check)",
};

export const VERDICT: Record<string, [string, string]> = {
  supported: ["Supported", "v-sup"],
  contradicted: ["Contradicted", "v-con"],
  "not shown": ["Not shown", "v-inc"],
  "not tested": ["Not tested", "v-inc"],
};

const points = (v: number) => Math.round(Math.abs(v) * 100);

/** One plain sentence per hypothesis, written from the numbers. */
export function hypothesisText(h: Hypothesis, budget: number): string {
  const [lo, hi] = h.ci95;
  const m = h.mean_diff;
  switch (h.id) {
    case "H1":
      if (Math.abs(m) < 0.05) return `D and C need about the same number of real steps per task (95% CI ${num(lo)} to ${num(hi)}; a failed task counts as the full budget of ${budget}).`;
      return `D needs ${num(Math.abs(m))} ${m >= 0 ? "fewer" : "more"} real steps per task than C on average (95% CI ${num(lo)} to ${num(hi)}; a failed task counts as the full budget of ${budget}).`;
    case "H2":
      return `C solves ${points(m)} percentage points ${m >= 0 ? "more" : "fewer"} tasks than B (CI ${Math.round(lo * 100)} to ${Math.round(hi * 100)}). B reasons about plans but cannot test any of them.`;
    case "H3":
      return `Forecast accuracy in the last third of D's forecasts is ${points(m)} points ${m >= 0 ? "higher" : "lower"} than in the first third (CI ${Math.round(lo * 100)} to ${Math.round(hi * 100)}).`;
    case "H4":
      return `On held-out compose tasks D solves ${points(m)} points ${m >= 0 ? "more" : "fewer"} than C (CI ${Math.round(lo * 100)} to ${Math.round(hi * 100)}, ${h.n} paired tasks).`;
    case "H0":
      return `B differs from A by ${Math.round(m * 100)} points (CI ${Math.round(lo * 100)} to ${Math.round(hi * 100)}). When the rules are hidden, thinking longer has nothing to reason from.`;
    default:
      return `${h.question} Mean difference ${num(m, 3)} ${h.unit} (CI ${num(lo, 3)} to ${num(hi, 3)}).`;
  }
}

export function HypothesisCard({ h, budget, showQuestion = true }: { h: Hypothesis; budget: number; showQuestion?: boolean }) {
  const [label, cls] = VERDICT[h.verdict] ?? ["Not shown", "v-inc"];
  return (
    <div className="verdict">
      <div className="h">
        <b>{H_TITLES[h.id] ?? h.id}</b>
        <span className={`vchip ${cls}`}>{label}</span>
      </div>
      {showQuestion && (
        <div className="small" style={{ marginBottom: 4 }}>
          {h.question}
        </div>
      )}
      <div>{hypothesisText(h, budget)}</div>
      <div className="small" style={{ marginTop: 6 }}>
        n = {h.n}
        {h.p_wilcoxon != null && ` · Wilcoxon p = ${h.p_wilcoxon.toPrecision(2)}`}
        {h.p_holm != null && ` · Holm-corrected p = ${h.p_holm.toPrecision(2)}${h.significant_after_holm ? " (significant)" : " (not significant)"}`}
      </div>
    </div>
  );
}

const ORDER = ["H1", "H2", "H3", "H4", "H0"];

export default function ConclusionsView() {
  const { study, results } = useLab();
  return (
    <section>
      <div className="head">
        <div>
          <h1>Conclusions</h1>
          <p className="sub">Each hypothesis gets a verdict computed from the latest results: supported if the 95% bootstrap interval excludes zero in the predicted direction, contradicted if it excludes zero the other way, otherwise not shown.</p>
        </div>
      </div>
      {!study ? <NoStudy /> : !results ? <NoResults what="Verdicts" /> : <Body />}
    </section>
  );
}

function Body() {
  const { results, study } = useLab();
  if (!results || !study) return null;
  const hs = [...results.hypotheses].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const core = hs.filter((h) => h.id !== "H0");
  const supported = core.filter((h) => h.verdict === "supported").length;
  const finished = study.runs_detail.filter((r) => r.status === "finished");
  const worlds = new Set(finished.map((r) => r.seed)).size;
  const overall = !core.length
    ? "No hypothesis can be tested yet: each one compares two arms in the same world, so both have to finish."
    : supported === core.length
      ? "Every part of the combined hypothesis holds in this study: acting beats extra thinking, the self-model learns, and imagining before acting cuts the real trials needed."
      : supported >= 2
        ? "Part of the combined hypothesis holds. Read the cards to see which mechanism carries the effect and which does not. A mixed result still answers the problem statement."
        : "The combined hypothesis is not supported in this study. That is still a finding: check whether forecast accuracy is low (the predictor is the bottleneck) or the budget too generous. More worlds narrow the intervals.";
  return (
    <>
      <div className="sum">
        <b>Overall.</b> {overall}{" "}
        <span className="small">
          Based on {worlds} finished world{worlds === 1 ? "" : "s"}, model {results.model}, budget {results.step_budget} real steps per task.
        </span>
      </div>
      <div className="grid2">
        {hs.map((h) => (
          <HypothesisCard key={h.id} h={h} budget={results.step_budget} />
        ))}
      </div>
      <p className="small" style={{ marginTop: 12 }}>
        H1, H2 and H4 are the primary tests and are corrected together with Holm's method. H0 is a check: the study expects it to be not shown, which is what makes arm B a fair control. Run more worlds on the Experiments page to tighten the intervals.
      </p>
    </>
  );
}
