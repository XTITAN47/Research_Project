"""Hypothesis tests and the written report for one study.

Primary hypotheses (Holm-corrected together):
    H1  D needs fewer real steps per task than C (failures charged the full budget)
    H2  C solves more tasks than compute-matched B
    H4  D solves more held-out compose tasks than C
Secondary:
    H3  D's forecast accuracy is higher late in a run than early
    H0  B beats A (a sanity check: expected to be small, which keeps B a fair control)
"""

from __future__ import annotations

import json
import math
from pathlib import Path

from .metrics import arm_metrics, forecasts_for, learning_curves, load_study, paired_rows
from .stats import bootstrap_ci, bootstrap_diff_ci, holm, wilcoxon_greater


def _paired_test(name: str, question: str, diffs: list[float], unit: str) -> dict:
    mean = sum(diffs) / len(diffs) if diffs else math.nan
    lo, hi = bootstrap_ci(diffs)
    return {
        "id": name,
        "question": question,
        "n": len(diffs),
        "mean_diff": mean,
        "ci95": [lo, hi],
        "p_wilcoxon": wilcoxon_greater(diffs) if diffs else None,
        "unit": unit,
    }


def _verdict(test: dict) -> str:
    lo, hi = test["ci95"]
    if test["n"] == 0 or math.isnan(lo):
        return "not tested"
    if lo > 0:
        return "supported"
    if hi < 0:
        return "contradicted"
    return "not shown"


def hypotheses(study: dict) -> list[dict]:
    budget = study["budget"]
    cost = lambda t: t["real_steps"] if t["solved"] else budget  # noqa: E731
    tests = []

    pairs = paired_rows(study, "C", "D")
    if pairs:
        tests.append(_paired_test("H1", "Does D need fewer real steps per task than C?",
                                  [cost(c) - cost(d) for c, d in pairs], "real steps saved per task"))
    pairs = paired_rows(study, "C", "B")
    if pairs:
        tests.append(_paired_test("H2", "Does acting (C) beat extra thinking (B)?",
                                  [c["solved"] - b["solved"] for c, b in pairs], "share of tasks"))
    pairs = [(d, c) for d, c in paired_rows(study, "D", "C") if d["held_out"]]
    if pairs:
        tests.append(_paired_test("H4", "Does D solve more held-out compose tasks than C?",
                                  [d["solved"] - c["solved"] for d, c in pairs], "share of held-out tasks"))
    pairs = paired_rows(study, "B", "A")
    if pairs:
        tests.append(_paired_test("H0", "Does extra thinking alone (B) beat the plain model (A)?",
                                  [b["solved"] - a["solved"] for b, a in pairs], "share of tasks"))

    # H3 is within D, comparing early and late forecasts of each run.
    early, late = [], []
    for r in study["runs"]:
        if r["arm"] != "D":
            continue
        fc = forecasts_for(study["events"][r["run_id"]], "D", study["tasks"][r["run_id"]])
        acc = [float((f["p"] >= 0.5) == bool(f["y"])) for f in fc]
        third = len(acc) // 3
        if third:
            early += acc[:third]
            late += acc[-third:]
    if early and late:
        lo, hi = bootstrap_diff_ci(early, late)
        tests.append({
            "id": "H3", "question": "Do D's forecasts get more accurate with experience?",
            "n": len(early) + len(late), "mean_diff": sum(late) / len(late) - sum(early) / len(early),
            "ci95": [lo, hi], "p_wilcoxon": None, "unit": "accuracy, last third minus first third",
        })

    primary = {t["id"]: t["p_wilcoxon"] for t in tests if t["id"] in ("H1", "H2", "H4") and t["p_wilcoxon"] is not None}
    corrected = holm(primary) if primary else {}
    for t in tests:
        t["verdict"] = _verdict(t)
        if t["id"] in corrected:
            t["p_holm"] = corrected[t["id"]]["p_holm"]
            t["significant_after_holm"] = corrected[t["id"]]["reject"]
    return sorted(tests, key=lambda t: t["id"])


