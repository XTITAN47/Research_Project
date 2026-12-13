"""Append-only event log, one JSON object per line.

Every number in the final report is computed from these files, and the
dashboard streams them live, so the log is the single source of truth.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any


class EventLog:
    def __init__(self, path: Path, run_id: str):
        self.path = path
        self.run_id = run_id
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._seq = 0
        self._lock = threading.Lock()
        self._fh = self.path.open("a", encoding="utf-8")

    def emit(self, kind: str, **payload: Any) -> dict:
        with self._lock:
            self._seq += 1
            event = {"run_id": self.run_id, "seq": self._seq, "ts": round(time.time(), 3), "kind": kind, **payload}
            self._fh.write(json.dumps(event, default=_jsonable, ensure_ascii=False) + "\n")
            self._fh.flush()
            return event

    def close(self) -> None:
        with self._lock:
            if not self._fh.closed:
                self._fh.close()


def _jsonable(obj: Any) -> Any:
    if hasattr(obj, "to_dict"):
        return obj.to_dict()
    if isinstance(obj, (set, tuple)):
        return list(obj)
    raise TypeError(f"cannot serialise {type(obj).__name__}")


def read_events(path: Path, after: int = 0) -> list[dict]:
    """Events with seq > after. Tolerates a half-written last line during a live run."""
    if not path.exists():
        return []
    out = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                ev = json.loads(line)
            except json.JSONDecodeError:
                break
            if ev.get("seq", 0) > after:
                out.append(ev)
    return out
