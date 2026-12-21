"""Provider-agnostic JSON completions with primary/fallback dispatch.

Gemini, Groq, and NVIDIA NIM all expose REST chat completion endpoints.
This module uses `httpx` directly for all API communication. No external AI SDK
or OpenAI package is used.

Callers name a task ("text" or "vision"), never a model. Model names live here
and in configuration only.
"""
from __future__ import annotations

import asyncio
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
import json
import logging
import os
import re
from typing import Any

import httpx

logger = logging.getLogger(__name__)

TEXT = "text"
VISION = "vision"
EMBED = "embed"

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
GROQ_BASE_URL = "https://api.groq.com/openai/v1"
NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"

# Verified against live accounts:
#   Gemini: gemini-3.6-flash is active and verified for text and receipt vision OCR.
#   Groq: qwen/qwen3.8-27b provides ultra-fast text fallback.
#   NVIDIA NIM: meta/llama-3.3-70b-instruct provides high-accuracy Llama text reasoning.
#               meta/llama-3.2-11b-vision-instruct provides optional multimodal receipt vision.
_DEFAULT_GEMINI_TEXT_MODEL = "gemini-3.5-flash-lite"
_DEFAULT_GEMINI_VISION_MODEL = "gemini-3.5-flash-lite"
_DEFAULT_GROQ_TEXT_MODEL = "qwen/qwen3.8-27b"
_DEFAULT_NVIDIA_TEXT_MODEL = "meta/llama-3.3-70b-instruct"
_DEFAULT_NVIDIA_VISION_MODEL = "meta/llama-3.2-11b-vision-instruct"

# Embeddings are Gemini-only: the Groq account exposes no embedding model.
# gemini-embedding-001 serves the /embeddings endpoint at the Gemini base URL.
# Its native width is 3072; 768 is one of the three supported truncations and
# is what db/005_policy_chunks.sql declares.
_DEFAULT_GEMINI_EMBED_MODEL = "gemini-embedding-001"
_DEFAULT_EMBED_DIMENSIONS = 768

# Vision calls measured at ~10-12s, with occasional outliers, so the timeout
# is set generously to prevent prematurely dropping OCR calls.
_DEFAULT_TIMEOUT_SECONDS = 45.0
_DEFAULT_RETRIES = 1

# The catalog probe in check_models() is a boot-time health check, not a
# user-facing completion, so it must fail fast rather than block startup.
CATALOG_CHECK_TIMEOUT_SECONDS = 5.0


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    api_key: str
    base_url: str
    model: str
    supports_vision: bool


@dataclass(frozen=True)
class AIConfig:
    text_chain: list[ProviderSpec]
    vision_chain: list[ProviderSpec]
    timeout_seconds: float
    retries: int
    embed_spec: ProviderSpec | None = None
    embed_dimensions: int = _DEFAULT_EMBED_DIMENSIONS


