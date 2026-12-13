# Bridging the Reasoning Gap in LLMs Through Observation-Grounded Self-Modeling

B.Tech research project, Graphic Era University.
Apoorva Badoni and Vimarsh Thakur, guided by Dr. Teekam Singh.

A language model can write a confident plan for a problem it has never touched,
and it often cannot tell when that plan is wrong. This project tests whether an
agent does better when it learns from what really happens: it acts in a world,
keeps a model of what it has seen, and asks itself "will this work?" before
each real step.

No model is trained or fine-tuned, and there is no dataset. Every result comes
from a language model (any provider: local Ollama, free hosted tiers, or
Claude through the Anthropic API) acting in crafting worlds that
are generated from a seed and whose rules the model has never seen.

> **Status.** This repository holds the first part of the project: the
> crafting world, the two baseline arms (A and B), the study runner, the
> analysis and the full dashboard. Arms C and D, the ones that act in the
> world, are being added in the next part.

---

## What the experiment does

**The world.** Each seed creates a crafting world with about a dozen base items
and two operations, `fuse` (two items) and `heat` (one item). Every item has a
hidden type (Type-A to Type-D). Whether a recipe works, and what type it gives,
depends mostly on the input types, but about 12% of recipes break the rule and
15% of products get a random type. Items can be up to three crafts deep. The
names are made-up words, so the model cannot lean on anything it read in
training.

**The tasks.** Each world has 24 tasks: 8 one-step recipes, 10 deeper builds,
and 6 held-out compose tasks that only test reuse of what was learned. Each task
gets at most 40 real steps.

**The arms.** Every arm uses the same model, so the differences come from the
method. The full study has four arms:

| Arm | What it does | In this repo |
|---|---|---|
| **A**: plain model | Writes a full plan without trying anything, then the plan is executed as written. | yes |
| **B**: extra thinking | Same as A, but keeps revising its plan, still without any feedback, until it has used a set number of tokens on the task. This separates "more thinking" from "more contact with the world". | yes |
| **C**: acts in the world | Picks one action at a time from a shortlist, sees the result, keeps a skill library, and says how confident it is. | next part |
| **D**: full method | Proposes candidate actions, forecasts each one before running it, and keeps a self-model of what works, checked against every real result. | next part |

For now arm B gets a fixed budget (`compute_match.token_budget` in the config,
50,000 tokens per task by default). Once arm D is in, B's budget will be set
from what D really spends in the same world.

**The hypotheses.** All tests are paired by world.

| | Question | Test |
|---|---|---|
| H0 | Does extra thinking alone (B) beat the plain model (A)? | Wilcoxon, one-sided |
| H1 | Does D need fewer real steps per task than C? | Wilcoxon + Holm |
| H2 | Does acting (C) beat extra thinking (B)? | Wilcoxon + Holm |
| H3 | Do D's forecasts get more accurate with experience? | Bootstrap CI, last third vs first third |
| H4 | Does D solve more held-out compose tasks than C? | Wilcoxon + Holm |

With arms A and B, only H0 can be tested. The others show up in the report as
soon as runs for C and D exist.

The analysis also reports how each arm handles failure: solved, failed and said
so, or **failed but claimed success**, which is the hallucination the project
is about. Arms A and B never see the world, so every plan that fails counts as
a false claim.

---

## Setup

You need Python 3.10 or newer and Node.js 20.19 or newer (22 LTS works). The
commands below are for Windows PowerShell. On Linux or macOS, activate the venv
with `source .venv/bin/activate` instead.

```powershell
git clone https://github.com/XTITAN47/Research_Project.git
cd Research_Project
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -e .
copy .env.example .env
```

### Choosing a model provider

The project works with any LLM that offers a chat API. Set `LLM_PROVIDER` in
`.env`:

