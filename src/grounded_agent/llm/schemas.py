"""Shapes the model must answer in. Anthropic enforces these through
structured outputs; for other providers the client validates every reply
against them, so a reply either parses or the call fails loudly.

Numbers are plain floats here because schema-level bounds are not enforced
by the API; callers clamp probabilities into [0, 1] themselves.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, ValidationInfo, field_validator


def _require_nonempty(v: list, info: ValidationInfo, name: str) -> list:
    # Only enforced when the client asks (non-Anthropic providers, whose replies
    # are not schema-enforced and sometimes come back with an empty list). An
    # empty list then counts as malformed and is sent back for repair.
    if not v and (info.context or {}).get("require_nonempty"):
        raise ValueError(f"{name} must not be empty")
    return v


class PlanStep(BaseModel):
    op: Literal["fuse", "heat"]
    inputs: list[str] = Field(description="Item names, or 'step N' to use the product of an earlier step")

    @field_validator("op", mode="before")
    @classmethod
    def _lower_op(cls, v: object) -> object:
        # Smaller open models often write "Fuse" or "HEAT".
        return v.strip().lower() if isinstance(v, str) else v


class Plan(BaseModel):
    """Arms A and B: a full plan written without touching the world."""

    reasoning: str
    steps: list[PlanStep]
    final_item_claim: str = Field(description="What you expect the last step to produce")
    confidence: float = Field(description="Probability, 0 to 1, that the plan makes the target")

    @field_validator("steps")
    @classmethod
    def _not_empty(cls, v: list, info: ValidationInfo) -> list:
        return _require_nonempty(v, info, "steps")


def clamp01(x: float) -> float:
    try:
        return min(1.0, max(0.0, float(x)))
    except (TypeError, ValueError):
        return 0.5
