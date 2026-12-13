"""Statistics used in the paper: paired bootstrap intervals, the Wilcoxon
signed-rank test, and Holm's correction across the primary hypotheses."""

from __future__ import annotations

import math

import numpy as np
from scipy import stats


def bootstrap_ci(values: list[float], n_boot: int = 10_000, level: float = 0.95, seed: int = 2024) -> tuple[float, float]:
    """Percentile interval for the mean, resampling the paired differences."""
    arr = np.asarray(values, dtype=float)
    if arr.size == 0:
        return (math.nan, math.nan)
    rng = np.random.default_rng(seed)
    means = rng.choice(arr, size=(n_boot, arr.size), replace=True).mean(axis=1)
    lo, hi = np.percentile(means, [(1 - level) / 2 * 100, (1 + level) / 2 * 100])
    return float(lo), float(hi)


def bootstrap_diff_ci(a: list[float], b: list[float], n_boot: int = 10_000, level: float = 0.95, seed: int = 2024) -> tuple[float, float]:
    """Interval for mean(b) - mean(a) when the two samples are not paired."""
    xa, xb = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    if xa.size == 0 or xb.size == 0:
        return (math.nan, math.nan)
    rng = np.random.default_rng(seed)
    ma = rng.choice(xa, size=(n_boot, xa.size), replace=True).mean(axis=1)
    mb = rng.choice(xb, size=(n_boot, xb.size), replace=True).mean(axis=1)
    lo, hi = np.percentile(mb - ma, [(1 - level) / 2 * 100, (1 + level) / 2 * 100])
    return float(lo), float(hi)


def wilcoxon_greater(diffs: list[float]) -> float:
    """One-sided p-value that the paired differences are shifted above zero."""
    arr = np.asarray(diffs, dtype=float)
    if arr.size == 0 or np.all(arr == 0):
        return 1.0
    return float(stats.wilcoxon(arr, alternative="greater", zero_method="wilcox").pvalue)


def holm(pvalues: dict[str, float], alpha: float = 0.05) -> dict[str, dict]:
    """Holm-Bonferroni step-down. Returns adjusted p and a reject flag per test."""
    order = sorted(pvalues, key=pvalues.get)
    m = len(order)
    out: dict[str, dict] = {}
    running_max = 0.0
    still_rejecting = True
    for rank, name in enumerate(order):
        adj = min(1.0, (m - rank) * pvalues[name])
        running_max = max(running_max, adj)
        reject = still_rejecting and pvalues[name] <= alpha / (m - rank)
        if not reject:
            still_rejecting = False
        out[name] = {"p": pvalues[name], "p_holm": running_max, "reject": reject}
    return out