| `LLM_PROVIDER` | Cost | What you need |
|---|---|---|
| `ollama` | Free, local, no limits | Install [Ollama](https://ollama.com), then `ollama pull qwen2.5:7b` and `ollama pull qwen2.5:3b` |
| `lmstudio` | Free, local | [LM Studio](https://lmstudio.ai) with its local server started; set `MODEL_PRIMARY` to the loaded model |
| `groq` | Free tier (daily limits) | `GROQ_API_KEY` from console.groq.com |
| `gemini` | Free tier (daily limits) | `GEMINI_API_KEY` from aistudio.google.com |
| `openrouter` | Free `:free` models (daily limits) | `OPENROUTER_API_KEY` from openrouter.ai |
| `anthropic` | Paid | `ANTHROPIC_API_KEY` from console.anthropic.com |
| `openai` | Depends | Any other OpenAI-compatible server: set `LLM_BASE_URL`, `LLM_API_KEY`, `MODEL_PRIMARY`, `MODEL_SMALL` |

Each provider has its own key and model lines in `.env` (for example
`GROQ_API_KEY`, `GROQ_MODEL_PRIMARY`, `GROQ_MODEL_SMALL`), so switching
provider means changing only `LLM_PROVIDER`. Blank model lines fall back to
`MODEL_PRIMARY` / `MODEL_SMALL`, then to a default for the provider. Model
names change often, so set them yourself if a default is no longer offered.

For providers other than Anthropic, the client asks for JSON matching each
reply's schema, validates it, and sends a malformed reply back once for
repair. If a provider does not support JSON schemas, the client falls back to
plain JSON mode automatically. Token use is taken from the provider; when a
provider does not report it, it is estimated (about 4 characters per token)
and the event log marks the call `usage_estimated`.

With Ollama, give the model enough context for the prompts, for example start
the server with `$env:OLLAMA_CONTEXT_LENGTH=16384; ollama serve`. Any Qwen GGUF
from Hugging Face also works, for example
`ollama pull hf.co/Qwen/Qwen2.5-3B-Instruct-GGUF:Q4_K_M`, with that name as the
model in `.env`.

Other settings in `.env`:

| Variable | Default | Meaning |
|---|---|---|
| `LLM_EFFORT` | `medium` | Thinking effort for Anthropic; sent to other providers only with `LLM_SEND_EFFORT=true` |
| `LLM_MAX_TOKENS` | 4096 (Anthropic 16000) | Most output tokens per reply |
| `LLM_REQUESTS_PER_MINUTE` | per provider | Pacing for free tiers; 0 means unlimited |
| `LLM_JSON_MODE` | `schema` | `schema`, `object` or `none`; the first JSON mode to try |
| `LLM_PARSE_RETRIES` | `1` | Repair attempts after a malformed reply |
| `RUNS_DIR` | `runs` | Where studies are saved |

Then check that everything works. This makes one small call to the provider:

```powershell
grounded-agent check
```

---

## Running a study

Look at a world first (free, no API calls):

```powershell
grounded-agent world 101 --show-rules
```

Try the small pilot first (1 world, 3 or 4 tasks, a smaller budget for B):

```powershell
grounded-agent run --config config/pilot.yaml
```

Then the study described in `config/experiment.yaml`:

```powershell
grounded-agent run
```

A study can be stopped and picked up again later. Finished runs are skipped:

```powershell
grounded-agent run --study-id <the id printed at the start>
```

When it finishes, it writes `runs/<study-id>/report.md` and `results.json`. To
analyse again, or to analyse a study that is only partly done:

```powershell
grounded-agent analyze <study-id>
```

Useful overrides:

```powershell
grounded-agent run --seeds 101 102          # fewer worlds
grounded-agent run --model small            # the same study on the small model
```

### Cost

Arm A makes one call per task. Arm B keeps calling until it reaches its token
budget, so at the default of 50,000 tokens per task one world (24 tasks) costs
B about 1.2 million tokens, and the full five worlds about 6 million. Use the
pilot config, fewer seeds or a local model before running everything, or lower
`token_budget` in the config.

---

## The dashboard

The dashboard shows studies, results, and each run step by step: every plan,
what happened when it was executed, and how each arm's confidence compares
with what really happened. It reads only the saved runs, so every number on
screen comes from real events. Pages built for arms C and D (the skill graph
and the self-model) say so until those arms have runs.

The **Study controls** panel (Live run and Experiments pages) starts a new
study with the arms, world seeds, model and setup you pick, and stops or
resumes one:

- **Stop after this run** lets the current arm finish, then stops. Nothing is
  lost.
- **Stop now** stops at the next model call. The unfinished run starts again
  from its first task when you resume. Finished runs are always kept.
- **Resume** continues the selected study with its original settings. It is
  refused if `LLM_PROVIDER` has changed since, so all arms keep the same model.

These buttons only control studies started from the dashboard. A study started
with `grounded-agent run` is stopped with Ctrl+C and resumed with
`grounded-agent run --study-id <id>`.

Build it once:

```powershell
cd frontend
npm install
npm run build
cd ..
```

Then start the server and open http://127.0.0.1:8000:

```powershell
grounded-agent serve
```

For frontend work, run `grounded-agent serve` in one terminal and
`npm run dev` inside `frontend` in another, then open http://localhost:5173.

---

## Project layout

```
config/
  experiment.yaml             every setting that affects results
  pilot.yaml                  a small version for a first try
src/grounded_agent/
  config.py                   loads the YAML and .env
  cli.py                      grounded-agent commands
  env/                        the crafting world
    names.py                  deterministic made-up names
    world.py                  items, hidden type rules, exceptions
    curriculum.py             the 24 tasks per world
    session.py                inventory, actions, candidate shortlists
  llm/
    client.py                 one client for Anthropic and OpenAI-compatible APIs, with usage logging
    schemas.py                Pydantic schemas for every model reply
    prompts.py                system prompts and prompt builders
  agents/
    base.py                   shared task loop
    blind.py                  arms A and B
  runner/
    experiment.py             runs a whole study, resumable
    events.py                 JSONL event log per run
    store.py                  SQLite store for results
  analysis/
    stats.py                  bootstrap, Wilcoxon, Holm
    metrics.py                per-arm metrics and learning curves
    report.py                 hypotheses, results.json, report.md
  api/server.py               FastAPI + WebSocket for the dashboard
frontend/                     React + Vite + TypeScript dashboard (plain SVG charts)
```

Every study goes in `runs/<study-id>/`:

```
manifest.json      settings, model, seeds, status of each run
study.sqlite       per-task results
events/<run>.jsonl every model call, plan and result
results.json       metrics and hypothesis tests
report.md          the same, readable
```

---

## Design notes

- **One model across arms.** The arms differ only in method. For a scale
  comparison, run the same study again with `--model small`.
- **Structured outputs.** Every reply is parsed against a Pydantic schema, so
  plans and confidences are always machine-readable. A reply that hits the
  token limit or is declined is recorded as an error for that task. A bad key
  or an unknown model stops the study straight away rather than failing every
  task quietly.
- **No automatic model fallback.** If the API declines a request, the task is
  logged and the agent moves on. Switching to another model would break the
  same-model comparison, so fallbacks are left off on purpose.
- **Reproducible worlds.** Worlds, tasks and shortlists are all seeded.
  Re-running a seed gives the same world. The model's replies will differ from
  run to run, which is why the study uses several worlds and paired tests.
- **Adding arms.** `agents/__init__.py` holds the list of arms. The config
  loader, the runner and the dashboard's study controls all read that list, so
  a new arm only has to be registered there.
