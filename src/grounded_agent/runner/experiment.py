"""The study loop: every arm, in every world, on the same curriculum.

Layout of one study on disk:

    runs/<study_id>/
        config.yaml        copy of the settings used
        manifest.json      model, seeds, arms, and the status of every run
        study.sqlite       per-task results (plus skill and self-model tables for later arms)
        events/<seed>-<arm>.jsonl
        report.md, results.json   (written by `grounded-agent analyze`)

A study can be resumed: runs already marked finished are skipped. A run that
was stopped halfway starts again from its first task, so every finished run
is one clean pass over the whole curriculum.
"""

from __future__ import annotations

import json
import shutil
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Callable

import yaml

from ..agents import ARMS
from ..agents.base import Arm, TaskResult
from ..config import Settings, StudyConfig
from ..env.world import World
from ..llm.client import LLMClient, StopRequested
from .events import EventLog
from .store import Store


@dataclass
class StopSignal:
    """Set from the dashboard. `now` ends the current run at its next model
    call; `after_run` lets the current run finish and then stops."""

    now: threading.Event = field(default_factory=threading.Event)
    after_run: threading.Event = field(default_factory=threading.Event)

    def requested(self) -> bool:
        return self.now.is_set() or self.after_run.is_set()


def new_study_id(name: str) -> str:
    return f"{name}-{datetime.now().strftime('%Y%m%d-%H%M%S')}"


def study_dir(settings: Settings, study_id: str) -> Path:
    return settings.runs_dir / study_id


def run_study(
    cfg: StudyConfig,
    settings: Settings,
    study_id: str | None = None,
    config_path: Path | None = None,
    progress: Callable[[str], None] = print,
    stop: StopSignal | None = None,
) -> Path:
    study_id = study_id or new_study_id(cfg.name)
    root = study_dir(settings, study_id)
    (root / "events").mkdir(parents=True, exist_ok=True)
    if config_path is not None and not (root / "config.yaml").exists():
        shutil.copyfile(config_path, root / "config.yaml")
    elif not (root / "config.yaml").exists():
        (root / "config.yaml").write_text(yaml.safe_dump(cfg.to_dict(), sort_keys=False), encoding="utf-8")

    model = settings.model_for(cfg.model)
    store = Store(root / "study.sqlite")
    manifest_path = root / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {
        "study_id": study_id,
        "name": cfg.name,
        "created_at": time.time(),
        "model": model,
        "provider": settings.provider,
        "effort": settings.effort,
        "seeds": list(cfg.seeds),
        "arms": list(cfg.arms),
        "runs": {},
    }

    def save_manifest() -> None:
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    save_manifest()
    finished = {r["run_id"] for r in store.runs() if r["status"] == "finished"}

    def stopped() -> Path:
        manifest["stopped_at"] = time.time()
        save_manifest()
        progress("Study stopped. Resume it later to run what is left.")
        return root

    for seed in cfg.seeds:
        for arm_name in cfg.arms:
            run_id = f"{seed}-{arm_name}"
            if run_id in finished:
                progress(f"[{run_id}] already finished, skipping")
                continue
            if stop is not None and stop.requested():
                return stopped()

            world = World(seed, cfg.world, cfg.curriculum)
            events_path = root / "events" / f"{run_id}.jsonl"
            if events_path.exists():
                events_path.unlink()  # an unfinished earlier attempt; start that run clean
            log = EventLog(events_path, run_id)
            llm = LLMClient.from_settings(settings, model, on_call=lambda call, log=log: log.emit("llm_call", **call),
                                       stop=stop.now if stop is not None else None)

            if arm_name not in ARMS:
                raise ValueError(f"Arm {arm_name} is not available. Choose from {sorted(ARMS)}.")
            if arm_name == "B":
                agent: Arm = ARMS["B"](world, cfg.agent, llm, log, token_budget=cfg.compute_match.token_budget,
                                       max_revisions=cfg.compute_match.max_revisions)
            else:
                agent = ARMS[arm_name](world, cfg.agent, llm, log)

            started = time.time()
            store.start_run(run_id, study_id, seed, arm_name, model, started)
            manifest["runs"][run_id] = {"seed": seed, "arm": arm_name, "status": "running"}
            save_manifest()
            log.emit("run_started", seed=seed, arm=arm_name, model=model, provider=settings.provider, effort=settings.effort,
                     agent_config=cfg.agent.__dict__, world=world.describe(),
                     token_budget=getattr(agent, "token_budget", None))
            progress(f"[{run_id}] started ({len(world.tasks)} tasks, model {model})")

            def on_result(result: TaskResult, a: Arm, run_id=run_id) -> None:
                store.save_task(run_id, result.to_dict())
                lib = getattr(a, "library", None)
                if lib is not None:
                    for sk in lib.to_list():
                        store.save_skill(run_id, sk)
                sm = getattr(a, "self_model", None)
                if sm is not None:
                    store.save_self_model(run_id, result.task_index, sm.snapshot())
                mark = "solved" if result.solved else "failed"
                progress(f"[{run_id}] task {result.task_index + 1}/{len(world.tasks)} {result.family:<7} {mark:<6} "
                         f"steps={result.real_steps:<3} tokens={result.tokens}")

            try:
                results = agent.run(on_result=on_result)
            except StopRequested:
                log.emit("run_failed", error="Stopped from the dashboard.", stopped=True)
                store.finish_run(run_id, "stopped", time.time(), llm.usage.to_dict(), error="stopped by user")
                manifest["runs"][run_id]["status"] = "stopped"
                log.close()
                progress(f"[{run_id}] stopped during task {len(store.task_results(run_id)) + 1}; this run will start over on resume")
                return stopped()
            except BaseException as exc:  # record the failure, then let it propagate
                log.emit("run_failed", error=f"{type(exc).__name__}: {exc}")
                store.finish_run(run_id, "failed", time.time(), llm.usage.to_dict(), error=str(exc))
                manifest["runs"][run_id]["status"] = "failed"
                save_manifest()
                log.close()
                raise

            log.emit("run_finished", usage=llm.usage.to_dict(),
                     solved=sum(r.solved for r in results), tasks=len(results),
                     real_steps=agent.session.real_steps,
                     imagined=getattr(agent, "imagined", 0))
            log.close()
            store.finish_run(run_id, "finished", time.time(), llm.usage.to_dict())
            manifest["runs"][run_id]["status"] = "finished"
            save_manifest()
            progress(f"[{run_id}] finished: {sum(r.solved for r in results)}/{len(results)} solved, "
                     f"{llm.usage.total} tokens in {llm.usage.calls} calls")

    manifest.pop("stopped_at", None)
    manifest["finished_at"] = time.time()
    save_manifest()
    return root