def load_config(env: Mapping[str, str]) -> AIConfig:
    gemini_key = (env.get("GEMINI_API_KEY") or "").strip()
    groq_key = (env.get("GROQ_API_KEY") or "").strip()
    nvidia_key = (env.get("NVIDIA_API_KEY") or env.get("NVIDIA_LLAMA_API_KEY") or "").strip()

    gemini_text = gemini_vision = gemini_embed = None
    if gemini_key:
        gemini_embed = ProviderSpec(
            name="gemini",
            api_key=gemini_key,
            base_url=GEMINI_BASE_URL,
            model=(env.get("GEMINI_EMBED_MODEL") or _DEFAULT_GEMINI_EMBED_MODEL).strip(),
            supports_vision=False,
        )
        gemini_text = ProviderSpec(
            name="gemini",
            api_key=gemini_key,
            base_url=GEMINI_BASE_URL,
            model=(env.get("GEMINI_TEXT_MODEL") or _DEFAULT_GEMINI_TEXT_MODEL).strip(),
            supports_vision=False,
        )
        gemini_vision = ProviderSpec(
            name="gemini",
            api_key=gemini_key,
            base_url=GEMINI_BASE_URL,
            model=(env.get("GEMINI_VISION_MODEL") or _DEFAULT_GEMINI_VISION_MODEL).strip(),
            supports_vision=True,
        )

    groq_text = None
    if groq_key:
        groq_text = ProviderSpec(
            name="groq",
            api_key=groq_key,
            base_url=GROQ_BASE_URL,
            model=(env.get("GROQ_TEXT_MODEL") or _DEFAULT_GROQ_TEXT_MODEL).strip(),
            supports_vision=False,
        )

    nvidia_text = nvidia_vision = None
    if nvidia_key:
        nvidia_text = ProviderSpec(
            name="nvidia",
            api_key=nvidia_key,
            base_url=NVIDIA_BASE_URL,
            model=(env.get("NVIDIA_TEXT_MODEL") or _DEFAULT_NVIDIA_TEXT_MODEL).strip(),
            supports_vision=False,
        )
        nvidia_vision_model = (env.get("NVIDIA_VISION_MODEL") or "").strip()
        if nvidia_vision_model:
            nvidia_vision = ProviderSpec(
                name="nvidia",
                api_key=nvidia_key,
                base_url=NVIDIA_BASE_URL,
                model=nvidia_vision_model,
                supports_vision=True,
            )

    candidates = [p for p in (gemini_text, groq_text, nvidia_text) if p is not None]
    primary = (env.get("AI_PRIMARY_PROVIDER") or "gemini").strip().lower()
    if primary in {"groq", "nvidia", "gemini"}:
        candidates.sort(key=lambda p: 0 if p.name == primary else 1)
    text_chain = candidates

    vision_chain = [p for p in (gemini_vision, nvidia_vision) if p is not None]

    return AIConfig(
        text_chain=text_chain,
        vision_chain=vision_chain,
        timeout_seconds=_parse_float(
            "AI_TIMEOUT_SECONDS", env.get("AI_TIMEOUT_SECONDS"), _DEFAULT_TIMEOUT_SECONDS
        ),
        retries=_parse_int("AI_RETRIES", env.get("AI_RETRIES"), _DEFAULT_RETRIES),
        embed_spec=gemini_embed,
        embed_dimensions=_parse_int(
            "GEMINI_EMBED_DIMENSIONS",
            env.get("GEMINI_EMBED_DIMENSIONS"),
            _DEFAULT_EMBED_DIMENSIONS,
        ),
    )


def _parse_float(name: str, raw: str | None, default: float) -> float:
    if raw is None or not raw.strip():
        return default
    try:
        val = float(raw)
        if val <= 0:
            logger.warning(
                "%s=%r is not positive; falling back to default %s",
                name, raw, default,
            )
            return default
        return val
    except ValueError:
        logger.warning(
            "%s=%r is not a valid number; falling back to default %s",
            name, raw, default,
        )
        return default


def _parse_int(name: str, raw: str | None, default: int) -> int:
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw)
    except ValueError:
        logger.warning(
            "%s=%r is not a valid integer; falling back to default %s",
            name, raw, default,
        )
        return default
    if value < 0:
        logger.warning(
            "%s=%r is negative, which would break the retry loop; falling back to default %s",
            name, raw, default,
        )
        return default
    return value


def safe_json_loads(raw_text: str | None) -> dict:
    """Parse a model's JSON reply, tolerating prose or markdown code blocks wrapped around it."""
    if not raw_text:
        return {}
    text = str(raw_text).strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except (json.JSONDecodeError, TypeError, ValueError):
        m = re.search(r"\{[\s\S]*\}", text)
        if m:
            try:
                parsed = json.loads(m.group(0))
                return parsed if isinstance(parsed, dict) else {}
            except (json.JSONDecodeError, TypeError, ValueError):
                return {}
    return {}


