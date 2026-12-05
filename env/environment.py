"""Gym-like wrapper around a World.

One episode = one goal. The inventory starts as the base items and is reset
for every episode, so anything learned across episodes has to live in the
agent (skill library, self-model), not in the inventory.

step() returns (observation, success, info). The observation shows the
inventory as {item: kind}; kinds are visible, recipes are not. Every step costs one unit of
budget, including invalid and failed combinations.
"""
import json
import os
import re

from env.world import generate_world


def parse_action(action):
    """Accept ('a', 'b'), ['a', 'b'], 'a + b', 'combine a b' or 'a, b'.
    Returns a tuple of two lowercase names or None if it can't be read."""
    if isinstance(action, (tuple, list)):
        if len(action) != 2:
            return None
        return tuple(str(x).strip().lower() for x in action)
    if not isinstance(action, str):
        return None
    text = action.strip().lower()
    text = re.sub(r"^combine\s+", "", text)
    parts = [p for p in re.split(r"\s*\+\s*|\s*,\s*|\s+and\s+|\s+", text) if p]
    if len(parts) != 2:
        return None
    return parts[0], parts[1]


class CraftingEnv:
    def __init__(self, world, max_steps=30, log_path=None):
        self.world = world
        self.max_steps = max_steps
        self.log_path = log_path
        self.goal = None
        self.inventory = set()
        self.steps = 0
        self.done = True
        self.episode_id = None

    @classmethod
    def from_seed(cls, seed, config=None, **kwargs):
        return cls(generate_world(seed, config), **kwargs)

    def reset(self, goal, episode_id=None):
        if goal not in self.world.depth:
            raise ValueError(f"unknown goal item: {goal}")
        self.goal = goal
        self.inventory = set(self.world.base)
        self.steps = 0
        self.done = False
        self.episode_id = episode_id
        self._log({"event": "reset", "goal": goal, "max_steps": self.max_steps})
        return self._obs(result=None, new=False)

    def step(self, action):
        if self.done:
            raise RuntimeError("episode is over, call reset()")
        self.steps += 1
        pair = parse_action(action)
        result, new, valid, reason = None, False, True, ""
        if pair is None:
            valid, reason = False, "could not parse action"
        else:
            missing = [x for x in pair if x not in self.inventory]
            if missing:
                valid, reason = False, "not in inventory: " + ", ".join(missing)
            elif pair[0] == pair[1]:
                valid, reason = False, "need two different items"
            else:
                result = self.world.combine(*pair)
                if result is None:
                    reason = "nothing happened"
                elif result in self.inventory:
                    reason = "already have it"
                else:
                    new = True
                    self.inventory.add(result)

        success = self.verify()
        timeout = not success and self.steps >= self.max_steps
        self.done = success or timeout
        info = {
            "step": self.steps,
            "steps_left": self.max_steps - self.steps,
            "valid": valid,
            "reason": reason,
            "timeout": timeout,
        }
        self._log({
            "event": "step", "t": self.steps, "action": list(pair) if pair else str(action),
            "result": result, "new": new, "valid": valid, "reason": reason,
            "success": success, "done": self.done,
        })
        return self._obs(result, new), success, info

    def verify(self, goal=None):
        """True if the goal (default: current goal) is in the inventory."""
        return (goal or self.goal) in self.inventory

    def _obs(self, result, new):
        return {
            "result": result,
            "result_kind": self.world.kinds.get(result),
            "new": new,
            "inventory": {x: self.world.kinds[x] for x in sorted(self.inventory)},
        }

    def _log(self, record):
        if not self.log_path:
            return
        record = {"world_seed": self.world.seed, "episode": self.episode_id, **record}
        folder = os.path.dirname(self.log_path)
        if folder:
            os.makedirs(folder, exist_ok=True)
        with open(self.log_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")
