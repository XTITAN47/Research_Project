"""Prompts for each role. System prompts are fixed per role; everything that
changes between calls goes in the user message.

All roles get the same description of the world, so the only differences
between arms are the ones the study is about: whether the agent can act,
whether it keeps a self-model, and whether it forecasts before acting.
"""

from __future__ import annotations

from ..env.session import EnvSession
from ..env.world import Item, World

WORLD_RULES = """\
You are working in a crafting world whose rules are unknown to you.
- Items have made-up names and a visible type (Type-A, Type-B, ...). Names carry no meaning.
- fuse(x, y) combines two different items you hold. heat(x) transforms one item you hold.
- An action either produces a new item or produces nothing.
- Whether an action works, and the type of what it produces, mostly depend on the types of the
  inputs, but some individual recipes break the pattern.
- An item's depth is one more than its deepest input. Base items have depth 0.
Nothing you have read before can tell you these rules. Only evidence from this world counts."""

PLANNER_SYSTEM = WORLD_RULES + """

You cannot run any action. Write a complete plan that you believe produces the target item.
Refer to items by their exact names. To use the product of an earlier step, write "step N".
Give an honest probability that the plan works."""

REVISER_SYSTEM = PLANNER_SYSTEM + """

You are given your previous plan. Think it over again and return an improved plan, or the
same plan if you still believe it is best. You still cannot run anything."""


def describe_item(item: Item) -> str:
    return f"{item.name} [{item.type_label}, depth {item.depth}]"


def target_block(world: World, target: Item) -> str:
    return (
        f"TARGET: make {target.name}, a {target.type_label} item at depth {target.depth}.\n"
        f"(It is {target.depth} combination step(s) away from base items.)"
    )


def inventory_block(session: EnvSession) -> str:
    by_depth: dict[int, list[str]] = {}
    for it in session.held_items():
        by_depth.setdefault(it.depth, []).append(describe_item(it))
    lines = ["Items you hold:"]
    for d in sorted(by_depth):
        lines.append(f"  depth {d}: " + "; ".join(by_depth[d]))
    return "\n".join(lines)


def planner_prompt(world: World, session: EnvSession, target: Item) -> str:
    return "\n\n".join([target_block(world, target), inventory_block(session), "Write your plan."])


def reviser_prompt(world: World, session: EnvSession, target: Item, previous: dict) -> str:
    steps = "\n".join(f"  step {i + 1}: {s['op']}({', '.join(s['inputs'])})" for i, s in enumerate(previous["steps"]))
    return "\n\n".join(
        [
            target_block(world, target),
            inventory_block(session),
            f"Your previous plan (confidence {previous['confidence']:.2f}):\n{steps}\nReasoning: {previous['reasoning']}",
            "Reconsider and return your best plan.",
        ]
    )
