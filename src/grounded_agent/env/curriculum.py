"""The task list for one world.

Tasks are built by running the world's own rules, so every task is known to
be solvable. Families get harder in order:

    fuse / heat  - one step from the base items (depth 1)
    build        - one step on top of an earlier target (depth 2)
    compose      - fuse two earlier targets together; held out from training

The compose family is the test of compositional generalization: each part
was learned separately, but the two were never combined before.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import TYPE_CHECKING

from ..config import CurriculumConfig

if TYPE_CHECKING:
    from .world import World

FAMILIES = ("fuse", "heat", "build", "compose")


@dataclass(frozen=True)
class Task:
    index: int
    target_id: str
    family: str
    held_out: bool

    def to_dict(self, world: "World | None" = None) -> dict:
        out = {"index": self.index, "target_id": self.target_id, "family": self.family, "held_out": self.held_out}
        if world is not None:
            target = world.items[self.target_id]
            out.update(target_name=target.name, target_type=target.type_label, depth=target.depth)
        return out


def build_curriculum(world: "World", cfg: CurriculumConfig) -> list[Task]:
    rng = random.Random(world.seed * 31 + 1)
    base = world.base_ids
    used: set[str] = set()
    tasks: list[Task] = []

    def add(item_id: str, family: str, held_out: bool) -> None:
        used.add(item_id)
        tasks.append(Task(index=len(tasks), target_id=item_id, family=family, held_out=held_out))

    # Depth 1: one fuse or heat away from the base items.
    attempts = 0
    while sum(t.family in ("fuse", "heat") for t in tasks) < cfg.depth1_tasks and attempts < 2000:
        attempts += 1
        a = rng.choice(base)
        if rng.random() < 0.3:
            item = world.resolve("heat", (a,))
            family = "heat"
        else:
            b = rng.choice(base)
            if a == b:
                continue
            item = world.resolve("fuse", (a, b))
            family = "fuse"
        if item is not None and item.id not in used:
            add(item.id, family, held_out=False)
    depth1 = [t.target_id for t in tasks]
    if not depth1:
        raise RuntimeError(f"World {world.seed} produced no depth-1 items; try another seed.")

    # Build: one step on top of an earlier target.
    built, attempts = 0, 0
    while built < cfg.build_tasks and attempts < 4000:
        attempts += 1
        x = rng.choice(depth1)
        if rng.random() < 0.25:
            item = world.resolve("heat", (x,))
        else:
            item = world.resolve("fuse", (x, rng.choice(base)))
        if item is not None and item.id not in used and item.depth == 2:
            add(item.id, "build", held_out=False)
            built += 1

    # Compose (held out): two earlier targets fused together.
    composed, attempts = 0, 0
    while composed < cfg.compose_tasks and attempts < 4000:
        attempts += 1
        x, y = rng.choice(depth1), rng.choice(depth1)
        if x == y:
            continue
        item = world.resolve("fuse", (x, y))
        if item is not None and item.id not in used:
            add(item.id, "compose", held_out=True)
            composed += 1

    return tasks