# ── Native HTTPX Client Layer (Zero Third-Party AI SDK Dependencies) ──


@dataclass
class _Message:
    content: str | None = None
    role: str = "assistant"


@dataclass
class _Choice:
    message: _Message
    finish_reason: str | None = None


@dataclass
class _ChatCompletionResponse:
    choices: list[_Choice]


class _ChatCompletions:
    def __init__(self, spec: ProviderSpec):
        self.spec = spec

    async def create(
        self,
        model: str,
        messages: Sequence[dict],
        response_format: dict | None = None,
        temperature: float = 0.0,
        max_tokens: int | None = None,
        timeout: float = _DEFAULT_TIMEOUT_SECONDS,
    ) -> _ChatCompletionResponse:
        url = f"{self.spec.base_url.rstrip('/')}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.spec.api_key}",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "model": model,
            "messages": list(messages),
            "temperature": temperature,
        }
        if response_format is not None:
            payload["response_format"] = response_format
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens

        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()

        choices = []
        for c in data.get("choices", []):
            msg = c.get("message", {})
            content = msg.get("content")
            role = msg.get("role", "assistant")
            finish_reason = c.get("finish_reason")
            choices.append(
                _Choice(
                    message=_Message(content=content, role=role),
                    finish_reason=finish_reason,
                )
            )
        return _ChatCompletionResponse(choices=choices)


@dataclass
class _ModelItem:
    id: str


