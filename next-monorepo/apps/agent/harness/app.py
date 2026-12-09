"""FastAPI app: AI SDK UI compatible chat endpoint plus workspace APIs."""

from __future__ import annotations

import base64
import contextlib
import dataclasses
import json
import logging
import os
import shutil
import time
import urllib.parse
from collections.abc import AsyncGenerator, Awaitable, Callable
from pathlib import Path
from typing import Any, Literal

import ai
import dotenv
import fastapi
import fastapi.middleware.trustedhost
import fastapi.responses
import pydantic
from ai.types.usage import Usage
from ai.ui.ai_sdk import inbound_messages, outbound_stream, ui_events

dotenv.load_dotenv()

from . import config, store
from .agent import build_agent
from .workspace import Workspace, WorkspaceError

log = logging.getLogger("harness")

# ai 0.10.3 bug: when history is replayed, a tool result that isn't a dict
# is wrapped as {"value": ...}, and then fails validation against the
# tool's own return type (str, list...). Every follow-up after such a tool
# call fails. Keep the value as the tool returned it.
inbound_messages._normalize_tool_result = lambda output: output

app = fastapi.FastAPI(title="Agent Harness")
# A DNS-rebinding page reaches this port under its own host name.
app.add_middleware(
    fastapi.middleware.trustedhost.TrustedHostMiddleware,
    allowed_hosts=os.environ.get(
        "HARNESS_ALLOWED_HOSTS", "127.0.0.1,localhost,[::1]"
    ).split(","),
)

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def reject_cross_site(
    request: fastapi.Request,
    call_next: Callable[[fastapi.Request], Awaitable[fastapi.Response]],
) -> fastapi.Response:
    """Block browsers on other sites from driving the API (CSRF).

    The web app reaches this backend through its server-side proxy, which
    sends no Origin header. A browser calling the backend directly does,
    so any request carrying an Origin (or a cross-site Sec-Fetch-Site) is
    refused. Changing requests must also be JSON, which a cross-site form
    cannot send without a CORS preflight.
    """
    if request.headers.get("origin") or request.headers.get("sec-fetch-site") in (
        "cross-site",
        "same-site",
    ):
        return fastapi.responses.JSONResponse(
            {"detail": "Cross-origin requests are not allowed"}, status_code=403
        )
    content_type = request.headers.get("content-type", "")
    needs_json = request.method != "DELETE" or content_type
    if (
        request.method in UNSAFE_METHODS
        and needs_json
        and not content_type.startswith("application/json")
    ):
        return fastapi.responses.JSONResponse(
            {"detail": "Expected application/json"}, status_code=415
        )
    return await call_next(request)


class ChatRequest(pydantic.BaseModel):
    model_config = pydantic.ConfigDict(populate_by_name=True)

    id: str
    messages: list[dict[str, Any]]
    model: str | None = None
    provider: config.ProviderId | None = None
    effort: Literal["off", "low", "medium", "high", "xhigh", "max"] = "medium"
    web_search: bool = pydantic.Field(default=False, alias="webSearch")
    auto_approve: bool = pydantic.Field(default=False, alias="autoApprove")


UI_MESSAGES = pydantic.TypeAdapter(list[ai.ui.ai_sdk.UIMessage])
INLINE_MEDIA = ("image/", "application/pdf")


