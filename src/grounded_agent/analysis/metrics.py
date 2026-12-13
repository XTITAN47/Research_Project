"""Metrics for each arm, computed from the store and the event logs.

All arms are measured on the same quantities where they make sense. Arms A
and B never act, so real-step measures are undefined for them.
"""

from __future__ import annotations

import json
import statistics
from collections import defaultdict
from pathlib import Path

from ..runner.events import read_events
from ..runner.store import Store


def _mean(xs) -> float | None:
    xs = list(xs)
    return statistics.mean(xs) if xs else None


def load_study(root: Path) -> dict:
    store = Store(root / "study.sqlite")
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    runs = [r for r in store.runs() if r["status"] == "finished"]
    events = {r["run_id"]: read_events(root / "events" / f"{r['run_id']}.jsonl") for r in runs}
    tasks = {r["run_id"]: store.task_results(r["run_id"]) for r in runs}
    budget = None
    for evs in events.values():
        for e in evs:
            if e["kind"] == "run_started":
                budget = e["agent_config"]["step_budget"]
                break
        if budget:
            break
    return {"manifest": manifest, "runs": runs, "events": events, "tasks": tasks, "store": store, "budget": budget or 40}


def forecasts_for(run_events: list[dict], arm: str, task_rows: list[dict]) -> list[dict]:
    """(p, y) pairs for calibration. D: checked forecasts from its ledger.
    C: the stated confidence of each action it took. A/B: plan confidence vs outcome."""
    if arm == "D":
        return [{"p": e["entry"]["p_success"], "y": int(e["entry"]["success"])} for e in run_events if e["kind"] == "forecast_checked"]
    if arm == "C":
        out = []
        for e in run_events:
            if e["kind"] == "action" and e.get("forecast"):
                out.append({"p": e["forecast"]["p_success"], "y": int(e["observation"]["success"])})
        return out
    return [{"p": t["claim_confidence"], "y": t["solved"]} for t in task_rows if t["claim_confidence"] is not None]


def arm_metrics(study: dict) -> dict[str, dict]:
    by_arm: dict[str, list[dict]] = defaultdict(list)
    for r in study["runs"]:
        by_arm[r["arm"]].append(r)
    budget = study["budget"]
    out = {}
    for arm, runs in sorted(by_arm.items()):
        rows = [t for r in runs for t in study["tasks"][r["run_id"]]]
        train = [t for t in rows if not t["held_out"]]
        held = [t for t in rows if t["held_out"]]
        acts = arm in ("C", "D")
        fc = [f for r in runs for f in forecasts_for(study["events"][r["run_id"]], arm, study["tasks"][r["run_id"]])]
        m = {
            "runs": len(runs),
            "tasks": len(rows),
            "train_success": _mean(t["solved"] for t in train),
            "heldout_success": _mean(t["solved"] for t in held),
            "tokens_per_task": _mean(t["tokens"] for t in rows),
            "brier": _mean((f["p"] - f["y"]) ** 2 for f in fc),
            "n_forecasts": len(fc),
            "false_claim_rate": _mean(int(t["claimed_solved"] and not t["solved"]) for t in rows),
            "admitted_failure_rate": _mean(int(not t["claimed_solved"] and not t["solved"]) for t in rows),
            "confident_wrong_rate": _confident_wrong(fc),
        }
        if acts:
            skills = {r["run_id"]: study["store"].skills(r["run_id"]) for r in runs}
            steps_total = [sum(t["real_steps"] for t in study["tasks"][r["run_id"]]) for r in runs]
            n_skills = [len(skills[r["run_id"]]) for r in runs]
            all_skills = [s for v in skills.values() for s in v]
            m.update(
                real_steps_per_world=_mean(steps_total),
                cost_per_task=_mean(t["real_steps"] if t["solved"] else budget for t in rows),
                steps_per_new_skill=(sum(steps_total) / sum(n_skills)) if sum(n_skills) else None,
                skills_per_world=_mean(n_skills),
                composed_share=_mean(int(s["composed"]) for s in all_skills),
            )
        if arm == "D":
            imagined = [e for r in runs for e in study["events"][r["run_id"]] if e["kind"] == "imagined"]
            revisions = [e["revision"] for r in runs for e in study["events"][r["run_id"]]
                         if e["kind"] == "forecast_checked" and e.get("revision")]
            verdicts = defaultdict(int)
            for e in imagined:
                verdicts[e["gate"]["verdict"]] += 1
            acc = [int((f["p"] >= 0.5) == bool(f["y"])) for f in fc]
            third = len(acc) // 3
            m.update(
                imagined_per_world=_mean(sum(len(e["forecasts"]) for e in study["events"][r["run_id"]] if e["kind"] == "imagined") for r in runs),
                gate_verdicts=dict(verdicts),
                forecast_accuracy=_mean(acc),
                accuracy_first_third=_mean(acc[:third]) if third else None,
                accuracy_last_third=_mean(acc[-third:]) if third else None,
                belief_revision_rate=_mean(int(rv["moved_toward_truth"]) for rv in revisions),
            )
        out[arm] = m
    return out


def _confident_wrong(fc: list[dict], threshold: float = 0.7) -> float | None:
    confident = [f for f in fc if f["p"] >= threshold]
    return _mean(1 - f["y"] for f in confident) if confident else None


def paired_rows(study: dict, arm_x: str, arm_y: str) -> list[tuple[dict, dict]]:
    """Task results of two arms matched by world seed and task index."""
    idx: dict[tuple[int, str], str] = {(r["seed"], r["arm"]): r["run_id"] for r in study["runs"]}
    pairs = []
    for (seed, arm), run_id in idx.items():
        if arm != arm_x or (seed, arm_y) not in idx:
            continue
        xs = {t["task_index"]: t for t in study["tasks"][run_id]}
        ys = {t["task_index"]: t for t in study["tasks"][idx[(seed, arm_y)]]}
        for k in sorted(xs.keys() & ys.keys()):
            pairs.append((xs[k], ys[k]))
    return pairs


def learning_curves(study: dict) -> dict[str, list[dict]]:
    """Cumulative tasks solved against cumulative real steps, per run (C and D)."""
    curves = {}
    for r in study["runs"]:
        if r["arm"] not in ("C", "D"):
            continue
        x = y = 0
        pts = [{"steps": 0, "solved": 0}]
        for t in study["tasks"][r["run_id"]]:
            x += t["real_steps"]
            y += t["solved"]
            pts.append({"steps": x, "solved": y})
        curves[r["run_id"]] = pts
    return curves
