import pytest
import ai_provider
import asyncio

import ai_provider
from ai_provider import ProviderSpec, load_config, safe_json_loads, TEXT, VISION
from ai_provider import AIConfig, AIUnavailableError


# complete_json and call_ai_json are async now -- a 10-12s vision call held
# the event loop and, with one uvicorn worker, stalled every other request.
# These tests drive them directly rather than through a client, so they get
# thin sync runners; the test bodies below are unchanged by that move.
def complete_json(*args, **kwargs):
    return asyncio.run(ai_provider.complete_json(*args, **kwargs))


def call_ai_json(*args, **kwargs):
    return asyncio.run(ai_provider.call_ai_json(*args, **kwargs))


def test_text_chain_is_gemini_then_groq_when_both_keys_present():
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "GROQ_API_KEY": "q-key",
    })
    assert [p.name for p in cfg.text_chain] == ["gemini", "groq"]


def test_vision_chain_is_gemini_only():
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "GROQ_API_KEY": "q-key",
    })
    assert [p.name for p in cfg.vision_chain] == ["gemini"]
    assert all(p.supports_vision for p in cfg.vision_chain)


def test_groq_only_key_gives_empty_vision_chain():
    cfg = load_config({"GROQ_API_KEY": "q-key"})
    assert [p.name for p in cfg.text_chain] == ["groq"]
    assert cfg.vision_chain == []


def test_models_are_overridable_by_env():
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "GEMINI_TEXT_MODEL": "custom-text",
        "GEMINI_VISION_MODEL": "custom-vision",
    })
    assert cfg.text_chain[0].model == "custom-text"
    assert cfg.vision_chain[0].model == "custom-vision"


def test_primary_provider_can_be_flipped_to_groq():
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "GROQ_API_KEY": "q-key",
        "AI_PRIMARY_PROVIDER": "groq",
    })
    assert [p.name for p in cfg.text_chain] == ["groq", "gemini"]


def test_malformed_ai_timeout_seconds_falls_back_to_default(caplog):
    """A typo'd AI_TIMEOUT_SECONDS must degrade to the default, not raise.

    load_config() runs at import time (main.py reads get_config() at module
    scope), so letting float() raise here would crash the whole app import
    on a config typo -- exactly what BOOT_ERRORS exists to prevent.
    """
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "AI_TIMEOUT_SECONDS": "45s",
    })
    assert cfg.timeout_seconds == ai_provider._DEFAULT_TIMEOUT_SECONDS
    assert "AI_TIMEOUT_SECONDS" in caplog.text


def test_malformed_ai_retries_falls_back_to_default(caplog):
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "AI_RETRIES": "two",
    })
    assert cfg.retries == ai_provider._DEFAULT_RETRIES
    assert "AI_RETRIES" in caplog.text


def test_negative_ai_retries_falls_back_to_default():
    """AI_RETRIES=-1 would otherwise make complete_json's retry loop body
    never run and then `raise last_err` with last_err still None, which
    raises TypeError instead of the real failure. Fall back rather than let
    that surface.
    """
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "AI_RETRIES": "-1",
    })
    assert cfg.retries == ai_provider._DEFAULT_RETRIES


def test_valid_ai_timeout_and_retries_are_still_honored():
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "AI_TIMEOUT_SECONDS": "12.5",
        "AI_RETRIES": "3",
    })
    assert cfg.timeout_seconds == 12.5
    assert cfg.retries == 3


class _StubMessage:
    def __init__(self, content):
        self.content = content


class _StubChoice:
    def __init__(self, content):
        self.message = _StubMessage(content)


class _StubResponse:
    def __init__(self, content):
        self.choices = [_StubChoice(content)]


class _StubCompletions:
    def __init__(self, script):
        self.script = list(script)
        self.calls = []

    async def create(self, **kwargs):
        # Async to match AsyncOpenAI: complete_json awaits this call.
        self.calls.append(kwargs)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return _StubResponse(item)


class _Chat:
    completions: _StubCompletions


class _StubClient:
    def __init__(self, script):
        self.chat = _Chat()
        self.chat.completions = _StubCompletions(script)


SPEC = ProviderSpec(name="gemini", api_key="k", base_url="http://x",
                    model="m", supports_vision=False)


def _factory(script):
    client = _StubClient(script)
    return (lambda spec: client), client


def test_safe_json_loads_parses_plain_json():
    assert safe_json_loads('{"a": 1}') == {"a": 1}


