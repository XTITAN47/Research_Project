"""Pronounceable nonsense names for items.

Names come from a hash of the world seed and the recipe, so an item gets the
same name no matter which agent makes it first. The syllables are chosen to
avoid real words, which keeps the model from guessing properties from names.
"""

from __future__ import annotations

import hashlib

ONSETS = ["b", "d", "f", "g", "k", "l", "m", "n", "p", "q", "r", "s", "t", "v", "z", "th", "dr", "kr", "sk"]
VOWELS = ["a", "e", "i", "o", "u", "y"]
CODAS = ["", "", "n", "l", "rn", "x", "sk", "m", "th", "q"]


def stable_hash(*parts: object) -> int:
    """A hash that stays the same across Python runs (unlike the built-in hash)."""
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def make_name(h: int, syllables: int = 2) -> str:
    out = []
    for i in range(syllables):
        onset = ONSETS[h % len(ONSETS)]
        h //= len(ONSETS)
        vowel = VOWELS[h % len(VOWELS)]
        h //= len(VOWELS)
        coda = ""
        if i == syllables - 1:
            coda = CODAS[h % len(CODAS)]
            h //= len(CODAS)
        out.append(onset + vowel + coda)
    return "".join(out)
