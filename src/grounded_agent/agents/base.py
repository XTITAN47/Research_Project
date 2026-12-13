"""Shared run loop: walk the curriculum, time each task, record the results."""

from __future__ import annotations

import random
from dataclasses import dataclass

from ..config import AgentConfig
from ..env.curriculum import Task
from ..env.session import EnvSession, Observation
from ..env.world import World
from ..llm.client import LLMClient
from ..runner.events import EventLog


@dataclass
class TaskResult:
    task_index: int
    family: str
    held_out: bool
    solved: bool
    real_steps: int
    claimed_solved: bool         # what the agent told the user
    claim_confidence: float | None
    tokens: int
    calls: int

    def to_dict(self) -> dict:
        return dict(self.__dict__)


class Arm:
    name = "?"

    def __init__(self, world: World, cfg: AgentConfig, llm: LLMClient, log: EventLog):
        self.world = world
        self.cfg = cfg
        self.llm = llm
        self.log = log
        self.session = EnvSession(world)
        # Shortlists are sampled; seed them per world and arm so runs repeat.
        self.rng = random.Random(world.seed * 1009 + ord(self.name))
        self.verbal_forecasts: list[dict] = []   # (p, outcome) pairs for arms without a self-model

    # Subclasses fill these in.
    def solve(self, task: Task) -> tuple[bool, int, bool, float | None]:
        """Return (solved, real_steps, claimed_solved, claim_confidence)."""
        raise NotImplementedError

    def after_task(self, task: Task, solved: bool) -> None:
        pass

    def run(self, on_result=None) -> list[TaskResult]:
        results = []
        for task in self.world.tasks:
            target = self.world.items[task.target_id]
            self.log.emit("task_started", task=task.to_dict(self.world), target=target.to_dict())
            before_tokens, before_calls = self.llm.usage.total, self.llm.usage.calls
            solved, steps, claimed, confidence = self.solve(task)
            self.after_task(task, solved)
            result = TaskResult(
                task_index=task.index,
                family=task.family,
                held_out=task.held_out,
                solved=solved,
                real_steps=steps,
                claimed_solved=claimed,
                claim_confidence=confidence,
                tokens=self.llm.usage.total - before_tokens,
                calls=self.llm.usage.calls - before_calls,
            )
            self.log.emit("task_finished", result=result.to_dict())
            results.append(result)
            if on_result is not None:
                on_result(result, self)
        return results

    # Helpers used by more than one arm.

    def emit_action(self, task: Task, step: int, obs: Observation, forecast: dict | None, extra: dict | None = None) -> None:
        self.log.emit(
            "action",
            task_index=task.index,
            step=step,
            total_steps=self.session.real_steps,
            observation=obs.to_dict(),
            hit=obs.success and obs.product.id == task.target_id,
            forecast=forecast,
            **(extra or {}),
        )