def ingest_uploads(
    ws: Workspace, messages: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Save attached data files into the workspace.

    Images and PDFs go to the model as-is. Other files (CSV, Excel, text)
    are written to uploads/ and replaced by a note, so the agent works with
    them through its tools instead of the prompt.
    """
    out = []
    for message in messages:
        if message.get("role") != "user":
            out.append(message)
            continue
        parts = []
        for part in message.get("parts", []):
            media_type = str(part.get("mediaType", ""))
            url = str(part.get("url", ""))
            if (
                part.get("type") != "file"
                or media_type.startswith(INLINE_MEDIA)
                or not url.startswith("data:")
            ):
                parts.append(part)
                continue
            header, _, payload = url.partition(",")
            data = (
                base64.b64decode(payload)
                if header.endswith(";base64")
                else urllib.parse.unquote_to_bytes(payload)
            )
            name = Path(str(part.get("filename") or "upload")).name
            ws.write_bytes(f"uploads/{name}", data)
            parts.append(
                {
                    "type": "text",
                    "text": (
                        f"[Attached file saved to the workspace at uploads/{name} "
                        f"({len(data):,} bytes, {media_type or 'unknown type'}).]"
                    ),
                }
            )
        out.append({**message, "parts": parts})
    return out


UNFINISHED_TOOL_STATES = {"input-streaming", "input-available", "approval-requested"}


def drop_unfinished_tools(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remove tool calls that never got a result.

    A run the user stopped (or steered away from) can leave a tool call
    half written or waiting for approval. Models reject a call with no
    result, so those parts are dropped before the history is replayed.
    Only the last message can still be waiting for an approval answer,
    and that one is kept when it has been answered.
    """
    out = []
    for message in messages:
        if message.get("role") != "assistant":
            out.append(message)
            continue
        parts = [
            part
            for part in message.get("parts", [])
            if not (
                str(part.get("type", "")).startswith(("tool-", "dynamic-tool"))
                and part.get("state") in UNFINISHED_TOOL_STATES
            )
        ]
        out.append({**message, "parts": parts})
    return out


def _chars(value: object) -> int:
    try:
        return len(json.dumps(value, default=str))
    except (TypeError, ValueError):
        return len(str(value))


def _tool_chars(tool: object) -> int:
    inner = getattr(tool, "tool", tool)
    dump = getattr(inner, "model_dump", None)
    if callable(dump):
        with contextlib.suppress(Exception):  # provider tools may not serialise
            return _chars(dump(mode="json", exclude_none=True))
    return _chars(str(inner))


def context_breakdown(
    system_prompt: str, tools: list[Any], input_tokens: int
) -> dict[str, int]:
    """Split the last prompt into system prompt, tools and conversation.

    Tokens for the system prompt and tool definitions are estimated from
    their size (about 3.5 characters a token); the conversation is the
    rest of the prompt the provider reported.
    """
    system = round(len(system_prompt) / 3.5)
    tool_tokens = round(sum(_tool_chars(t) for t in tools) / 3.5)
    if input_tokens and system + tool_tokens > input_tokens:
        scale = input_tokens / (system + tool_tokens)
        system, tool_tokens = round(system * scale), round(tool_tokens * scale)
    return {
        "system": system,
        "tools": tool_tokens,
        "messages": max(0, input_tokens - system - tool_tokens),
    }


class SaveRequest(pydantic.BaseModel):
    messages: list[dict[str, Any]]


def _chat_id(chat_id: str) -> str:
    if not store.valid_id(chat_id):
        raise fastapi.HTTPException(400, "Invalid chat id")
    return chat_id


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/config")
async def get_config() -> dict[str, Any]:
    return {
        "providers": config.provider_status(),
        "defaultProvider": config.default_provider(),
        "defaultModel": config.default_model(),
        "autoApproveAllowed": config.auto_approve_allowed(),
        "efforts": {p: list(config.efforts_for(p)) for p in config.PROVIDER_IDS},
        "models": [
            {
                "id": m.key,
                "name": m.name,
                "vendor": m.vendor,
                "contextWindow": m.context_window,
                "providers": [p for p in config.PROVIDER_IDS if m.provider_model_id(p)],
            }
            for m in config.MODELS
        ],
    }


def _usage_json(usage: Usage, provider: str) -> dict[str, int | None]:
    input_tokens = _input_tokens(usage, provider)
    return {
        "inputTokens": input_tokens,
        "outputTokens": usage.output_tokens,
        "reasoningTokens": usage.reasoning_tokens,
        "cachedInputTokens": usage.cache_read_tokens,
        "cacheWriteTokens": usage.cache_write_tokens,
        "totalTokens": input_tokens + (usage.output_tokens or 0),
    }


def _input_tokens(usage: Usage, provider: str) -> int:
    """Total prompt tokens, including any written to the prompt cache.

    The SDK's Anthropic provider counts cache reads in input_tokens but
    leaves out cache writes, so a cached first turn would look tiny.
    """
    tokens = usage.input_tokens or 0
    if provider == "anthropic":
        tokens += usage.cache_write_tokens or 0
    return tokens


async def stream_chat(
    request: ChatRequest,
    model: ai.Model,
    info: config.ModelInfo,
    provider: config.ProviderId,
) -> AsyncGenerator[str]:
    """Run the agent and translate its events to AI SDK UI SSE chunks."""
    started = time.monotonic()
    ws = Workspace(request.id).ensure()
    agent, system_prompt = build_agent(
        ws,
        model=model,
        provider=provider,
        web_search=request.web_search,
        auto_approve=request.auto_approve and config.auto_approve_allowed(),
    )

    params = ai.InferenceRequestParams()
    effort = request.effort
    if effort not in config.efforts_for(provider):
        effort = "high" if effort in ("xhigh", "max") else effort
    if effort == "off" and info.always_thinks:
        effort = "low"
    if effort != "off":
        params = params.with_reasoning_effort(effort)
    elif provider == "anthropic":
        # Claude 5 thinks adaptively by default; None turns it off.
        params = params.with_reasoning_effort(None)
    if request.web_search and provider == "openrouter":
        params = dataclasses.replace(
            params, extra_body={"plugins": [{"id": "web", "max_results": 5}]}
        )
    if provider == "anthropic":
        # Claude only streams its thinking when a summary is requested, and
        # the SDK's 8k default output cap is too small for long documents.
        # Automatic prompt caching cuts the cost of each agent step.
        params = dataclasses.replace(
            params,
            output=ai.OutputParams(
                max_tokens=32_000,
                reasoning_summary="summarized" if effort != "off" else ai.DEFAULT,
            ),
            cache=ai.CacheParams(),
        )

    total = Usage()
    last = Usage()

    async def events(
        run: ai.agents.AgentStream[Any],
    ) -> AsyncGenerator[ai.events.AgentEvent]:
        nonlocal total, last
        async for event in run:
            if isinstance(event, ai.events.PendingHookEvent):
                # Approvals arrive in a later request, so park the hook.
                ai.defer_hook(event.hook)
            elif isinstance(event, ai.events.StreamEnd) and event.usage:
                total = total + event.usage
                last = event.usage
            yield event

    try:
        ui_messages = UI_MESSAGES.validate_python(
            ingest_uploads(ws, drop_unfinished_tools(request.messages))
        )
        messages, approvals = ai.ui.ai_sdk.to_messages(ui_messages, tools=agent.tools)
        async with agent.run(
            model,
            [ai.system_message(system_prompt), *messages],
            params=params,
        ) as run:
            ai.ui.ai_sdk.apply_approvals(approvals)
            async for chunk in outbound_stream.to_stream(events(run)):
                if isinstance(chunk, ui_events.UIFinishEvent):
                    chunk.message_metadata = {
                        **(chunk.message_metadata or {}),
                        "model": info.key,
                        "modelName": info.name,
                        "provider": provider,
                        "contextWindow": info.context_window,
                        "contextTokens": _input_tokens(last, provider)
                        + (last.output_tokens or 0),
                        "contextBreakdown": {
                            **context_breakdown(
                                system_prompt,
                                list(agent.tools),
                                _input_tokens(last, provider),
                            ),
                            "output": last.output_tokens or 0,
                        },
                        "effort": effort,
                        "durationMs": round((time.monotonic() - started) * 1000),
                        "usage": _usage_json(total, provider),
                    }
                yield outbound_stream.format_sse(chunk)
    except Exception as exc:
        log.exception("chat run failed")
        yield outbound_stream.format_sse(
            ui_events.UIErrorEvent(error_text=f"{type(exc).__name__}: {exc}")
        )
    yield outbound_stream.format_done_sse()


@app.post("/api/chat")
async def chat(request: ChatRequest) -> fastapi.responses.StreamingResponse:
    _chat_id(request.id)
    provider = request.provider or config.default_provider()
    try:
        model, info = config.resolve(request.model or config.default_model(), provider)
    except (config.ProviderNotConfiguredError, ValueError) as exc:
        raise fastapi.HTTPException(400, str(exc)) from exc

    return fastapi.responses.StreamingResponse(
        stream_chat(request, model, info, provider),
        headers=ai.ui.ai_sdk.UI_MESSAGE_STREAM_HEADERS,
    )


@app.get("/api/chats")
async def chats() -> list[dict[str, Any]]:
    return store.list_chats()


@app.get("/api/chats/{chat_id}")
async def get_chat(chat_id: str) -> dict[str, Any]:
    chat = store.load(_chat_id(chat_id))
    if chat is None:
        raise fastapi.HTTPException(404, "Chat not found")
    return chat


@app.put("/api/chats/{chat_id}")
async def save_chat(chat_id: str, body: SaveRequest) -> dict[str, str]:
    store.save(_chat_id(chat_id), body.messages)
    return {"status": "ok"}


@app.delete("/api/chats/{chat_id}")
async def delete_chat(chat_id: str) -> dict[str, str]:
    store.delete(_chat_id(chat_id))
    shutil.rmtree(Workspace(chat_id).root, ignore_errors=True)
    return {"status": "ok"}


@app.get("/api/chats/{chat_id}/files")
async def list_files(chat_id: str) -> list[dict[str, object]]:
    return Workspace(_chat_id(chat_id)).files()


@app.get("/api/chats/{chat_id}/tree")
async def file_tree(chat_id: str) -> list[dict[str, object]]:
    """Files and folders, so empty folders the agent made show up too."""
    return Workspace(_chat_id(chat_id)).tree()


@app.get("/api/chats/{chat_id}/files/{path:path}")
async def get_file(
    chat_id: str, path: str, download: bool = False
) -> fastapi.responses.FileResponse:
    ws = Workspace(_chat_id(chat_id))
    try:
        target = ws.path(path)
    except WorkspaceError as exc:
        raise fastapi.HTTPException(400, str(exc)) from exc
    if not target.is_file():
        raise fastapi.HTTPException(404, "File not found")
    return fastapi.responses.FileResponse(
        target,
        filename=target.name if download else None,
        content_disposition_type="attachment" if download else "inline",
        # Files are agent-written; never let one run script on this origin.
        headers={
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff",
        },
    )