def test_safe_json_loads_recovers_json_embedded_in_prose():
    assert safe_json_loads('here you go: {"a": 1} thanks') == {"a": 1}


def test_safe_json_loads_returns_empty_dict_on_garbage():
    assert safe_json_loads("not json at all") == {}
    assert safe_json_loads("") == {}


def test_complete_json_returns_parsed_payload():
    factory, _ = _factory(['{"merchant": "Cafe"}'])
    out = complete_json(SPEC, [{"role": "user", "content": "x"}],
                        max_tokens=100, temperature=0,
                        timeout_seconds=5, retries=0, client_factory=factory)
    assert out == {"merchant": "Cafe"}


def test_complete_json_requests_json_object_mode():
    factory, client = _factory(['{"a": 1}'])
    complete_json(SPEC, [{"role": "user", "content": "x"}],
                  max_tokens=100, temperature=0,
                  timeout_seconds=5, retries=0, client_factory=factory)
    kwargs = client.chat.completions.calls[0]
    assert kwargs["response_format"] == {"type": "json_object"}
    assert kwargs["model"] == "m"
    assert kwargs["max_tokens"] == 100


def test_complete_json_retries_then_succeeds():
    factory, client = _factory([RuntimeError("boom"), '{"a": 1}'])
    out = complete_json(SPEC, [{"role": "user", "content": "x"}],
                        max_tokens=100, temperature=0,
                        timeout_seconds=5, retries=1, client_factory=factory)
    assert out == {"a": 1}
    assert len(client.chat.completions.calls) == 2


def test_complete_json_raises_after_exhausting_retries():
    factory, _ = _factory([RuntimeError("boom"), RuntimeError("boom again")])
    with pytest.raises(RuntimeError):
        complete_json(SPEC, [{"role": "user", "content": "x"}],
                      max_tokens=100, temperature=0,
                      timeout_seconds=5, retries=1, client_factory=factory)


def test_complete_json_treats_empty_json_as_failure():
    factory, _ = _factory(["not json", "also not json"])
    with pytest.raises(ValueError):
        complete_json(SPEC, [{"role": "user", "content": "x"}],
                      max_tokens=100, temperature=0,
                      timeout_seconds=5, retries=1, client_factory=factory)


GEMINI = ProviderSpec("gemini", "k", "http://g", "gm", False)
GROQ = ProviderSpec("groq", "k", "http://q", "qm", False)
GEMINI_V = ProviderSpec("gemini", "k", "http://g", "gv", True)


def _cfg(text_chain, vision_chain):
    return AIConfig(text_chain=text_chain, vision_chain=vision_chain,
                    timeout_seconds=5, retries=0)


def _multi_factory(by_model):
    """Return a factory serving a different scripted client per model."""
    clients = {model: _StubClient(script) for model, script in by_model.items()}
    return (lambda spec: clients[spec.model]), clients


def test_text_task_uses_primary_when_it_succeeds():
    factory, clients = _multi_factory({"gm": ['{"from": "gemini"}'], "qm": []})
    out = call_ai_json([{"role": "user", "content": "x"}], task=TEXT,
                       max_tokens=50, config=_cfg([GEMINI, GROQ], [GEMINI_V]),
                       client_factory=factory)
    assert out == {"from": "gemini"}
    assert clients["qm"].chat.completions.calls == []


def test_text_task_falls_back_to_groq_when_primary_fails():
    factory, clients = _multi_factory({
        "gm": [RuntimeError("gemini down")],
        "qm": ['{"from": "groq"}'],
    })
    out = call_ai_json([{"role": "user", "content": "x"}], task=TEXT,
                       max_tokens=50, config=_cfg([GEMINI, GROQ], [GEMINI_V]),
                       client_factory=factory)
    assert out == {"from": "groq"}
    assert len(clients["qm"].chat.completions.calls) == 1


def test_text_task_raises_when_every_provider_fails():
    factory, _ = _multi_factory({
        "gm": [RuntimeError("gemini down")],
        "qm": [RuntimeError("groq down")],
    })
    with pytest.raises(AIUnavailableError) as exc:
        call_ai_json([{"role": "user", "content": "x"}], task=TEXT,
                     max_tokens=50, config=_cfg([GEMINI, GROQ], [GEMINI_V]),
                     client_factory=factory)
    assert exc.value.task == TEXT
    assert len(exc.value.failures) == 2


