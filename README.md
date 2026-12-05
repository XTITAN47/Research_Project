# Observation-Grounded Self-Modeling Agent

Final year B.Tech (CSE, AI/ML) project at Graphic Era Deemed to be University, Dehradun.
Guide: Dr. Teekam Singh

## About

LLMs learn only from text written by others. They never act and then observe what happens because of that action. In this project we test whether giving an LLM agent action-contingent feedback helps it learn faster and generalise better. The agent gets this feedback from a synthetic crafting environment with hidden rules.

We compare agents built from three mechanisms:

1. **Environment grounding** - the agent acts in a sandbox with real, verifiable feedback
2. **Self-model + imagination** - a persistent record of what the agent is good at, plus predicting the outcome of candidate actions before taking a real step
3. **Skill library** - verified action sequences that can be reused and combined

The study is an ablation. Each arm adds or removes one mechanism, and we measure real environment steps per new skill discovered, success on held-out tasks, and calibration.

## Status

Work in progress. Currently building the environment and the oracle solver. No results yet.

## Planned structure

```
env/          world generator, environment, tasks, oracle
llm/          LLM client (logging, cost tracking, caching)
agents/       one file per experimental arm
skills/       skill library
selfmodel/    self-model and imagination
experiments/  run scripts and configs
analysis/     metrics, stats, plots
tests/
```

## Setup

Python 3.10+

```
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

API keys go in a `.env` file (not committed).
