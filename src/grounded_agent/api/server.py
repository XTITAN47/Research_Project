"""FastAPI app behind the dashboard.

REST endpoints serve finished data from the store and the event logs. A
WebSocket per run tails its event log, so a study started from the dashboard
(or from the command line) can be watched step by step while it runs.
"""

from __future__ import annotations

import asyncio
import json
import re
import threading
import time
import traceback
from dataclasses import replace
from pathlib import Path

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ..agents import ARMS
from ..analysis.report import analyze
from ..config import Settings, StudyConfig, require_api_key
from ..env.world import World
from ..runner.events import read_events
from ..runner.experiment import StopSignal, new_study_id, run_study, study_dir
from ..runner.store import Store

SAFE_ID = re.compile(r"^[A-Za-z0-9_.\-]+$")
FRONTEND_DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"

settings = Settings.from_env()
app = FastAPI(title="Grounded Agent", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# One study at a time: API calls are rate limited per key anyway.
_active: dict[str, object] = {"study_id": None, "thread": None, "error": None, "log": [], "stop": None, "stopped": False}


def _checked(*ids: str) -> None:
    for i in ids:
        if not SAFE_ID.match(i):
            raise HTTPException(400, "invalid id")


def _root(study_id: str) -> Path:
    _checked(study_id)
    root = study_dir(settings, study_id)
    if not (root / "manifest.json").exists():
        raise HTTPException(404, f"no study {study_id}")
    return root


# ------------------------------------------------------------------ studies


@app.get("/api/health")
def health() -> dict:
    # `arms` tells the dashboard which arms it can offer when starting a study.
    return {"ok": True, "provider": settings.provider, "model_primary": settings.model_primary, "model_small": settings.model_small,
            "effort": settings.effort, "arms": sorted(ARMS)}


@app.get("/api/studies")
def list_studies() -> list[dict]:
    if not settings.runs_dir.exists():
        return []
    out = []
    for d in sorted(settings.runs_dir.iterdir(), reverse=True):
        mf = d / "manifest.json"
        if mf.exists():
            m = json.loads(mf.read_text(encoding="utf-8"))
            m["has_results"] = (d / "results.json").exists()
            m["active"] = _active["study_id"] == m["study_id"] and _is_running()
            out.append(m)
    return out


@app.get("/api/studies/{study_id}")
def get_study(study_id: str) -> dict:
    root = _root(study_id)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    store = Store(root / "study.sqlite")
    runs = store.runs()
    for r in runs:
        r["tasks"] = store.task_results(r["run_id"])
    return {**manifest, "runs_detail": runs, "active": _active["study_id"] == study_id and _is_running(),
            "has_results": (root / "results.json").exists()}


class StartRequest(BaseModel):
    study_id: str | None = None         # set to resume that study with its own settings
    config_path: str = "config/experiment.yaml"
    model: str | None = None            # "primary", "small", or a model id
    seeds: list[int] | None = None
    arms: list[str] | None = None


def _is_running() -> bool:
    t = _active["thread"]
    return isinstance(t, threading.Thread) and t.is_alive()


@app.post("/api/studies")
def start_study(req: StartRequest) -> dict:
    if _is_running():
        raise HTTPException(409, f"study {_active['study_id']} is still running")
    require_api_key(settings)
    if req.study_id:
        study_id, cfg, path = _resume_config(req.study_id)
    else:
        study_id, cfg, path = _new_config(req)

    stop = StopSignal()
    _active.update(study_id=study_id, error=None, log=[], stop=stop, stopped=False)

    def work() -> None:
        try:
            run_study(cfg, settings, study_id=study_id, config_path=path, stop=stop,
                      progress=lambda line: _active["log"].append(line))
            if stop.requested():
                _active["stopped"] = True
            root = study_dir(settings, study_id)
            if any(r["status"] == "finished" for r in Store(root / "study.sqlite").runs()):
                analyze(root)
        except BaseException as exc:  # surfaced through /api/active
            _active["error"] = f"{type(exc).__name__}: {exc}"
            _active["log"].append(traceback.format_exc())

    thread = threading.Thread(target=work, name=f"study-{study_id}", daemon=True)
    _active["thread"] = thread
    thread.start()
    # Wait for the manifest so the dashboard can open the new study right away.
    manifest = study_dir(settings, study_id) / "manifest.json"
    for _ in range(50):
        if manifest.exists() or not thread.is_alive():
            break
        time.sleep(0.1)
    return {"study_id": study_id}


def _new_config(req: StartRequest) -> tuple[str, StudyConfig, Path]:
    path = Path(req.config_path)
    if not path.exists():
        raise HTTPException(400, f"config file not found: {req.config_path}")
    cfg = StudyConfig.load(path)
    overrides: dict = {}
    if req.model:
        overrides["model"] = req.model
    if req.seeds:
        overrides["seeds"] = tuple(req.seeds)
    if req.arms:
        overrides["arms"] = _checked_arms(req.arms)
    if overrides:
        cfg = replace(cfg, **overrides)
    return new_study_id(cfg.name), cfg, path


def _resume_config(study_id: str) -> tuple[str, StudyConfig, Path]:
    """Same config, worlds, arms and model as when the study was started."""
    root = _root(study_id)
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    # Every arm has to use the same model, so a study cannot switch providers halfway.
    if manifest.get("provider") and manifest["provider"] != settings.provider:
        raise HTTPException(409, f"{study_id} was run on {manifest['provider']}, but .env now selects "
                                 f"{settings.provider}. Switch LLM_PROVIDER back to resume it.")
    path = root / "config.yaml"
    cfg = replace(StudyConfig.load(path), seeds=tuple(manifest["seeds"]), arms=tuple(manifest["arms"]),
                  model=manifest["model"])
    return study_id, cfg, path


def _checked_arms(requested: list[str]) -> tuple[str, ...]:
    arms = tuple(dict.fromkeys(a.upper() for a in requested))
    if set(arms) - set(ARMS):
        raise HTTPException(400, f"arms must be chosen from {', '.join(sorted(ARMS))}")
    return arms


class StopRequest(BaseModel):
    when: str = "after_run"             # "after_run" or "now"


@app.post("/api/active/stop")
def stop_study(req: StopRequest) -> dict:
    stop = _active["stop"]
    if not _is_running() or not isinstance(stop, StopSignal):
        raise HTTPException(409, "no study is running from this dashboard")
    if req.when == "now":
        stop.now.set()
    elif req.when == "after_run":
        stop.after_run.set()
    else:
        raise HTTPException(400, "when must be 'now' or 'after_run'")
    _active["log"].append("Stop requested: " + ("now" if req.when == "now" else "after the current run"))
    return active()


@app.get("/api/active")
def active() -> dict:
    stop = _active["stop"]
    stopping = None
    if isinstance(stop, StopSignal) and _is_running():
        stopping = "now" if stop.now.is_set() else "after_run" if stop.after_run.is_set() else None
    return {"study_id": _active["study_id"], "running": _is_running(), "error": _active["error"],
            "stopping": stopping, "stopped": _active["stopped"], "log": list(_active["log"])[-200:]}


@app.get("/api/studies/{study_id}/results")
def results(study_id: str) -> dict:
    root = _root(study_id)
    path = root / "results.json"
    if not path.exists():
        try:
            return analyze(root)
        except SystemExit as exc:
            raise HTTPException(409, str(exc)) from exc
    return json.loads(path.read_text(encoding="utf-8"))


@app.post("/api/studies/{study_id}/analyze")
def reanalyze(study_id: str) -> dict:
    try:
        return analyze(_root(study_id))
    except SystemExit as exc:
        raise HTTPException(409, str(exc)) from exc


# --------------------------------------------------------------------- runs


@app.get("/api/studies/{study_id}/runs/{run_id}/events")
def run_events(study_id: str, run_id: str, after: int = 0) -> list[dict]:
    _checked(run_id)
    return read_events(_root(study_id) / "events" / f"{run_id}.jsonl", after=after)


@app.get("/api/studies/{study_id}/runs/{run_id}/skills")
def run_skills(study_id: str, run_id: str) -> list[dict]:
    _checked(run_id)
    return Store(_root(study_id) / "study.sqlite").skills(run_id)


@app.get("/api/studies/{study_id}/runs/{run_id}/self-model")
def run_self_model(study_id: str, run_id: str) -> list[dict]:
    _checked(run_id)
    return Store(_root(study_id) / "study.sqlite").self_model_history(run_id)


@app.websocket("/api/studies/{study_id}/runs/{run_id}/live")
async def live(ws: WebSocket, study_id: str, run_id: str, after: int = 0) -> None:
    if not (SAFE_ID.match(study_id) and SAFE_ID.match(run_id)):
        await ws.close(code=1008)
        return
    await ws.accept()
    path = study_dir(settings, study_id) / "events" / f"{run_id}.jsonl"
    last = after  # the dashboard loads history over REST, then streams from here
    try:
        while True:
            events = read_events(path, after=last)
            for ev in events:
                await ws.send_json(ev)
                last = ev["seq"]
                if ev["kind"] in ("run_finished", "run_failed"):
                    await ws.close()
                    return
            await asyncio.sleep(0.5)
    except WebSocketDisconnect:
        return


# ------------------------------------------------------------------- worlds


@app.get("/api/worlds/{seed}")
def world(seed: int, study_id: str | None = None) -> dict:
    """The full world, hidden rules included. For inspection, never for agents."""
    if study_id:
        cfg = StudyConfig.load(_root(study_id) / "config.yaml")
        w = World(seed, cfg.world, cfg.curriculum)
    else:
        w = World(seed)
    return w.describe()


# ----------------------------------------------------------------- frontend

if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        return FileResponse(FRONTEND_DIST / "index.html")
