"""Thin, provider-neutral wrapper around chat-completion APIs.

Every call goes through `LLMClient.ask`, which returns a parsed, schema-checked
object plus the token usage. Usage is what the compute-matched arm is measured
against, so it is recorded for every call without exception.

Two backends are supported:

* ``anthropic``: the Anthropic Messages API with native structured outputs.
* ``openai``: any OpenAI-compatible endpoint. This covers free and local
  options such as Ollama, LM Studio, vLLM, Groq, Google Gemini, OpenRouter,
  Together, Mistral and others. Structured output is requested with
  ``response_format`` when the provider supports it, and the reply is always
  validated against the Pydantic schema here, with one repair attempt.
"""

from __future__ import annotations

import json
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, TypeVar

from pydantic import BaseModel, ValidationError

T = TypeVar("T", bound=BaseModel)

# Order in which JSON modes are tried for OpenAI-compatible providers. When a
# provider rejects one mode with a 400, the client falls back to the next.
JSON_MODES = ("schema", "object", "none")


class StopRequested(RuntimeError):
    """The user asked the study to stop. Not an LLMError on purpose: the
    agents skip over non-fatal LLM errors, and this one must end the run."""


class LLMError(RuntimeError):
    """The model call failed in a way a retry will not fix.

    `fatal` errors (bad key, unknown model, no network) stop the whole study,
    since every later call would fail the same way. Non-fatal ones, such as a
    refusal or a malformed reply, only fail the current task.
    """

    def __init__(self, message: str, fatal: bool = False):
        super().__init__(message)
        self.fatal = fatal


class LLMRefusal(LLMError):
    """The model declined the request."""


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    calls: int = 0

    @property
    def total(self) -> int:
        return self.input_tokens + self.output_tokens + self.cache_read_tokens + self.cache_write_tokens

    def add(self, other: "Usage") -> None:
        self.input_tokens += other.input_tokens
        self.output_tokens += other.output_tokens
        self.cache_read_tokens += other.cache_read_tokens
        self.cache_write_tokens += other.cache_write_tokens
        self.calls += other.calls

    def to_dict(self) -> dict:
        return {
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "cache_read_tokens": self.cache_read_tokens,
            "cache_write_tokens": self.cache_write_tokens,
            "calls": self.calls,
            "total": self.total,
        }


# --------------------------------------------------------------- throttling

_rate_lock = threading.Lock()
_last_call = [0.0]


def _throttle(requests_per_minute: float, stop: threading.Event | None = None) -> None:
    """Space calls out so free tiers with low request limits are not hit."""
    if requests_per_minute <= 0:
        return
    gap = 60.0 / requests_per_minute
    with _rate_lock:
        wait = _last_call[0] + gap - time.monotonic()
        if wait > 0:
            # Waiting on the stop event instead of sleeping lets "Stop now"
            # take effect during the gap, not after it.
            if stop is not None:
                if stop.wait(wait):
                    raise StopRequested("Stopped from the dashboard.")
            else:
                time.sleep(wait)
        _last_call[0] = time.monotonic()


# ------------------------------------------------------------ JSON helpers


def inline_schema(schema: type[BaseModel]) -> dict:
    """Pydantic's JSON schema with every $ref inlined.

    Several OpenAI-compatible providers (Gemini, some Ollama models) do not
    resolve $ref/$defs, so the schema is flattened before it is sent.
    """
    raw = schema.model_json_schema()
    defs = raw.pop("$defs", {})

    def resolve(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                name = node["$ref"].rsplit("/", 1)[-1]
                return resolve(dict(defs[name]))
            return {k: resolve(v) for k, v in node.items() if k != "title"}
        if isinstance(node, list):
            return [resolve(v) for v in node]
        return node

    return resolve(raw)


_THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL | re.IGNORECASE)


def extract_json(text: str) -> Any:
    """Pull a JSON object out of a model reply.

    Handles reasoning models that print <think>...</think> first, replies
    wrapped in ```json fences, and short prose around the object.
    """
    text = _THINK_RE.sub("", text or "").strip()
    fenced = _FENCE_RE.search(text)
    if fenced:
        text = fenced.group(1).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        return json.loads(text[start : end + 1])
    raise json.JSONDecodeError("no JSON object found", text, 0)


