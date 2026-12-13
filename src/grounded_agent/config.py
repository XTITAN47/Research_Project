"""Settings: credentials and model names from .env, study design from YAML."""

from __future__ import annotations

import os
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

load_dotenv()

EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")


@dataclass(frozen=True)
class WorldConfig:
    n_base_items: int = 12
    n_types: int = 4
    max_depth: int = 3
    p_fuse_works: float = 0.45
    p_heat_works: float = 0.50
    exception_rate: float = 0.12
    type_noise: float = 0.15


@dataclass(frozen=True)
class CurriculumConfig:
    depth1_tasks: int = 8
    build_tasks: int = 10
    compose_tasks: int = 6


@dataclass(frozen=True)
class AgentConfig:
    step_budget: int = 40
    shortlist_size: int = 30
    candidates_k: int = 4
    max_rounds: int = 3
    exploit_threshold: float = 0.30
    explore_entropy: float = 0.90
    min_type_prob: float = 0.20
    history_window: int = 30


@dataclass(frozen=True)
class ComputeMatchConfig:
    max_revisions: int = 40
    # Tokens per task arm B may spend on revisions. Arm D is not in this part
    # of the project yet, so B cannot be matched to it and gets a fixed budget.
    token_budget: int = 50000


@dataclass(frozen=True)
class StudyConfig:
    name: str = "study"
    model: str = "primary"
    seeds: tuple[int, ...] = (101,)
    arms: tuple[str, ...] = ("A", "B")
    world: WorldConfig = field(default_factory=WorldConfig)
    curriculum: CurriculumConfig = field(default_factory=CurriculumConfig)
    agent: AgentConfig = field(default_factory=AgentConfig)
    compute_match: ComputeMatchConfig = field(default_factory=ComputeMatchConfig)

    @classmethod
    def load(cls, path: str | Path) -> "StudyConfig":
        raw: dict[str, Any] = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
        # Imported here because the agents import this module for their config.
        from .agents import ARMS

        arms = tuple(dict.fromkeys(str(a).upper() for a in raw.get("arms", cls.arms)))
        unknown = set(arms) - set(ARMS)
        if unknown:
            raise ValueError(f"Arms {sorted(unknown)} in {path} are not available. Choose from {sorted(ARMS)}.")
        return cls(
            name=raw.get("name", "study"),
            model=raw.get("model", "primary"),
            seeds=tuple(int(s) for s in raw.get("seeds", [101])),
            arms=arms,
            world=WorldConfig(**raw.get("world", {})),
            curriculum=CurriculumConfig(**raw.get("curriculum", {})),
            agent=AgentConfig(**raw.get("agent", {})),
            compute_match=ComputeMatchConfig(**raw.get("compute_match", {})),
        )

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)



@dataclass(frozen=True)
class ProviderPreset:
    backend: str                 # "anthropic" or "openai" (any OpenAI-compatible API)
    base_url: str | None
    key_env: str | None          # environment variable that holds the key, if one is needed
    model_primary: str
    model_small: str
    requests_per_minute: float   # default pacing, chosen for the free tier
    max_tokens: int


# Model names change often. These are only defaults: set MODEL_PRIMARY and
# MODEL_SMALL in .env to whatever the provider currently offers.
PROVIDERS: dict[str, ProviderPreset] = {
    "anthropic": ProviderPreset("anthropic", None, "ANTHROPIC_API_KEY",
                                "claude-opus-5-5", "claude-haiku-5-5", 0, 16000),
    # Free and local: https://ollama.com. No key, no limits, runs on your machine.
    "ollama": ProviderPreset("openai", "http://localhost:11434/v1", None,
                             "qwen2.5:7b", "qwen2.5:3b", 0, 4096),
    # Free and local: https://lmstudio.ai. Load a model and start its server.
    "lmstudio": ProviderPreset("openai", "http://localhost:1234/v1", None,
                               "local-model", "local-model", 0, 4096),
    # Free hosted tiers. They have daily and per-minute limits.
    "groq": ProviderPreset("openai", "https://api.groq.com/openai/v1", "GROQ_API_KEY",
                           "llama-3.3-70b-versatile", "llama-3.1-8b-instant", 25, 4096),
    "gemini": ProviderPreset("openai", "https://generativelanguage.googleapis.com/v1beta/openai/", "GEMINI_API_KEY",
                             "gemini-3.5-flash", "gemini-3.5-flash-lite", 8, 8192),
    "openrouter": ProviderPreset("openai", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY",
                                 "meta-llama/llama-3.3-70b-instruct:free",
                                 "meta-llama/llama-3.2-3b-instruct:free", 15, 4096),
    # Anything else that speaks the OpenAI chat API (vLLM, Together, Mistral, OpenAI...).
    # Set LLM_BASE_URL, LLM_API_KEY, MODEL_PRIMARY and MODEL_SMALL yourself.
    "openai": ProviderPreset("openai", None, "OPENAI_API_KEY", "", "", 0, 4096),
}


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or "").strip() or default


