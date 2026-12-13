"""The experimental arms in this part of the project.

    A  plain model: plans each task blind, no feedback
    B  A plus extra reasoning, given a fixed token budget per task

Arms C (acts in the world, keeps a skill library) and D (adds the
self-model, forecasting and the gate) are added in the next part.
ARMS is the single list of what can be run; the config loader, the runner
and the dashboard all read it.
"""

from .blind import ArmA, ArmB

ARMS = {"A": ArmA, "B": ArmB}

__all__ = ["ARMS", "ArmA", "ArmB"]
