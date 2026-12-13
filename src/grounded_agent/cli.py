"""Command line entry point.

    grounded-agent check                 confirm the API key and model work
    grounded-agent run [--config ...]    run (or resume) a full study
    grounded-agent analyze STUDY_ID      compute metrics, tests and report.md
    grounded-agent serve                 start the API (and the built dashboard)
    grounded-agent world SEED            print a world, hidden rules included
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import replace
from pathlib import Path

from pydantic import BaseModel

from .config import Settings, StudyConfig, require_api_key


def cmd_check(args: argparse.Namespace, settings: Settings) -> None:
    from .llm.client import LLMClient, LLMError

    require_api_key(settings)

    class Pong(BaseModel):
        reply: str

    model = settings.model_for(args.model)
    client = LLMClient.from_settings(settings, model, effort="low", max_tokens=max(2000, settings.max_tokens // 2))
    try:
        out, usage = client.ask(role="check", system="Answer in the requested format.",
                                prompt="Reply with the single word: ready", schema=Pong)
    except LLMError as exc:
        sys.exit(f"Check failed: {exc}")
    print(f"{settings.provider}: {model} answered {out.reply!r} using {usage.total} tokens. Setup looks good.")


def cmd_run(args: argparse.Namespace, settings: Settings) -> None:
    from .analysis.report import analyze
    from .runner.experiment import run_study

    require_api_key(settings)
    path = Path(args.config)
    cfg = StudyConfig.load(path)
    if args.model:
        cfg = replace(cfg, model=args.model)
    if args.seeds:
        cfg = replace(cfg, seeds=tuple(args.seeds))
    root = run_study(cfg, settings, study_id=args.study_id, config_path=path)
    res = analyze(root)
    print(f"\nStudy saved in {root}")
    print(f"Report: {root / 'report.md'}")
    for t in res["hypotheses"]:
        print(f"  {t['id']}: {t['verdict']}")


def cmd_analyze(args: argparse.Namespace, settings: Settings) -> None:
    from .analysis.report import analyze

    root = settings.runs_dir / args.study_id
    if not (root / "manifest.json").exists():
        sys.exit(f"No study called {args.study_id} in {settings.runs_dir}")
    res = analyze(root)
    print((root / "report.md").read_text(encoding="utf-8"))
    if args.json:
        print(json.dumps(res["metrics"], indent=2))


def cmd_serve(args: argparse.Namespace, settings: Settings) -> None:
    import uvicorn

    uvicorn.run("grounded_agent.api.server:app", host=args.host, port=args.port, reload=False)


def cmd_world(args: argparse.Namespace, settings: Settings) -> None:
    from .env.world import World

    cfg = StudyConfig.load(args.config) if args.config else StudyConfig()
    w = World(args.seed, cfg.world, cfg.curriculum)
    d = w.describe()
    print(f"World {args.seed}: {len(d['base_items'])} base items, {len(d['tasks'])} tasks")
    for it in d["base_items"]:
        print(f"  {it['name']:<12} {it['type_label']}")
    print("Tasks:")
    for t in d["tasks"]:
        held = " (held out)" if t["held_out"] else ""
        print(f"  {t['index'] + 1:>2}. make {t['target_name']:<12} {t['target_type']} depth {t['depth']}  [{t['family']}]{held}")
    if args.show_rules:
        print("Hidden rules:")
        types = d["rules"]["types"]
        for r in d["rules"]["fuse"]:
            if r["a"] <= r["b"]:
                result = types[r["result"]] if r["works"] else "nothing"
                print(f"  fuse {types[r['a']]} + {types[r['b']]} -> {result}")
        for r in d["rules"]["heat"]:
            result = types[r["result"]] if r["works"] else "nothing"
            print(f"  heat {types[r['a']]} -> {result}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="grounded-agent", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("check", help="make one small API call to confirm the setup")
    p.add_argument("--model", default="primary", help="primary, small, or a model id")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("run", help="run or resume a study")
    p.add_argument("--config", default="config/experiment.yaml")
    p.add_argument("--study-id", help="resume this study instead of starting a new one")
    p.add_argument("--model", help="primary, small, or a model id (overrides the config)")
    p.add_argument("--seeds", type=int, nargs="+", help="override the seeds in the config")
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("analyze", help="compute metrics and write report.md")
    p.add_argument("study_id")
    p.add_argument("--json", action="store_true", help="also print the raw metrics")
    p.set_defaults(func=cmd_analyze)

    p = sub.add_parser("serve", help="start the dashboard API")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("world", help="print a world")
    p.add_argument("seed", type=int)
    p.add_argument("--config", help="use the world settings from this study config")
    p.add_argument("--show-rules", action="store_true")
    p.set_defaults(func=cmd_world)

    args = parser.parse_args(argv)
    args.func(args, Settings.from_env())


if __name__ == "__main__":
    main()
