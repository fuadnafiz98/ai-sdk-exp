"""Model catalog and provider resolution.

AI Gateway is the default provider. Anthropic models can also run on the
Anthropic API directly. OpenRouter uses the SDK's native
provider when the installed `ai` has one, and otherwise its
OpenAI-compatible Chat Completions API.
"""

from __future__ import annotations

import dataclasses
import functools
import os
from typing import Literal

import ai
from ai.providers.openai import OpenAIChatCompletionsProtocol

try:
    from ai.providers.openrouter import OpenRouterProvider
except ImportError:  # `ai` releases without the native OpenRouter provider
    OpenRouterProvider = None

type ProviderId = Literal["gateway", "anthropic", "openrouter"]

PROVIDER_IDS: tuple[ProviderId, ...] = ("gateway", "anthropic", "openrouter")
PROVIDER_ENV: dict[ProviderId, str] = {
    "gateway": "AI_GATEWAY_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
}

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"


@dataclasses.dataclass(frozen=True)
class ModelInfo:
    key: str
    name: str
    vendor: str
    context_window: int
    gateway_id: str | None
    openrouter_id: str | None
    anthropic_id: str | None = None
    always_thinks: bool = False

    def provider_model_id(self, provider: ProviderId) -> str | None:
        return {
            "gateway": self.gateway_id,
            "anthropic": self.anthropic_id,
            "openrouter": self.openrouter_id,
        }[provider]


MODELS: list[ModelInfo] = [
    ModelInfo(
        "claude-sonnet-5.5",
        "Claude Sonnet 5.5",
        "anthropic",
        1_000_000,
        "anthropic/claude-sonnet-5.5",
        "anthropic/claude-sonnet-5.5",
        anthropic_id="claude-sonnet-5-5",
    ),
    ModelInfo(
        "claude-opus-5.5",
        "Claude Opus 5.5",
        "anthropic",
        1_000_000,
        "anthropic/claude-opus-5.5",
        "anthropic/claude-opus-5.5",
        anthropic_id="claude-opus-5-5",
        always_thinks=True,
    ),
    ModelInfo(
        "claude-haiku-5.5",
        "Claude Haiku 5.5",
        "anthropic",
        1_000_000,
        "anthropic/claude-haiku-5.5",
        "anthropic/claude-haiku-5.5",
        anthropic_id="claude-haiku-5-5",
    ),
    ModelInfo(
        "gpt-5.5",
        "GPT-5.5",
        "openai",
        1_000_000,
        "openai/gpt-5.5",
        "openai/gpt-5.5",
    ),
    ModelInfo(
        "gpt-5.4-mini",
        "GPT-5.4 mini",
        "openai",
        400_000,
        "openai/gpt-5.4-mini",
        "openai/gpt-5.4-mini",
    ),
    ModelInfo(
        "gemini-3.8-flash",
        "Gemini 3.8 Flash",
        "google",
        1_000_000,
        "google/gemini-3.8-flash",
        "google/gemini-3.8-flash",
    ),
    ModelInfo(
        "kimi-k3",
        "Kimi K3",
        "moonshotai",
        1_000_000,
        "moonshotai/kimi-k3",
        "moonshotai/kimi-k3",
    ),
    ModelInfo(
        "glm-5.4",
        "GLM 5.4",
        "zai",
        1_048_576,
        "zai/glm-5.4",
        "z-ai/glm-5.4",
    ),
    ModelInfo(
        "deepseek-v4.1-flash",
        "DeepSeek V4.1 Flash",
        "deepseek",
        1_048_576,
        "deepseek/deepseek-v4.1-flash",
        "deepseek/deepseek-v4.1-flash",
    ),
]

MODELS_BY_KEY = {m.key: m for m in MODELS}


def provider_status() -> list[dict[str, object]]:
    return [
        {
            "id": "gateway",
            "name": "Vercel AI Gateway",
            "configured": bool(
                os.environ.get("AI_GATEWAY_API_KEY")
                or os.environ.get("VERCEL_OIDC_TOKEN")
            ),
        },
        {
            "id": "anthropic",
            "name": "Anthropic",
            "configured": bool(os.environ.get("ANTHROPIC_API_KEY")),
        },
        {
            "id": "openrouter",
            "name": "OpenRouter",
            "configured": bool(os.environ.get("OPENROUTER_API_KEY")),
        },
    ]


def _configured(provider: ProviderId) -> bool:
    return bool(next(p for p in provider_status() if p["id"] == provider)["configured"])


def default_provider() -> ProviderId:
    """The configured default, else the first provider that has a key."""
    configured = os.environ.get("HARNESS_DEFAULT_PROVIDER")
    if configured in PROVIDER_IDS:
        return configured  # type: ignore[return-value]
    return next((p for p in PROVIDER_IDS if _configured(p)), "gateway")


# Reasoning efforts each provider accepts. Claude 5 adds xhigh and max on
# the Anthropic API; the gateways only pass the common three through.
_BASE_EFFORTS = ("off", "low", "medium", "high")
EFFORTS: dict[str, tuple[str, ...]] = {
    "anthropic": (*_BASE_EFFORTS, "xhigh", "max"),
    "gateway": _BASE_EFFORTS,
    "openrouter": _BASE_EFFORTS,
}


def efforts_for(provider: str) -> tuple[str, ...]:
    return EFFORTS.get(provider, _BASE_EFFORTS)


def auto_approve_allowed() -> bool:
    """Whether the UI may turn off approval for commands and file writes.

    Commands run on this machine with your user's permissions, and fetched
    pages or uploads can carry prompt injections, so this is off unless the
    operator opts in.
    """
    return os.environ.get("HARNESS_ALLOW_AUTO_APPROVE") == "1"


def default_model() -> str:
    return os.environ.get("HARNESS_DEFAULT_MODEL", MODELS[0].key)


@functools.cache
def _openrouter_provider() -> ai.Provider:  # type: ignore[type-arg]
    api_key = os.environ.get("OPENROUTER_API_KEY")
    if not api_key:
        raise ProviderNotConfiguredError("openrouter")
    if OpenRouterProvider is not None:
        return OpenRouterProvider(api_key_value=api_key, app_name="Agent Harness")
    return ai.get_provider(
        "openai",
        base_url=OPENROUTER_BASE_URL,
        api_key=api_key,
        headers={"X-Title": "Agent Harness"},
    )


class ProviderNotConfiguredError(Exception):
    def __init__(self, provider: str) -> None:
        env = PROVIDER_ENV.get(provider, "AI_GATEWAY_API_KEY")  # type: ignore[call-overload]
        super().__init__(
            f"The {provider} provider has no API key. Set {env} in "
            "apps/agent/.env and restart the backend."
        )
        self.provider = provider


def resolve(model_key: str, provider: ProviderId) -> tuple[ai.Model, ModelInfo]:
    """Turn a catalog key (or a raw provider model ID) into a model."""
    info = MODELS_BY_KEY.get(model_key) or ModelInfo(
        model_key, model_key, model_key.split("/")[0], 0, model_key, model_key
    )
    model_id = info.provider_model_id(provider)
    if model_id is None:
        raise ValueError(f"{info.name} is not available on {provider}")

    if provider == "openrouter":
        protocol = None if OpenRouterProvider else OpenAIChatCompletionsProtocol()
        model = ai.Model(
            id=model_id, provider=_openrouter_provider(), protocol=protocol
        )
        return model, info

    if not _configured(provider):
        raise ProviderNotConfiguredError(provider)
    if provider == "anthropic":
        return ai.get_model(f"anthropic:{model_id}"), info
    return ai.get_model(f"gateway:{model_id}"), info