def test_vision_task_does_not_fall_back_to_groq():
    factory, clients = _multi_factory({
        "gv": [RuntimeError("gemini down")],
        "qm": ['{"from": "groq"}'],
    })
    with pytest.raises(AIUnavailableError) as exc:
        call_ai_json([{"role": "user", "content": "x"}], task=VISION,
                     max_tokens=50, config=_cfg([GEMINI, GROQ], [GEMINI_V]),
                     client_factory=factory)
    assert exc.value.task == VISION
    assert clients["qm"].chat.completions.calls == []


def test_vision_task_raises_when_no_vision_provider_configured():
    factory, _ = _multi_factory({"qm": []})
    with pytest.raises(AIUnavailableError):
        call_ai_json([{"role": "user", "content": "x"}], task=VISION,
                     max_tokens=50, config=_cfg([GROQ], []),
                     client_factory=factory)


def test_unknown_task_is_rejected():
    factory, _ = _multi_factory({})
    with pytest.raises(ValueError):
        call_ai_json([{"role": "user", "content": "x"}], task="audio",
                     max_tokens=50, config=_cfg([GEMINI], [GEMINI_V]),
                     client_factory=factory)


from ai_provider import check_models, describe_providers


class _StubModels:
    def __init__(self, ids):
        self._ids = ids

    def list(self):
        return [type("_M", (), {"id": i})() for i in self._ids]


class _CatalogClient:
    def __init__(self, ids):
        self.models = _StubModels(ids)


def test_describe_providers_lists_each_task_and_model():
    rows = describe_providers(_cfg([GEMINI, GROQ], [GEMINI_V]))
    assert {"name": "gemini", "model": "gm", "task": TEXT} in rows
    assert {"name": "groq", "model": "qm", "task": TEXT} in rows
    assert {"name": "gemini", "model": "gv", "task": VISION} in rows


def test_check_models_is_silent_when_every_model_is_reachable():
    factory = lambda spec: _CatalogClient(["gm", "qm", "gv"])
    assert check_models(_cfg([GEMINI, GROQ], [GEMINI_V]), factory) == []


def test_check_models_warns_about_a_missing_model():
    factory = lambda spec: _CatalogClient(["qm", "gv"])
    warnings = check_models(_cfg([GEMINI, GROQ], [GEMINI_V]), factory)
    assert len(warnings) == 1
    assert "gm" in warnings[0]


def test_check_models_warns_when_catalog_cannot_be_read():
    def factory(spec):
        raise RuntimeError("network down")
    warnings = check_models(_cfg([GEMINI], [GEMINI_V]), factory)
    assert warnings and "network down" in warnings[0]


def test_check_models_treats_models_prefix_as_same_model():
    """Gemini's /models endpoint returns IDs like 'models/gemini-3.5-flash',
    but chat/completions requires -- and we correctly configure -- the bare
    form. A naive membership test warns on every healthy boot; comparison
    must normalize the 'models/' prefix away.
    """
    factory = lambda spec: _CatalogClient(["models/gm", "models/qm", "models/gv"])
    assert check_models(_cfg([GEMINI, GROQ], [GEMINI_V]), factory) == []


def test_check_models_still_warns_about_a_genuinely_missing_model_with_prefixed_catalog():
    factory = lambda spec: _CatalogClient(["models/other-model"])
    warnings = check_models(_cfg([GEMINI], []), factory)
    assert len(warnings) == 1
    assert "gm" in warnings[0]


def test_check_models_warns_when_no_provider_is_configured():
    warnings = check_models(_cfg([], []))
    assert warnings
    assert "no ai provider" in warnings[0].lower()


def test_catalog_client_factory_uses_a_short_explicit_timeout():
    """The catalog probe must fail fast with a short explicit timeout."""
    client = ai_provider._catalog_client_factory(SPEC)
    assert client.models.timeout == ai_provider.CATALOG_CHECK_TIMEOUT_SECONDS



# ── embeddings ───────────────────────────────────────────────────────────

class _StubEmbeddingItem:
    def __init__(self, index, embedding):
        self.index = index
        self.embedding = embedding


class _StubEmbeddings:
    def __init__(self, items):
        self._items = items
        self.calls = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        return type("R", (), {"data": self._items})()


class _StubEmbedClient:
    def __init__(self, items):
        self.embeddings = _StubEmbeddings(items)


