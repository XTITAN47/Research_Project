"""World generation and the rules that decide what every action produces.

A world has a handful of base items, each with a visible type. Whether two
items fuse, whether an item reacts to heat, and the type of whatever comes
out are decided by a table that works at the level of types. A fixed share
of individual recipes break that table, so the rules can be learned but never
perfectly. Nothing about the table is shown to the agent.

Every outcome is a pure function of (seed, recipe), so the same action always
gives the same result and two agents in the same world see the same rules.
"""

from __future__ import annotations

import hashlib
import random
from dataclasses import dataclass
from typing import Literal

from ..config import CurriculumConfig, WorldConfig
from .names import make_name, stable_hash

Op = Literal["fuse", "heat"]

# Neutral labels on purpose: words like "metal" or "gem" would leak hints.
TYPE_LABELS = ("Type-A", "Type-B", "Type-C", "Type-D", "Type-E", "Type-F")


@dataclass(frozen=True)
class Item:
    id: str
    name: str
    type: int
    depth: int
    recipe: tuple[str, tuple[str, ...]] | None = None  # (op, input ids); None for base items

    @property
    def type_label(self) -> str:
        return TYPE_LABELS[self.type]

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "type": self.type,
            "type_label": self.type_label,
            "depth": self.depth,
            "recipe": None if self.recipe is None else {"op": self.recipe[0], "inputs": list(self.recipe[1])},
        }


def recipe_key(op: str, inputs: tuple[str, ...] | list[str]) -> str:
    """Canonical key for an action. Fusing is order-free, so inputs are sorted."""
    ids = tuple(sorted(inputs)) if op == "fuse" else tuple(inputs)
    return f"{op}:{','.join(ids)}"


class World:
    def __init__(self, seed: int, config: WorldConfig | None = None, curriculum: CurriculumConfig | None = None):
        from .curriculum import build_curriculum  # local import to avoid a cycle

        self.seed = seed
        self.config = config or WorldConfig()
        if not 2 <= self.config.n_types <= len(TYPE_LABELS):
            raise ValueError(f"n_types must be between 2 and {len(TYPE_LABELS)}")
        rng = random.Random(seed * 9973 + 7)
        n = self.config.n_types

        # Type-level rule table. fuse_rule[(i, j)] with i <= j.
        self.fuse_works: dict[tuple[int, int], bool] = {}
        self.fuse_result: dict[tuple[int, int], int] = {}
        for i in range(n):
            for j in range(i, n):
                self.fuse_works[(i, j)] = rng.random() < self.config.p_fuse_works
                self.fuse_result[(i, j)] = rng.randrange(n)
        self.heat_works = [rng.random() < self.config.p_heat_works for _ in range(n)]
        self.heat_result = [rng.randrange(n) for _ in range(n)]

        self.items: dict[str, Item] = {}
        self._names: set[str] = set()
        self._outcomes: dict[str, str | None] = {}

        for k in range(self.config.n_base_items):
            item = Item(
                id=f"b{k:02d}",
                name=self._unique_name(stable_hash(seed, "base", k)),
                type=k % n,
                depth=0,
            )
            self.items[item.id] = item

        self.tasks = build_curriculum(self, curriculum or CurriculumConfig())

    # ------------------------------------------------------------------ rules

    @property
    def base_ids(self) -> list[str]:
        return [i for i in self.items if i.startswith("b")]

    def result_depth(self, op: str, inputs: tuple[str, ...] | list[str]) -> int:
        return max(self.items[i].depth for i in inputs) + 1

    def is_well_formed(self, op: str, inputs: tuple[str, ...] | list[str]) -> bool:
        if op == "fuse":
            ok_shape = len(inputs) == 2 and inputs[0] != inputs[1]
        elif op == "heat":
            ok_shape = len(inputs) == 1
        else:
            return False
        if not ok_shape or any(i not in self.items for i in inputs):
            return False
        return self.result_depth(op, inputs) <= self.config.max_depth

    def resolve(self, op: str, inputs: tuple[str, ...] | list[str]) -> Item | None:
        """Ground truth for one action: the item it makes, or None."""
        if not self.is_well_formed(op, inputs):
            return None
        key = recipe_key(op, inputs)
        if key in self._outcomes:
            out = self._outcomes[key]
            return None if out is None else self.items[out]

        local = random.Random(stable_hash(self.seed, key))
        parts = [self.items[i] for i in (sorted(inputs) if op == "fuse" else inputs)]
        if op == "fuse":
            pair = tuple(sorted((parts[0].type, parts[1].type)))
            works, out_type = self.fuse_works[pair], self.fuse_result[pair]
        else:
            works, out_type = self.heat_works[parts[0].type], self.heat_result[parts[0].type]

        if local.random() < self.config.exception_rate:
            works = not works
        if local.random() < self.config.type_noise:
            out_type = local.randrange(self.config.n_types)

        if not works:
            self._outcomes[key] = None
            return None

        item_id = "i" + hashlib.sha1(f"{self.seed}|{key}".encode()).hexdigest()[:10]
        item = Item(
            id=item_id,
            name=self._unique_name(stable_hash(self.seed, key)),
            type=out_type,
            depth=self.result_depth(op, inputs),
            recipe=(op, tuple(sorted(inputs)) if op == "fuse" else tuple(inputs)),
        )
        self.items[item_id] = item
        self._outcomes[key] = item_id
        return item

    def _unique_name(self, h: int) -> str:
        name = make_name(h)
        while name in self._names:
            h = stable_hash(h, "again")
            name = make_name(h, syllables=3)
        self._names.add(name)
        return name

    # ------------------------------------------------------------- inspection

    def rule_table(self) -> dict:
        """The hidden rules, for the dashboard's 'reveal' view and the report."""
        n = self.config.n_types
        return {
            "types": list(TYPE_LABELS[:n]),
            "fuse": [
                {
                    "a": i,
                    "b": j,
                    "works": self.fuse_works[(min(i, j), max(i, j))],
                    "result": self.fuse_result[(min(i, j), max(i, j))],
                }
                for i in range(n)
                for j in range(n)
            ],
            "heat": [{"a": i, "works": self.heat_works[i], "result": self.heat_result[i]} for i in range(n)],
            "exception_rate": self.config.exception_rate,
            "type_noise": self.config.type_noise,
        }

    def describe(self) -> dict:
        return {
            "seed": self.seed,
            "config": self.config.__dict__,
            "base_items": [self.items[i].to_dict() for i in self.base_ids],
            "tasks": [t.to_dict(self) for t in self.tasks],
            "rules": self.rule_table(),
        }
