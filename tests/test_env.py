import json

import pytest

from env.environment import CraftingEnv, parse_action
from env.world import World, WorldConfig, generate_world


def tiny_world():
    # a + b -> ab, ab + c -> abc
    base = ["a", "b", "c"]
    recipes = [("a", "b", "ab"), ("ab", "c", "abc")]
    kinds = {"a": "k1", "b": "k2", "c": "k1", "ab": "k1", "abc": "k2"}
    return World(base, recipes, kinds, seed=0)


# world generation

def test_same_seed_same_world():
    assert generate_world(7).to_dict() == generate_world(7).to_dict()


def test_different_seed_different_world():
    assert generate_world(7).to_dict() != generate_world(8).to_dict()


def test_world_sizes_and_depths():
    cfg = WorldConfig()
    w = generate_world(3, cfg)
    assert len(w.base) == cfg.n_base
    assert len(w.derived) == sum(cfg.n_per_depth)
    for d, n in enumerate(cfg.n_per_depth, start=1):
        assert len(w.items_at_depth(d)) == n
    assert len(set(w.items)) == len(w.items)


def test_kind_rules_hold():
    for seed in range(10):
        w = generate_world(seed)
        rule = {}
        for a, b, out in w.recipes:
            pair = frozenset((w.kinds[a], w.kinds[b]))
            # output kind depends only on input kinds
            assert rule.setdefault(pair, w.kinds[out]) == w.kinds[out]


def test_names_are_made_up_and_unique():
    w = generate_world(5)
    names = w.items + sorted(set(w.kinds.values()))
    assert len(names) == len(set(names))
    for n in names:
        assert n.isalpha() and n.islower()
        assert set(n) & set("kvxz")


def test_to_dict_round_trip():
    w = generate_world(2)
    w2 = World.from_dict(json.loads(json.dumps(w.to_dict())))
    assert w2.to_dict() == w.to_dict()
    assert w2.depth == w.depth



def test_bad_worlds_rejected():
    kinds = {"a": "k", "b": "k", "c": "k"}
    with pytest.raises(ValueError):
        World(["a", "b"], [("a", "a", "c")], kinds)
    with pytest.raises(ValueError):
        World(["a", "b"], [("a", "b", "c"), ("b", "a", "c")], kinds)
    with pytest.raises(ValueError):
        World(["a", "b"], [("a", "b", "c")], {"a": "k", "b": "k"})


# environment

def test_reset_gives_base_inventory():
    env = CraftingEnv(tiny_world())
    obs = env.reset("abc")
    assert set(obs["inventory"]) == {"a", "b", "c"}
    assert obs["inventory"]["a"] == "k1"


def test_successful_episode():
    env = CraftingEnv(tiny_world())
    env.reset("abc")
    obs, success, info = env.step(("a", "b"))
    assert obs["result"] == "ab" and obs["new"] and obs["result_kind"] == "k1"
    assert not success
    obs, success, info = env.step("ab + c")
    assert success and env.done and env.verify()
    with pytest.raises(RuntimeError):
        env.step(("a", "b"))


def test_failed_and_invalid_steps_cost_budget():
    env = CraftingEnv(tiny_world(), max_steps=5)
    env.reset("abc")
    obs, _, info = env.step(("a", "c"))
    assert obs["result"] is None and info["valid"] and info["reason"] == "nothing happened"
    _, _, info = env.step(("ab", "c"))
    assert not info["valid"] and "not in inventory" in info["reason"]
    _, _, info = env.step("gibberish")
    assert not info["valid"]
    _, _, info = env.step(("a", "a"))
    assert not info["valid"]
    assert env.steps == 4


def test_repeat_craft_is_not_new():
    env = CraftingEnv(tiny_world())
    env.reset("abc")
    env.step(("a", "b"))
    obs, _, info = env.step(("b", "a"))
    assert obs["result"] == "ab" and not obs["new"] and info["reason"] == "already have it"


def test_timeout():
    env = CraftingEnv(tiny_world(), max_steps=2)
    env.reset("abc")
    env.step(("a", "c"))
    _, success, info = env.step(("a", "c"))
    assert not success and info["timeout"] and env.done


def test_inventory_resets_between_episodes():
    env = CraftingEnv(tiny_world())
    env.reset("abc")
    env.step(("a", "b"))
    obs = env.reset("abc")
    assert "ab" not in obs["inventory"]


def test_unknown_goal():
    env = CraftingEnv(tiny_world())
    with pytest.raises(ValueError):
        env.reset("zzz")


def test_parse_action():
    assert parse_action("a + b") == ("a", "b")
    assert parse_action("Combine A B") == ("a", "b")
    assert parse_action("a, b") == ("a", "b")
    assert parse_action(["a", "b"]) == ("a", "b")
    assert parse_action("a + b + c") is None
    assert parse_action(42) is None


def test_jsonl_log(tmp_path):
    path = tmp_path / "logs" / "run.jsonl"
    env = CraftingEnv(tiny_world(), log_path=str(path))
    env.reset("abc", episode_id="e1")
    env.step(("a", "b"))
    env.step(("ab", "c"))
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    assert [r["event"] for r in rows] == ["reset", "step", "step"]
    assert rows[-1]["success"] and rows[-1]["episode"] == "e1"
    assert rows[1]["action"] == ["a", "b"] and rows[1]["result"] == "ab"
