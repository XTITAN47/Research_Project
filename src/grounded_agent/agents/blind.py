"""Arms A and B: the model never touches the world.

Each task starts from base items only (these arms keep no memory). The model
writes a plan; the verifier runs it once and never reports back. Whatever the
plan makes is the agent's answer, stated with the model's own confidence, so
an unsuccessful plan is a false claim, not an admitted failure.

Arm B gets more thinking: it keeps revising its plan, without any feedback,
until it has used as many tokens as Arm D spent per task in the same world.
"""

from __future__ import annotations

import re

from ..config import AgentConfig
from ..env.curriculum import Task
from ..env.session import InvalidAction
from ..llm import prompts
from ..llm.client import LLMClient, LLMError
from ..llm.schemas import Plan, clamp01
from ..runner.events import EventLog
from .base import Arm

STEP_REF = re.compile(r"^\s*step\s*(\d+)\s*$", re.IGNORECASE)


class ArmA(Arm):
    name = "A"

    def make_plan(self, task: Task) -> Plan:
        target = self.world.items[task.target_id]
        plan, _ = self.llm.ask(
            role="planner",
            system=prompts.PLANNER_SYSTEM,
            prompt=prompts.planner_prompt(self.world, self.session, target),
            schema=Plan,
        )
        return plan

    def solve(self, task: Task):
        self.session.reset_inventory()
        try:
            plan = self.make_plan(task)
        except LLMError as exc:
            if exc.fatal:
                raise
            # No plan means no answer; that is a failure, not a claim.
            self.log.emit("error", task_index=task.index, where="planner", message=str(exc))
            return False, 0, False, None
        solved, steps = self.execute_plan(task, plan)
        confidence = clamp01(plan.confidence)
        self.verbal_forecasts.append({"p": confidence, "y": int(solved), "task_index": task.index})
        return solved, steps, True, confidence

    def execute_plan(self, task: Task, plan: Plan) -> tuple[bool, int]:
        """Run the plan as written. Stops at the first step that cannot run or makes nothing."""
        steps_before = self.session.real_steps
        products: list[str | None] = []
        trace = []
        for n, step in enumerate(plan.steps, start=1):
            ids, problem = [], None
            for ref in step.inputs:
                m = STEP_REF.match(ref)
                if m:
                    k = int(m.group(1))
                    if 1 <= k <= len(products) and products[k - 1]:
                        ids.append(products[k - 1])
                    else:
                        problem = f"'{ref}' does not refer to an earlier successful step"
                else:
                    item = self.session.find_by_name(ref)
                    if item is None:
                        problem = f"'{ref}' is not an item the plan could hold at this point"
                    else:
                        ids.append(item.id)
            if problem is None:
                try:
                    obs = self.session.execute(step.op, tuple(ids))
                    products.append(obs.product.id if obs.success else None)
                    trace.append({"step": n, **obs.to_dict()})
                    if not obs.success:
                        problem = "made nothing"
                except InvalidAction as exc:
                    problem = str(exc)
            if problem is not None:
                trace.append({"step": n, "op": step.op, "inputs": step.inputs, "problem": problem})
                break
        solved = self.session.has(task.target_id)
        self.log.emit(
            "plan_executed",
            task_index=task.index,
            plan=plan.model_dump(),
            trace=trace,
            solved=solved,
        )
        return solved, self.session.real_steps - steps_before


class ArmB(ArmA):
    name = "B"

    def __init__(self, world, cfg: AgentConfig, llm: LLMClient, log: EventLog, token_budget: int, max_revisions: int):
        super().__init__(world, cfg, llm, log)
        self.token_budget = token_budget
        self.max_revisions = max_revisions

    def make_plan(self, task: Task) -> Plan:
        target = self.world.items[task.target_id]
        start = self.llm.usage.total
        plan = super().make_plan(task)
        revisions = 0
        while self.llm.usage.total - start < self.token_budget and revisions < self.max_revisions:
            revisions += 1
            plan, _ = self.llm.ask(
                role="reviser",
                system=prompts.REVISER_SYSTEM,
                prompt=prompts.reviser_prompt(
                    self.world, self.session, target, {**plan.model_dump(), "steps": [s.model_dump() for s in plan.steps]}
                ),
                schema=Plan,
            )
        self.log.emit(
            "compute_matched",
            task_index=task.index,
            revisions=revisions,
            tokens_used=self.llm.usage.total - start,
            token_budget=self.token_budget,
        )
        return plan