def _embed_cfg(dims=4):
    spec = ProviderSpec("gemini", "k", "http://g", "gemini-embedding-001", False)
    return AIConfig(text_chain=[spec], vision_chain=[], timeout_seconds=5,
                    retries=0, embed_spec=spec, embed_dimensions=dims)


def test_embedding_index_none_is_treated_as_position_zero():
    """Gemini's OpenAI-compatible endpoint returns index=None for the FIRST
    item and real integers after it.

    Reading None as "unusable" -- the obvious interpretation -- silently
    dropped the first embedding of every batch. A policy came back with one
    fewer vector than it had chunks, so retrieval quietly lost its opening
    section and reported a smaller number in a log line rather than failing.
    """
    items = [_StubEmbeddingItem(None, [0.1, 0.2, 0.3, 0.4]),
             _StubEmbeddingItem(1, [0.5, 0.6, 0.7, 0.8])]
    client = _StubEmbedClient(items)
    out = asyncio.run(ai_provider.embed_texts(
        ["first", "second"], config=_embed_cfg(), client_factory=lambda spec: client))

    assert out[0] == [0.1, 0.2, 0.3, 0.4], "first embedding was dropped"
    assert out[1] == [0.5, 0.6, 0.7, 0.8]


def test_embedding_respects_an_explicit_index_order():
    """A provider that returns items out of order must still align to input."""
    items = [_StubEmbeddingItem(1, [9, 9, 9, 9]),
             _StubEmbeddingItem(0, [1, 1, 1, 1])]
    client = _StubEmbedClient(items)
    out = asyncio.run(ai_provider.embed_texts(
        ["a", "b"], config=_embed_cfg(), client_factory=lambda spec: client))
    assert out == [[1, 1, 1, 1], [9, 9, 9, 9]]


def test_embedding_width_mismatch_yields_no_vectors():
    """Vectors of the wrong width are incomparable with the stored ones and
    Postgres would reject them anyway. Fail as None rather than half-write."""
    items = [_StubEmbeddingItem(None, [0.1, 0.2])]   # 2 dims, config says 4
    client = _StubEmbedClient(items)
    out = asyncio.run(ai_provider.embed_texts(
        ["only"], config=_embed_cfg(dims=4), client_factory=lambda spec: client))
    assert out == [None]


def test_embedding_failure_returns_none_rather_than_raising():
    """A chunk without a vector still participates in keyword search, so a
    partial embedding run must degrade retrieval, not lose the policy."""
    class _Boom:
        class embeddings:
            @staticmethod
            async def create(**kwargs):
                raise RuntimeError("provider down")
    out = asyncio.run(ai_provider.embed_texts(
        ["a", "b"], config=_embed_cfg(), client_factory=lambda spec: _Boom()))
    assert out == [None, None]


def test_embedding_without_a_provider_is_a_typed_error():
    cfg = AIConfig(text_chain=[], vision_chain=[], timeout_seconds=5, retries=0,
                   embed_spec=None)
    with pytest.raises(AIUnavailableError):
        asyncio.run(ai_provider.embed_texts(["a"], config=cfg))


def test_nvidia_provider_configured_when_key_present():
    cfg = load_config({
        "NVIDIA_API_KEY": "nv-key",
    })
    assert [p.name for p in cfg.text_chain] == ["nvidia"]
    assert cfg.text_chain[0].base_url == ai_provider.NVIDIA_BASE_URL
    assert cfg.text_chain[0].model == ai_provider._DEFAULT_NVIDIA_TEXT_MODEL


def test_nvidia_primary_provider_ordering():
    cfg = load_config({
        "GEMINI_API_KEY": "g-key",
        "GROQ_API_KEY": "q-key",
        "NVIDIA_API_KEY": "nv-key",
        "AI_PRIMARY_PROVIDER": "nvidia",
    })
    assert [p.name for p in cfg.text_chain] == ["nvidia", "gemini", "groq"]


def test_nvidia_vision_model_configured():
    cfg = load_config({
        "NVIDIA_API_KEY": "nv-key",
        "NVIDIA_VISION_MODEL": "meta/llama-3.2-11b-vision-instruct",
    })
    assert len(cfg.vision_chain) == 1
    assert cfg.vision_chain[0].name == "nvidia"
    assert cfg.vision_chain[0].model == "meta/llama-3.2-11b-vision-instruct"
    assert cfg.vision_chain[0].supports_vision is True