class _Models:
    def __init__(self, spec: ProviderSpec, timeout: float = CATALOG_CHECK_TIMEOUT_SECONDS):
        self.spec = spec
        self.timeout = timeout

    def list(self) -> list[_ModelItem]:
        url = f"{self.spec.base_url.rstrip('/')}/models"
        headers = {"Authorization": f"Bearer {self.spec.api_key}"}
        with httpx.Client(timeout=self.timeout) as client:
            resp = client.get(url, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        models_data = data.get("data", [])
        return [_ModelItem(id=m.get("id", "")) for m in models_data]


@dataclass
class _EmbeddingItem:
    index: int | None
    embedding: list[float] | None


@dataclass
class _EmbeddingResponse:
    data: list[_EmbeddingItem]


class _Embeddings:
    def __init__(self, spec: ProviderSpec):
        self.spec = spec

    async def create(
        self,
        model: str,
        input: Sequence[str],
        dimensions: int | None = None,
        timeout: float = _DEFAULT_TIMEOUT_SECONDS,
    ) -> _EmbeddingResponse:
        url = f"{self.spec.base_url.rstrip('/')}/embeddings"
        headers = {
            "Authorization": f"Bearer {self.spec.api_key}",
            "Content-Type": "application/json",
        }
        payload: dict[str, Any] = {
            "model": model,
            "input": list(input),
        }
        if dimensions is not None:
            payload["dimensions"] = dimensions

        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()

        items = []
        for item in data.get("data", []):
            items.append(_EmbeddingItem(
                index=item.get("index"),
                embedding=item.get("embedding"),
            ))
        return _EmbeddingResponse(data=items)


class HTTPClient:
    """Lightweight HTTP client for AI REST endpoints (Gemini, Groq, NVIDIA NIM)."""

    def __init__(self, spec: ProviderSpec, timeout: float = _DEFAULT_TIMEOUT_SECONDS):
        self.spec = spec
        self.chat = type("_Chat", (), {"completions": _ChatCompletions(spec)})()
        self.models = _Models(spec, timeout=timeout)
        self.embeddings = _Embeddings(spec)


@lru_cache(maxsize=8)
def _default_client_factory(spec: ProviderSpec) -> HTTPClient:
    """One reusable client per provider using httpx."""
    return HTTPClient(spec)


def _catalog_client_factory(spec: ProviderSpec) -> HTTPClient:
    """Catalog probe client with short timeout."""
    return HTTPClient(spec, timeout=CATALOG_CHECK_TIMEOUT_SECONDS)


async def complete_json(
    spec: ProviderSpec,
    messages: Sequence[dict],
    max_tokens: int,
    temperature: float,
    timeout_seconds: float,
    retries: int,
    client_factory: Callable[[ProviderSpec], Any] = _default_client_factory,
) -> dict:
    """One provider, with retries. Raises the last error if every attempt fails."""
    client = client_factory(spec)
    last_err: Exception | None = None

    for attempt in range(retries + 1):
        try:
            resp = await client.chat.completions.create(
                model=spec.model,
                messages=list(messages),
                response_format={"type": "json_object"},
                temperature=temperature,
                max_tokens=max_tokens,
                timeout=timeout_seconds,
            )
            content = resp.choices[0].message.content if resp.choices else None
            parsed = safe_json_loads(content)
            if isinstance(parsed, dict) and parsed:
                return parsed
            finish_reason = getattr(resp.choices[0], "finish_reason", None) if resp.choices else None
            if finish_reason == "length":
                raise ValueError(
                    f"{spec.name}/{spec.model} hit max_tokens limit ({max_tokens}) during reasoning; output was truncated"
                )
            raise ValueError(f"{spec.name}/{spec.model} returned empty or invalid JSON")
        except Exception as e:
            last_err = e
            if attempt < retries:
                backoff = 1.0 * (2 ** attempt)
                logger.warning(
                    "%s/%s failed on attempt %d: %s. Retrying in %.1fs...",
                    spec.name, spec.model, attempt + 1, e, backoff,
                )
                await asyncio.sleep(backoff)
                continue
            break

    if last_err is not None:
        raise last_err
    raise RuntimeError(f"{spec.name}/{spec.model} failed without an error")


_ACTIVE_CONFIG: AIConfig | None = None


class AIUnavailableError(RuntimeError):
    """Every provider for a task failed. Callers map this to a 503."""

    def __init__(self, task: str, failures: list[str]):
        self.task = task
        self.failures = failures
        super().__init__(
            f"All providers failed for task={task}: " + "; ".join(failures)
        )


def get_config() -> AIConfig:
    """Process-wide config, loaded once from the environment."""
    global _ACTIVE_CONFIG
    if _ACTIVE_CONFIG is None:
        _ACTIVE_CONFIG = load_config(os.environ)
    return _ACTIVE_CONFIG


async def call_ai_json(
    messages: Sequence[dict],
    task: str,
    max_tokens: int,
    temperature: float = 0,
    config: AIConfig | None = None,
    client_factory: Callable[[ProviderSpec], Any] | None = None,
) -> dict:
    """Run a JSON completion for a task, trying each provider in turn.

    Text tasks fall back across configured providers (Gemini -> Groq -> NVIDIA).
    Vision tasks run on Gemini (and NVIDIA vision if configured).
    """
    cfg = config or get_config()
    if task == TEXT:
        chain = cfg.text_chain
    elif task == VISION:
        chain = cfg.vision_chain
    else:
        raise ValueError(f"Unknown task: {task!r}")

    kwargs = {}
    if client_factory is not None:
        kwargs["client_factory"] = client_factory

    failures: list[str] = []
    for spec in chain:
        try:
            result = await complete_json(
                spec,
                messages,
                max_tokens=max_tokens,
                temperature=temperature,
                timeout_seconds=cfg.timeout_seconds,
                retries=cfg.retries,
                **kwargs,
            )
            if failures:
                logger.warning(
                    "ai task=%s served by fallback %s/%s after %d failure(s)",
                    task, spec.name, spec.model, len(failures),
                )
            else:
                logger.info("ai task=%s served by %s/%s", task, spec.name, spec.model)
            return result
        except Exception as e:
            failures.append(f"{spec.name}/{spec.model}: {e}")
            logger.warning(
                "ai provider failed task=%s %s/%s: %s",
                task, spec.name, spec.model, e,
            )

    if not chain:
        failures.append(f"no provider configured for task={task}")
    raise AIUnavailableError(task, failures)


async def embed_texts(
    texts: Sequence[str],
    config: AIConfig | None = None,
    client_factory: Callable[[ProviderSpec], Any] | None = None,
) -> list[list[float] | None]:
    """Embed a batch of texts, one API call for the whole batch.

    Returns a list positionally aligned with `texts`, holding None where an
    embedding could not be produced.
    """
    if not texts:
        return []

    cfg = config or get_config()
    spec = cfg.embed_spec
    if spec is None:
        raise AIUnavailableError(EMBED, ["no embedding provider configured (needs GEMINI_API_KEY)"])

    factory = client_factory or _default_client_factory
    client = factory(spec)

    try:
        resp = await client.embeddings.create(
            model=spec.model,
            input=list(texts),
            dimensions=cfg.embed_dimensions,
        )
    except Exception as e:
        logger.warning(
            "embedding batch of %d failed on %s/%s: %s",
            len(texts), spec.name, spec.model, e,
        )
        return [None] * len(texts)

    out: list[list[float] | None] = [None] * len(texts)
    for position, item in enumerate(getattr(resp, "data", None) or []):
        idx = getattr(item, "index", None)
        if not isinstance(idx, int):
            idx = position
        vec = getattr(item, "embedding", None)
        if vec is None or not (0 <= idx < len(out)):
            continue
        if len(vec) != cfg.embed_dimensions:
            logger.error(
                "embedding width %d does not match configured %d; check GEMINI_EMBED_DIMENSIONS",
                len(vec), cfg.embed_dimensions,
            )
            return [None] * len(texts)
        out[idx] = list(vec)
    return out


def describe_providers(config: AIConfig | None = None) -> list[dict]:
    cfg = config or get_config()
    rows: list[dict[str, Any]] = [
        {"name": s.name, "model": s.model, "task": TEXT} for s in cfg.text_chain
    ]
    rows += [
        {"name": s.name, "model": s.model, "task": VISION} for s in cfg.vision_chain
    ]
    if cfg.embed_spec is not None:
        rows.append({
            "name": cfg.embed_spec.name,
            "model": cfg.embed_spec.model,
            "task": EMBED,
            "dimensions": cfg.embed_dimensions,
        })
    return rows


def _normalize_model_id(model_id: str) -> str:
    """Normalize a model id for catalog comparison only."""
    return model_id.removeprefix("models/")


def check_models(
    config: AIConfig | None = None,
    client_factory: Callable[[ProviderSpec], Any] | None = None,
) -> list[str]:
    """Warn about configured models the account cannot actually reach."""
    cfg = config or get_config()

    if not cfg.text_chain and not cfg.vision_chain:
        return [
            "no AI provider is configured: set GEMINI_API_KEY, GROQ_API_KEY, or NVIDIA_API_KEY"
        ]

    factory = client_factory or _catalog_client_factory

    warnings: list[str] = []
    catalogs: dict[str, set[str]] = {}

    specs = list(cfg.text_chain) + list(cfg.vision_chain)
    if cfg.embed_spec is not None:
        specs.append(cfg.embed_spec)

    for spec in specs:
        if spec.name not in catalogs:
            try:
                client = factory(spec)
                catalogs[spec.name] = {
                    _normalize_model_id(m.id) for m in client.models.list()
                }
            except Exception as e:
                warnings.append(f"could not read {spec.name} model catalog: {e}")
                catalogs[spec.name] = set()
                continue
        available = catalogs[spec.name]
        norm_model = _normalize_model_id(spec.model)
        if available and norm_model not in available:
            warnings.append(
                f"{spec.name} model {spec.model!r} is not in the account's catalog"
            )
    return warnings
