"""Hidden-rule crafting world.

Items are made-up names. Two items combine into a new item only if a
hidden recipe exists for that pair, otherwise the combination fails.
Everything is generated from a single integer seed.

Depth: base items have depth 0. A crafted item has depth
1 + max(depth of its inputs), taking the minimum over its recipes.
Items are not used up when combined (discovery game, not resource game).

Every item also has a visible kind. Recipes follow two hidden rules so that
the world can be learned, not just memorised:
  - only some pairs of kinds are compatible; incompatible pairs never combine
  - the output kind is a fixed function of the two input kinds
Which exact item pairs have a recipe is still random within those rules.
"""
import random
from dataclasses import dataclass

CONSONANTS = "bdfgklmnprstvxz"
VOWELS = "aeiou"
RARE = set("kvxz")  # every name gets one of these so names look less like English words


@dataclass(frozen=True)
class WorldConfig:
    n_base: int = 24
    n_per_depth: tuple = (12, 10, 8, 6)  # new crafted items at depth 1, 2, 3, 4
    alt_recipe_prob: float = 0.15        # chance a crafted item gets a second recipe
    n_kinds: int = 6
    extra_compat_prob: float = 0.25      # chance any other kind pair is compatible


def make_names(rng, n, taken=()):
    taken = set(taken)
    names = []
    while len(names) < n:
        syllables = rng.choice([2, 3])
        name = "".join(rng.choice(CONSONANTS) + rng.choice(VOWELS) for _ in range(syllables))
        if rng.random() < 0.5:
            name += rng.choice(CONSONANTS)
        if not RARE & set(name) or name in taken:
            continue
        taken.add(name)
        names.append(name)
    return names


class World:
    def __init__(self, base, recipes, kinds, seed=None):
        """base: list of base item names. recipes: list of (a, b, output).
        kinds: dict item -> kind name."""
        self.seed = seed
        self.kinds = dict(kinds)
        self.base = list(base)
        self.recipes = [tuple(r) for r in recipes]
        self.table = {}
        self.recipes_for = {}
        self.derived = []
        for a, b, out in self.recipes:
            key = frozenset((a, b))
            if len(key) != 2:
                raise ValueError(f"recipe needs two different items: {a}, {b}")
            if key in self.table:
                raise ValueError(f"pair used twice: {a}, {b}")
            if out in self.base:
                raise ValueError(f"base item cannot be an output: {out}")
            self.table[key] = out
            if out not in self.recipes_for:
                self.recipes_for[out] = []
                self.derived.append(out)
            self.recipes_for[out].append((a, b))
        self.items = self.base + self.derived
        missing = [x for x in self.items if x not in self.kinds]
        if missing:
            raise ValueError(f"items without a kind: {missing}")
        self.depth = self._compute_depths()

    def _compute_depths(self):
        depth = {b: 0 for b in self.base}
        changed = True
        while changed:
            changed = False
            for a, b, out in self.recipes:
                if a in depth and b in depth:
                    d = max(depth[a], depth[b]) + 1
                    if d < depth.get(out, 10**9):
                        depth[out] = d
                        changed = True
        missing = [x for x in self.derived if x not in depth]
        if missing:
            raise ValueError(f"items not reachable from base: {missing}")
        return depth

    def combine(self, a, b):
        """Output item of a + b, or None if there is no recipe."""
        return self.table.get(frozenset((a, b)))

    def compatible_kind_pairs(self):
        """Kind pairs seen in at least one recipe (what an agent could learn)."""
        return {frozenset((self.kinds[a], self.kinds[b])) for a, b, _ in self.recipes}

    def items_at_depth(self, d):
        return [x for x in self.items if self.depth[x] == d]

    def max_depth(self):
        return max(self.depth.values())

    def renamed(self, name_seed):
        """Same recipe structure with every item given a fresh random name."""
        rng = random.Random(name_seed)
        kind_list = sorted(set(self.kinds.values()))
        new_names = make_names(rng, len(self.items) + len(kind_list))
        mapping = dict(zip(self.items + kind_list, new_names))
        base = [mapping[x] for x in self.base]
        recipes = [(mapping[a], mapping[b], mapping[o]) for a, b, o in self.recipes]
        kinds = {mapping[x]: mapping[k] for x, k in self.kinds.items()}
        return World(base, recipes, kinds, seed=self.seed), mapping

    def to_dict(self):
        return {"seed": self.seed, "base": self.base, "kinds": self.kinds,
                "recipes": [list(r) for r in self.recipes]}

    @classmethod
    def from_dict(cls, d):
        return cls(d["base"], d["recipes"], d["kinds"], seed=d.get("seed"))


def _make_kind_rule(rng, kinds, extra_prob):
    """Hidden rule: compatible kind pair -> output kind. A random cycle makes
    sure every kind has at least one partner."""
    order = kinds[:]
    rng.shuffle(order)
    compatible = {frozenset((order[i], order[(i + 1) % len(order)])) for i in range(len(order))}
    for i, k1 in enumerate(kinds):
        for k2 in kinds[i:]:
            if rng.random() < extra_prob:
                compatible.add(frozenset((k1, k2)))
    return {pair: rng.choice(kinds) for pair in sorted(compatible, key=sorted)}


def _free_pair(rng, first_pool, second_pool, kinds, rule, table):
    for _ in range(10000):
        a = rng.choice(first_pool)
        b = rng.choice(second_pool)
        if a != b and frozenset((kinds[a], kinds[b])) in rule and frozenset((a, b)) not in table:
            return a, b
    raise RuntimeError("could not find an unused compatible pair, world config too dense")


def generate_world(seed, config=None):
    config = config or WorldConfig()
    rng = random.Random(seed)
    n_items = config.n_base + sum(config.n_per_depth)
    names = make_names(rng, n_items + config.n_kinds)
    kind_names = names[n_items:]
    base = names[:config.n_base]
    next_name = iter(names[config.n_base:n_items])
    rule = _make_kind_rule(rng, kind_names, config.extra_compat_prob)
    kinds = {x: kind_names[i % config.n_kinds] for i, x in enumerate(base)}

    recipes = []
    used = set()
    levels = [base]
    for d, count in enumerate(config.n_per_depth, start=1):
        prev = levels[d - 1]
        below = [x for level in levels for x in level]  # everything with depth < d
        new_level = []
        for _ in range(count):
            out = next(next_name)
            # one input from depth d-1 so the item really sits at depth d
            a, b = _free_pair(rng, prev, below, kinds, rule, used)
            kinds[out] = rule[frozenset((kinds[a], kinds[b]))]
            pairs = [(a, b)]
            if rng.random() < config.alt_recipe_prob:
                # second recipe must give the same output kind
                for _ in range(100):
                    a2, b2 = _free_pair(rng, prev, below, kinds, rule, used | {frozenset((a, b))})
                    if rule[frozenset((kinds[a2], kinds[b2]))] == kinds[out]:
                        pairs.append((a2, b2))
                        break
            for a, b in pairs:
                used.add(frozenset((a, b)))
                recipes.append((a, b, out))
            new_level.append(out)
        levels.append(new_level)
    return World(base, recipes, kinds, seed=seed)