def _estimate_tokens(text: str) -> int:
    # Roughly four characters per token. Only used when a provider omits usage.
    return max(1, len(text) // 4)


# ------------------------------------------------------------------ client


@dataclass
class LLMClient:
    model: str
    effort: str = "medium"
    max_tokens: int = 16000
    on_call: Callable[[dict], None] | None = None   # hook for the event log
    usage: Usage = field(default_factory=Usage)
    provider: str = "anthropic"                     # "anthropic" or "openai"
    base_url: str | None = None
    api_key: str | None = None
    requests_per_minute: float = 0.0                # 0 = no throttling
    send_effort: bool = False                       # pass reasoning_effort to OpenAI-compatible APIs
    json_mode: str = "schema"                       # first JSON mode to try: schema | object | none
    parse_retries: int = 1                          # repair attempts after a malformed reply
    temperature: float | None = None
    stop: threading.Event | None = None             # set from the dashboard to end the run

    def __post_init__(self) -> None:
        self.provider = self.provider.lower()
        if self.json_mode not in JSON_MODES:
            raise ValueError(f"json_mode must be one of {JSON_MODES}, got {self.json_mode!r}")
        # The SDKs already retry rate limits and transient server errors;
        # a few extra attempts help during long unattended runs.
        if self.provider == "anthropic":
            import anthropic

            kwargs: dict[str, Any] = {"max_retries": 6}
            if self.api_key:
                kwargs["api_key"] = self.api_key
            if self.base_url:
                kwargs["base_url"] = self.base_url
            self._client = anthropic.Anthropic(**kwargs)
        elif self.provider == "openai":
            import openai

            self._client = openai.OpenAI(
                base_url=self.base_url,
                api_key=self.api_key or "not-needed",   # local servers ignore the key
                max_retries=6,
                timeout=600,
            )
        else:
            raise ValueError(f"Unknown provider backend {self.provider!r}")

    # -------------------------------------------------------------- public

    @classmethod
    def from_settings(cls, settings: Any, model: str, **overrides: Any) -> "LLMClient":
        """Build a client from `config.Settings` for the given model id."""
        kwargs: dict[str, Any] = dict(
            model=model,
            effort=settings.effort,
            max_tokens=settings.max_tokens,
            provider=settings.backend,
            base_url=settings.base_url,
            api_key=settings.api_key,
            requests_per_minute=settings.requests_per_minute,
            send_effort=settings.send_effort,
            json_mode=settings.json_mode,
            parse_retries=settings.parse_retries,
            temperature=settings.temperature,
        )
        kwargs.update(overrides)
        return cls(**kwargs)

    def ask(self, *, role: str, system: str, prompt: str, schema: type[T], effort: str | None = None) -> tuple[T, Usage]:
        if self.stop is not None and self.stop.is_set():
            raise StopRequested("Stopped from the dashboard.")
        _throttle(self.requests_per_minute, self.stop)
        if self.provider == "anthropic":
            return self._ask_anthropic(role=role, system=system, prompt=prompt, schema=schema, effort=effort)
        return self._ask_openai(role=role, system=system, prompt=prompt, schema=schema, effort=effort)

    # ------------------------------------------------------------ helpers

    def _record(self, role: str, usage: Usage, started: float, **extra: Any) -> None:
        self.usage.add(usage)
        if self.on_call is not None:
            self.on_call(
                {
                    "role": role,
                    "provider": self.provider,
                    "seconds": round(time.perf_counter() - started, 2),
                    **extra,
                    **usage.to_dict(),
                }
            )

    # ---------------------------------------------------------- anthropic

    def _ask_anthropic(self, *, role: str, system: str, prompt: str, schema: type[T], effort: str | None) -> tuple[T, Usage]:
        import anthropic

        started = time.perf_counter()
        try:
            response = self._client.messages.parse(
                model=self.model,
                max_tokens=self.max_tokens,
                system=system,
                messages=[{"role": "user", "content": prompt}],
                output_format=schema,
                output_config={"effort": effort or self.effort},
            )
        except anthropic.AuthenticationError as exc:
            raise LLMError("The API key was rejected. Check ANTHROPIC_API_KEY in .env.", fatal=True) from exc
        except anthropic.PermissionDeniedError as exc:
            raise LLMError(f"This key cannot use {self.model}.", fatal=True) from exc
        except anthropic.NotFoundError as exc:
            raise LLMError(f"Model {self.model!r} was not found. Check MODEL_PRIMARY / MODEL_SMALL in .env.", fatal=True) from exc
        except anthropic.BadRequestError as exc:
            raise LLMError(f"The API rejected the request: {exc.message}", fatal=True) from exc
        except anthropic.RateLimitError as exc:
            raise LLMError("Still rate limited after retries. Lower the pace or try again later.", fatal=True) from exc
        except anthropic.APIStatusError as exc:
            raise LLMError(f"API error {exc.status_code}: {exc.message}", fatal=exc.status_code < 500) from exc
        except anthropic.APIConnectionError as exc:
            raise LLMError("Could not reach the API. Check the network connection.", fatal=True) from exc

        u = response.usage
        usage = Usage(
            input_tokens=u.input_tokens or 0,
            output_tokens=u.output_tokens or 0,
            cache_read_tokens=getattr(u, "cache_read_input_tokens", 0) or 0,
            cache_write_tokens=getattr(u, "cache_creation_input_tokens", 0) or 0,
            calls=1,
        )
        self._record(role, usage, started, model=response.model, stop_reason=response.stop_reason,
                     request_id=getattr(response, "_request_id", None))

        if response.stop_reason == "refusal":
            details = getattr(response, "stop_details", None)
            raise LLMRefusal(f"The model declined the {role} request ({getattr(details, 'category', None)}).")
        if response.stop_reason == "max_tokens":
            raise LLMError(f"The {role} reply was cut off at max_tokens={self.max_tokens}.")
        parsed = response.parsed_output
        if parsed is None:
            raise LLMError(f"The {role} reply did not match the expected format.")
        return parsed, usage

    # ------------------------------------------------- OpenAI-compatible

    def _schema_instructions(self, schema: type[BaseModel]) -> str:
        return (
            "\n\nRespond with a single JSON object and nothing else: no prose, no markdown fences. "
            "It must match this JSON schema exactly (use these field names; numbers as numbers):\n"
            + json.dumps(inline_schema(schema), indent=1)
        )

    def _response_format(self, schema: type[BaseModel]) -> dict | None:
        if self.json_mode == "schema":
            return {
                "type": "json_schema",
                "json_schema": {"name": schema.__name__, "schema": inline_schema(schema), "strict": False},
            }
        if self.json_mode == "object":
            return {"type": "json_object"}
        return None

    def _openai_call(self, messages: list[dict], schema: type[BaseModel], effort: str | None) -> Any:
        """One request, falling back to a looser JSON mode if the provider rejects it."""
        import openai

        while True:
            kwargs: dict[str, Any] = {"model": self.model, "messages": messages, "max_tokens": self.max_tokens}
            fmt = self._response_format(schema)
            if fmt is not None:
                kwargs["response_format"] = fmt
            if self.temperature is not None:
                kwargs["temperature"] = self.temperature
            if self.send_effort:
                level = effort or self.effort
                kwargs["reasoning_effort"] = {"xhigh": "high", "max": "high"}.get(level, level)
            try:
                return self._client.chat.completions.create(**kwargs)
            except openai.BadRequestError as exc:
                # Many free providers or models do not support json_schema or
                # json_object. Step down once per mode and remember the result.
                i = JSON_MODES.index(self.json_mode)
                if i + 1 < len(JSON_MODES):
                    self.json_mode = JSON_MODES[i + 1]
                    continue
                raise LLMError(f"The API rejected the request: {_msg(exc)}", fatal=True) from exc
            except openai.AuthenticationError as exc:
                raise LLMError("The API key was rejected. Check LLM_API_KEY (or the provider's key) in .env.", fatal=True) from exc
            except openai.PermissionDeniedError as exc:
                raise LLMError(f"This key cannot use {self.model}: {_msg(exc)}", fatal=True) from exc
            except openai.NotFoundError as exc:
                hint = " For Ollama, run `ollama pull " + self.model + "` first." if "11434" in str(self.base_url) else ""
                raise LLMError(f"Model {self.model!r} was not found at {self.base_url}.{hint}", fatal=True) from exc
            except openai.RateLimitError as exc:
                raise LLMError(
                    "Still rate limited after retries. Free tiers have low limits: set LLM_REQUESTS_PER_MINUTE "
                    f"in .env, or try again later. ({_msg(exc)})", fatal=True) from exc
            except openai.APIStatusError as exc:
                raise LLMError(f"API error {exc.status_code}: {_msg(exc)}", fatal=exc.status_code < 500) from exc
            except openai.APIConnectionError as exc:
                hint = " Is `ollama serve` running?" if "11434" in str(self.base_url) else ""
                raise LLMError(f"Could not reach {self.base_url}.{hint}", fatal=True) from exc

    def _ask_openai(self, *, role: str, system: str, prompt: str, schema: type[T], effort: str | None) -> tuple[T, Usage]:
        messages: list[dict] = [
            {"role": "system", "content": system + self._schema_instructions(schema)},
            {"role": "user", "content": prompt},
        ]
        total = Usage()
        last_error = "no reply"
        for attempt in range(self.parse_retries + 1):
            started = time.perf_counter()
            response = self._openai_call(messages, schema, effort)
            choice = response.choices[0] if response.choices else None
            content = (choice.message.content if choice and choice.message else None) or ""
            finish = choice.finish_reason if choice else None

            u = getattr(response, "usage", None)
            estimated = not (u and (u.prompt_tokens or u.completion_tokens))
            if estimated:
                usage = Usage(
                    input_tokens=sum(_estimate_tokens(m["content"]) for m in messages),
                    output_tokens=_estimate_tokens(content),
                    calls=1,
                )
            else:
                details = getattr(u, "prompt_tokens_details", None)
                cached = (getattr(details, "cached_tokens", 0) or 0) if details else 0
                prompt_t, completion_t = u.prompt_tokens or 0, u.completion_tokens or 0
                # Some providers (Gemini) leave thinking tokens out of
                # completion_tokens but include them in total_tokens. They are
                # real output spend, and Arm B's budget is matched on it.
                hidden = max(0, (getattr(u, "total_tokens", 0) or 0) - prompt_t - completion_t)
                usage = Usage(
                    input_tokens=prompt_t - cached,
                    output_tokens=completion_t + hidden,
                    cache_read_tokens=cached,
                    calls=1,
                )
            total.add(usage)
            self._record(role, usage, started, model=getattr(response, "model", self.model), stop_reason=finish,
                         request_id=getattr(response, "id", None), json_mode=self.json_mode,
                         usage_estimated=estimated, attempt=attempt)

            if finish == "content_filter":
                raise LLMRefusal(f"The provider filtered the {role} reply.")
            refusal = getattr(choice.message, "refusal", None) if choice and choice.message else None
            if refusal:
                raise LLMRefusal(f"The model declined the {role} request: {refusal}")
            if finish == "length":
                raise LLMError(f"The {role} reply was cut off at max_tokens={self.max_tokens}. Raise LLM_MAX_TOKENS.")

            try:
                data = _unwrap_schema_echo(extract_json(content), schema)
                return schema.model_validate(data, context={"require_nonempty": True}), total
            except (json.JSONDecodeError, ValidationError) as exc:
                last_error = str(exc).splitlines()[0][:300]
                # Show the model its own reply and the error, and ask once more.
                messages = messages[:2] + [
                    {"role": "assistant", "content": content[:4000]},
                    {"role": "user", "content": f"That reply was not valid: {last_error}. "
                                                "Answer again with only the JSON object that matches the schema."},
                ]
        raise LLMError(f"The {role} reply did not match the expected format ({last_error}).")


def _unwrap_schema_echo(data: Any, schema: type[BaseModel]) -> Any:
    """Some models copy the schema's shape and put the answer under "properties"."""
    if isinstance(data, dict) and isinstance(data.get("properties"), dict):
        fields = set(schema.model_fields)
        if not fields & set(data) and fields & set(data["properties"]):
            return data["properties"]
    return data


def _msg(exc: Exception) -> str:
    return str(getattr(exc, "message", None) or exc)[:500]
