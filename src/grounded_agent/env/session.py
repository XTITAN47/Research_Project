"""One agent's view of a world: its inventory, what it has tried, and a
step counter. This is the only way an agent touches the world, which keeps
the rule table out of reach and makes every result come from the verifier.
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from .world import Item, World, recipe_key


class InvalidAction(ValueError):
    """The action names items the agent does not hold, or breaks the rules of form."""


@dataclass(frozen=True)
class Observation:
    op: str
    inputs: tuple[str, ...]
    product: Item | None
    is_new: bool

    @property
    def success(self) -> bool:
        return self.product is not None

    def to_dict(self) -> dict:
        return {
            "op": self.op,
            "inputs": list(self.inputs),
            "success": self.success,
            "is_new": self.is_new,
            "product": None if self.product is None else self.product.to_dict(),
        }


@dataclass(frozen=True)
class Candidate:
    """An untried, well-formed action that would produce an item of the wanted depth."""

    op: str
    inputs: tuple[str, ...]

    @property
    def key(self) -> str:
        return recipe_key(self.op, self.inputs)


class EnvSession:
    def __init__(self, world: World):
        self.world = world
        self.inventory: list[str] = []
        self._held: set[str] = set()
        self.tried: set[str] = set()
        self.real_steps = 0
        self.reset_inventory()

    # ----------------------------------------------------------- inventory

    def reset_inventory(self) -> None:
        """Back to the base items only. Used by the arms that keep no memory."""
        self.inventory = list(self.world.base_ids)
        self._held = set(self.inventory)
        self.tried = set()

    def has(self, item_id: str) -> bool:
        return item_id in self._held

    def held_items(self) -> list[Item]:
        return [self.world.items[i] for i in self.inventory]

    def find_by_name(self, name: str) -> Item | None:
        name = name.strip().lower()
        for item_id in self.inventory:
            item = self.world.items[item_id]
            if item.name == name:
                return item
        return None

    # -------------------------------------------------------------- acting

    def execute(self, op: str, inputs: tuple[str, ...] | list[str]) -> Observation:
        """Spend one real step. The result comes from the world, never the agent."""
        inputs = tuple(inputs)
        if op not in ("fuse", "heat"):
            raise InvalidAction(f"unknown operation {op!r}")
        missing = [i for i in inputs if not self.has(i)]
        if missing:
            raise InvalidAction(f"not in inventory: {missing}")
        if not self.world.is_well_formed(op, inputs):
            raise InvalidAction(f"{op} with {len(inputs)} input(s) is not allowed here")

        self.real_steps += 1
        self.tried.add(recipe_key(op, inputs))
        product = self.world.resolve(op, inputs)
        is_new = product is not None and not self.has(product.id)
        if is_new:
            self.inventory.append(product.id)
            self._held.add(product.id)
        return Observation(op=op, inputs=inputs, product=product, is_new=is_new)

    # ---------------------------------------------------------- candidates

    def candidates(self, target_depth: int, exclude: set[str] | None = None) -> list[Candidate]:
        """Every untried action whose product would sit at target_depth."""
        exclude = exclude or set()
        items = self.held_items()
        by_depth: dict[int, list[Item]] = {}
        for it in items:
            by_depth.setdefault(it.depth, []).append(it)
        out: list[Candidate] = []

        for a in by_depth.get(target_depth - 1, []):
            key = recipe_key("heat", (a.id,))
            if key not in self.tried and key not in exclude:
                out.append(Candidate("heat", (a.id,)))
            # Fuse with anything at the same depth or below; avoid listing pairs twice.
            for b in items:
                if b.id == a.id or b.depth > target_depth - 1:
                    continue
                if b.depth == target_depth - 1 and b.id < a.id:
                    continue
                key = recipe_key("fuse", (a.id, b.id))
                if key not in self.tried and key not in exclude:
                    out.append(Candidate("fuse", tuple(sorted((a.id, b.id)))))
        return out

    def shortlist(self, target_depth: int, size: int, rng: random.Random, exclude: set[str] | None = None) -> list[Candidate]:
        """A spread-out sample of candidates, so the prompt stays a sane length.

        Candidates are grouped by the types involved and drawn round-robin from
        the groups, which keeps rare type combinations from being crowded out.
        """
        pool = self.candidates(target_depth, exclude)
        if len(pool) <= size:
            return pool
        groups: dict[tuple, list[Candidate]] = {}
        for c in pool:
            sig = (c.op,) + tuple(sorted(self.world.items[i].type for i in c.inputs))
            groups.setdefault(sig, []).append(c)
        for g in groups.values():
            rng.shuffle(g)
        order = list(groups)
        rng.shuffle(order)
        picked: list[Candidate] = []
        while len(picked) < size:
            progressed = False
            for sig in order:
                if groups[sig] and len(picked) < size:
                    picked.append(groups[sig].pop())
                    progressed = True
            if not progressed:
                break
        return picked
