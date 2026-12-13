"""SQLite store for runs, per-task results, skills and self-model versions.

The event log is the raw record; this database is an index over it that
makes the dashboard and the analysis quick to query.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    run_id      TEXT PRIMARY KEY,
    study       TEXT NOT NULL,
    seed        INTEGER NOT NULL,
    arm         TEXT NOT NULL,
    model       TEXT NOT NULL,
    status      TEXT NOT NULL,
    started_at  REAL,
    finished_at REAL,
    usage       TEXT,
    error       TEXT
);
CREATE TABLE IF NOT EXISTS task_results (
    run_id           TEXT NOT NULL,
    task_index       INTEGER NOT NULL,
    family           TEXT NOT NULL,
    held_out         INTEGER NOT NULL,
    solved           INTEGER NOT NULL,
    real_steps       INTEGER NOT NULL,
    claimed_solved   INTEGER NOT NULL,
    claim_confidence REAL,
    tokens           INTEGER NOT NULL,
    calls            INTEGER NOT NULL,
    PRIMARY KEY (run_id, task_index)
);
CREATE TABLE IF NOT EXISTS skills (
    run_id  TEXT NOT NULL,
    item_id TEXT NOT NULL,
    data    TEXT NOT NULL,
    PRIMARY KEY (run_id, item_id)
);
CREATE TABLE IF NOT EXISTS self_model (
    run_id     TEXT NOT NULL,
    task_index INTEGER NOT NULL,
    version    INTEGER NOT NULL,
    data       TEXT NOT NULL,
    PRIMARY KEY (run_id, task_index)
);
"""


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        self._db.commit()

    def _write(self, sql: str, args: tuple) -> None:
        with self._lock:
            self._db.execute(sql, args)
            self._db.commit()

    def start_run(self, run_id: str, study: str, seed: int, arm: str, model: str, started_at: float) -> None:
        # A run that was stopped or crashed starts over from task 1, so rows
        # left by the earlier attempt would mix two attempts in one run.
        with self._lock:
            for table in ("task_results", "skills", "self_model"):
                self._db.execute(f"DELETE FROM {table} WHERE run_id=?", (run_id,))
            self._db.execute(
                "INSERT OR REPLACE INTO runs (run_id, study, seed, arm, model, status, started_at) VALUES (?,?,?,?,?,?,?)",
                (run_id, study, seed, arm, model, "running", started_at),
            )
            self._db.commit()

    def finish_run(self, run_id: str, status: str, finished_at: float, usage: dict, error: str | None = None) -> None:
        self._write(
            "UPDATE runs SET status=?, finished_at=?, usage=?, error=? WHERE run_id=?",
            (status, finished_at, json.dumps(usage), error, run_id),
        )

    def save_task(self, run_id: str, r: dict) -> None:
        self._write(
            "INSERT OR REPLACE INTO task_results VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                run_id, r["task_index"], r["family"], int(r["held_out"]), int(r["solved"]), r["real_steps"],
                int(r["claimed_solved"]), r["claim_confidence"], r["tokens"], r["calls"],
            ),
        )

    def save_skill(self, run_id: str, skill: dict) -> None:
        self._write("INSERT OR REPLACE INTO skills VALUES (?,?,?)", (run_id, skill["item_id"], json.dumps(skill)))

    def save_self_model(self, run_id: str, task_index: int, snapshot: dict) -> None:
        self._write(
            "INSERT OR REPLACE INTO self_model VALUES (?,?,?,?)",
            (run_id, task_index, snapshot["version"], json.dumps(snapshot)),
        )

    # ------------------------------------------------------------- queries

    def runs(self) -> list[dict]:
        with self._lock:
            rows = self._db.execute("SELECT * FROM runs ORDER BY seed, started_at").fetchall()
        return [_row(r) for r in rows]

    def task_results(self, run_id: str | None = None) -> list[dict]:
        with self._lock:
            if run_id:
                rows = self._db.execute("SELECT * FROM task_results WHERE run_id=? ORDER BY task_index", (run_id,)).fetchall()
            else:
                rows = self._db.execute("SELECT * FROM task_results ORDER BY run_id, task_index").fetchall()
        return [dict(r) for r in rows]

    def skills(self, run_id: str) -> list[dict]:
        with self._lock:
            rows = self._db.execute("SELECT data FROM skills WHERE run_id=?", (run_id,)).fetchall()
        return [json.loads(r["data"]) for r in rows]

    def self_model_history(self, run_id: str) -> list[dict]:
        with self._lock:
            rows = self._db.execute("SELECT task_index, data FROM self_model WHERE run_id=? ORDER BY task_index", (run_id,)).fetchall()
        return [{"task_index": r["task_index"], **json.loads(r["data"])} for r in rows]


def _row(r: sqlite3.Row) -> dict:
    d = dict(r)
    if d.get("usage"):
        d["usage"] = json.loads(d["usage"])
    return d