def _fmt(x, pct=False, digits=2) -> str:
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "n/a"
    return f"{x * 100:.0f}%" if pct else f"{x:.{digits}f}"


def analyze(root: Path) -> dict:
    study = load_study(root)
    if not study["runs"]:
        raise SystemExit(f"No finished runs in {root}.")
    metrics = arm_metrics(study)
    tests = hypotheses(study)
    results = {
        "study_id": study["manifest"]["study_id"],
        "model": study["manifest"]["model"],
        "effort": study["manifest"].get("effort"),
        "provider": study["manifest"].get("provider", "anthropic"),
        "seeds": sorted({r["seed"] for r in study["runs"]}),
        "step_budget": study["budget"],
        "metrics": metrics,
        "hypotheses": tests,
        "learning_curves": learning_curves(study),
    }
    (root / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    (root / "report.md").write_text(render_markdown(results), encoding="utf-8")
    return results


def render_markdown(res: dict) -> str:
    arms = [a for a in "ABCD" if a in res["metrics"]]
    m = res["metrics"]
    rows = [
        ("Training tasks solved", "train_success", True),
        ("Held-out compose tasks solved", "heldout_success", True),
        ("Real steps per task (failures = budget)", "cost_per_task", False),
        ("Real steps per new skill", "steps_per_new_skill", False),
        ("Share of composed skills", "composed_share", True),
        ("Brier score (lower is better)", "brier", False),
        ("False answers stated as solved", "false_claim_rate", True),
        ("Failures admitted as unsolved", "admitted_failure_rate", True),
        ("Wrong when at least 70% sure", "confident_wrong_rate", True),
        ("LLM tokens per task", "tokens_per_task", False),
    ]
    out = [
        f"# Results: {res['study_id']}",
        "",
        f"Model `{res['model']}` via {res.get('provider', 'anthropic')} (effort {res['effort']}), worlds {res['seeds']}, budget {res['step_budget']} real steps per task.",
        "",
        "## Per-arm metrics",
        "",
        "| Metric | " + " | ".join(f"Arm {a}" for a in arms) + " |",
        "|---|" + "---|" * len(arms),
    ]
    for label, key, pct in rows:
        digits = 0 if key == "tokens_per_task" else (3 if key == "brier" else 1)
        out.append(f"| {label} | " + " | ".join(_fmt(m[a].get(key), pct, digits) for a in arms) + " |")
    if "D" in m:
        d = m["D"]
        out += [
            "",
            "## Arm D internals",
            "",
            f"- Forecast accuracy: {_fmt(d.get('forecast_accuracy'), True)} overall, "
            f"{_fmt(d.get('accuracy_first_third'), True)} in the first third of each run, "
            f"{_fmt(d.get('accuracy_last_third'), True)} in the last third.",
            f"- Belief revision rate (wrong forecasts that moved the belief toward the truth): {_fmt(d.get('belief_revision_rate'), True)}.",
            f"- Actions imagined per world: {_fmt(d.get('imagined_per_world'), digits=0)}; gate verdicts: {d.get('gate_verdicts')}.",
        ]
    out += ["", "## Hypotheses", "", "| | Question | Mean difference | 95% CI | p (Wilcoxon) | p (Holm) | Verdict |", "|---|---|---|---|---|---|---|"]
    for t in res["hypotheses"]:
        lo, hi = t["ci95"]
        out.append(
            f"| {t['id']} | {t['question']} | {_fmt(t['mean_diff'], digits=3)} | [{_fmt(lo, digits=3)}, {_fmt(hi, digits=3)}] | "
            f"{_fmt(t.get('p_wilcoxon'), digits=4)} | {_fmt(t.get('p_holm'), digits=4)} | {t['verdict']} |"
        )
    out += [
        "",
        "A hypothesis is *supported* when the 95% bootstrap interval lies above zero, *contradicted* when it lies "
        "below, and *not shown* otherwise. H1, H2 and H4 are the primary family and are Holm-corrected together.",
        "",
    ]
    return "\n".join(out)