def _env_bool(name: str, default: bool) -> bool:
    v = _env(name).lower()
    return default if not v else v in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Settings:
    """Values that differ between machines rather than between studies."""

    model_primary: str
    model_small: str
    effort: str
    runs_dir: Path
    provider: str = "anthropic"
    backend: str = "anthropic"
    base_url: str | None = None
    api_key: str | None = None
    key_env: str | None = "ANTHROPIC_API_KEY"
    max_tokens: int = 16000
    requests_per_minute: float = 0.0
    send_effort: bool = False
    json_mode: str = "schema"
    parse_retries: int = 1
    temperature: float | None = None

    @classmethod
    def from_env(cls) -> "Settings":
        effort = _env("LLM_EFFORT", "medium").lower()
        if effort not in EFFORT_LEVELS:
            raise ValueError(f"LLM_EFFORT must be one of {EFFORT_LEVELS}, got {effort!r}")
        provider = _env("LLM_PROVIDER", "anthropic").lower()
        if provider not in PROVIDERS:
            raise ValueError(f"LLM_PROVIDER must be one of {sorted(PROVIDERS)}, got {provider!r}")
        p = PROVIDERS[provider]
        api_key = _env("LLM_API_KEY") or (_env(p.key_env) if p.key_env else "") or None
        temperature = _env("LLM_TEMPERATURE")
        # Model lookup order: <PROVIDER>_MODEL_PRIMARY (e.g. GROQ_MODEL_PRIMARY),
        # then MODEL_PRIMARY, then the preset. Per-provider names mean switching
        # provider is a one-line change of LLM_PROVIDER.
        prefix = provider.upper()
        return cls(
            model_primary=_env(f"{prefix}_MODEL_PRIMARY") or _env("MODEL_PRIMARY", p.model_primary),
            model_small=_env(f"{prefix}_MODEL_SMALL") or _env("MODEL_SMALL", p.model_small),
            effort=effort,
            runs_dir=Path(_env("RUNS_DIR", "runs")).resolve(),
            provider=provider,
            backend=p.backend,
            base_url=_env("LLM_BASE_URL", p.base_url or "") or None,
            api_key=api_key,
            key_env=p.key_env,
            max_tokens=int(_env("LLM_MAX_TOKENS", str(p.max_tokens))),
            requests_per_minute=float(_env("LLM_REQUESTS_PER_MINUTE", str(p.requests_per_minute))),
            # Only some OpenAI-compatible APIs accept reasoning_effort, so it is opt-in.
            send_effort=_env_bool("LLM_SEND_EFFORT", False),
            json_mode=_env("LLM_JSON_MODE", "schema").lower(),
            parse_retries=int(_env("LLM_PARSE_RETRIES", "1")),
            temperature=float(temperature) if temperature else None,
        )

    def model_for(self, which: str) -> str:
        if which == "primary":
            return self.model_primary
        if which == "small":
            return self.model_small
        # Allow a literal model id in the YAML as well.
        return which


def require_api_key(settings: Settings | None = None) -> None:
    """Fail early with a clear message instead of deep inside the first request.

    Local providers (Ollama, LM Studio) need no key. For Anthropic an empty key
    is fine if the machine is signed in with `ant auth login`.
    """
    s = settings or Settings.from_env()
    if s.backend == "openai":
        if not s.base_url:
            raise SystemExit("LLM_BASE_URL is empty. Set it in .env to your provider's OpenAI-compatible URL.")
        if not s.model_primary:
            raise SystemExit("MODEL_PRIMARY is empty. Set it in .env to a model your provider offers.")
        if s.key_env and not s.api_key and s.provider != "openai":
            raise SystemExit(
                f"No API key for {s.provider}. Open the .env file in the project root and "
                f"paste your key after {s.key_env}= (or LLM_API_KEY=)."
            )
        return
    has_key = bool(s.api_key or _env("ANTHROPIC_AUTH_TOKEN"))
    has_profile = (Path.home() / ".config" / "anthropic").exists()
    if not (has_key or has_profile):
        raise SystemExit(
            "ANTHROPIC_API_KEY is empty. Open the .env file in the project root and paste your key "
            "after ANTHROPIC_API_KEY= (or run `ant auth login`), or set LLM_PROVIDER to a free "
            "provider such as ollama, groq, gemini or openrouter."
        )
