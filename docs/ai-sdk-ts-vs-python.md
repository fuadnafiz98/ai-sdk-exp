# AI SDK: TypeScript vs Python, agent and harness features

Compared on 2026-12-07:

- **TypeScript:** `ai@7.1.1`, read from its bundled docs and type
  declarations.
- **Python:** the local `ai-python` clone at `9ba5917` (public beta).

Every "not found" for Python was checked by searching `src/ai`.

The LangGraph column comes from general knowledge of LangGraph. It was not
re-checked against LangGraph's current docs in this session.

Legend: ✅ has it · 🟡 partial or needs custom code · ❌ missing ·
🧪 experimental

## Summary

- **Python already has the human-in-the-loop core that matters most in
  production.** Typed hooks, approvals, serverless suspend and resume with
  replay, a "run blocked" signal, and the AI SDK UI bridge are all there, and
  in some ways it is more general than TypeScript's approval-only model.
- **Python is missing the safety rails around the loop.** It has no step limit
  or stop conditions, no automatic retries, no per-step or per-tool timeouts,
  no tool-call repair, and no `prepareStep` equivalent. Some of these are
  must-haves before production: a loop with no step cap can run up unbounded
  cost.
- **Against LangGraph, the gap is durable state, not the agent loop.**
  LangGraph's edge is checkpointing, time travel and the hosted runtime.
  TypeScript answers with `WorkflowAgent` and resumable streams. Python has
  `DurableAgent` building blocks and Temporal and Workflows examples, but no
  checkpointer or resumable streams.

## 1. Agent loop

| Feature | TypeScript | Python | LangGraph | Gap |
|---|---|---|---|---|
| Agent class | ✅ `ToolLoopAgent` (`generate`/`stream`) | ✅ `ai.Agent` + `agent.run()` stream | ✅ `create_react_agent` / StateGraph | — |
| Custom loop | 🟡 manual loop with `generateText` | ✅ override `Agent.loop()` (with `ToolRunner`, `util.merge`) | ✅ the graph is the loop | Python ahead |
| Step limit / default cap | ✅ `stopWhen`, default `isStepCount(20)` | ❌ none; the loop runs while the model calls tools | ✅ `recursion_limit` (default 25) | **P0** |
| Stop conditions | ✅ `isStepCount`, `hasToolCall`, `isLoopFinished`, custom; `stoppedBy` | ❌ (override `loop()` yourself) | ✅ conditional edges | **P0** |
| Per-step control | ✅ `prepareStep`: model, tools, toolChoice, messages, instructions per step | ❌ (override `loop()`) | ✅ nodes | **P1** |
| Lifecycle callbacks | ✅ `onStart`, `onStepStart/End`, `onToolExecutionStart/End`, `onEnd`, `onError`, `onAbort` … | 🟡 event stream + telemetry spans only | ✅ callbacks / stream modes | P2 |
| Typed call options | ✅ `callOptionsSchema` + `prepareCall` | ❌ | 🟡 `config` / `configurable` | P2 |
| Runtime / tool context | ✅ `runtimeContext`, `toolsContext` + `contextSchema` | 🟡 `ai.current_agent()`, `current_tool_call()` contextvars; no typed user context | ✅ graph state + `config` | P1 |
| Steering mid-run | 🧪 `experimental_createSteering` | ❌ (external harnesses only: `session.send`) | 🟡 double-texting on the hosted platform | P2 |
| Timeouts | ✅ `timeout`: total / step / tool / first-chunk / chunk | ❌ (Gateway 300 s, MCP 30 s only) | 🟡 per node | **P0** |
| Abort / cancel | ✅ `abortSignal`, `onAbort` | ✅ `aclose()`, `cancel_hook`, `ToolRunner.discard` | ✅ | — |

## 2. Tools

| Feature | TypeScript | Python | LangGraph | Gap |
|---|---|---|---|---|
| Definition + schema | ✅ `tool()` + zod / JSON Schema / Standard Schema | ✅ `@ai.tool` + pydantic from the signature | ✅ `@tool` | — |
| Streaming tool output | ✅ `async function*` yields preliminary results | ✅ async generators + aggregators (`StreamingStatusTool`, `SubAgentTool` …) | ✅ custom stream writer | Python richer |
| Custom model output | ✅ `toModelOutput` | ✅ `to_model_input` | 🟡 | — |
| Multimodal tool results | 🧪 | ✅ `ai.content_output(...)` | 🟡 | Python ahead |
| Tool-call repair | ✅ `repairToolCall` (re-ask / re-generate) | 🟡 history repair only; bad args become an error result | 🟡 | **P1** |
| Strict tool schemas | ✅ `strict: true` | ❌ (strict only for structured output) | 🟡 | P1 |
| Dynamic tools | ✅ `dynamicTool` | 🟡 MCP tools load at runtime; no API | ✅ | P2 |
| Active tools / tool choice | ✅ `activeTools`, `toolChoice`, `toolOrder` | ✅ `ToolChoiceMode`, `ToolSelection` | ✅ | — |
| Tool concurrency control | ✅ `toolCallConcurrency` | 🟡 always concurrent (`ToolRunner`) | ✅ | P2 |
| Tool search / deferred loading | ✅ `toolSearch` + `deferLoading` | ❌ | ❌ | P2 |
| Code mode | 🧪 (`@ai-sdk/code-mode`) | ❌ | ❌ | P3 |
| Tool drift detection | ✅ `fingerprintTools`, `detectToolDrift` | ❌ | ❌ | P2 |
| Provider tools | ✅ | ✅ Anthropic, OpenAI and Gateway built-ins | 🟡 | — |
| First-party bash / web-fetch tools | ✅ (`@ai-sdk/tool-bash`, `tool-web-fetch`) | ❌ | 🟡 prebuilt toolkits | P2 |

## 3. Human in the loop

| Feature | TypeScript | Python | LangGraph | Gap |
|---|---|---|---|---|
| Tool approval | ✅ `toolApproval` (per tool or a function) | ✅ `@ai.tool(require_approval=True)` | ✅ `interrupt()` | — |
| Generic typed pause / resume (not only approvals) | 🟡 client-side tools without `execute` | ✅ `ai.hook(label, payload=Model)`, `resolve_hook`, `defer_hook`, `cancel_hook` | ✅ `interrupt` + `Command(resume=)` | Python ahead of TS |
| Serverless resume (new process) | ✅ approval-response messages | ✅ replay with cached tool results; `resolve_hook` before iterating | ✅ checkpointer | — |
| "Run blocked" signal | ❌ | ✅ `RunBlocked`, `AgentStream.blocked` | 🟡 | Python ahead |
| Signed / tamper-proof approvals | 🧪 `experimental_toolApprovalSecret` | ❌ | ❌ | P1 for web apps |
| Policy engine approvals | ✅ `@ai-sdk/policy-opa` | ❌ | ❌ | P3 |
| UI round trip | ✅ `addToolApprovalResponse` | ✅ `to_messages` → approvals, `apply_approvals` | 🟡 via LangGraph SDK | — |

## 4. Multi-agent

| Feature | TypeScript | Python | LangGraph | Gap |
|---|---|---|---|---|
| Subagent as tool | ✅ pattern (execute calls `agent.stream`) | ✅ `SubAgentTool` streams nested events | ✅ subgraphs | Python ahead |
| Parallel branches | 🟡 `Promise.all` | ✅ `ai.yield_from(..., label=)` + gather | ✅ fan-out edges / `Send` | — |
| Hooks inside subagents | ❌ (no approvals in subagents) | ✅ shared `HookRegistry` | ✅ | Python ahead |
| Handoffs / supervisor / swarm | ❌ | ❌ | ✅ `langgraph-supervisor`, `langgraph-swarm` | P2 (pattern docs) |

## 5. Harness (coding-agent runtimes)

| Feature | TypeScript | Python | Gap |
|---|---|---|---|
| Run CLIs as agents | 🧪 `HarnessAgent`: 10 adapters (Claude Code, Codex, Cursor, Cline, OpenCode, Pi, fx, Copilot, Grok, Deep Agents) | 🧪 `ai.external`: Claude Code, Codex, Fx, Pi | P2 |
| Sessions: detach / resume / suspend turn | ✅ | 🟡 `resume=`, pickling, `session.interrupt()` | P2 |
| Sandbox interface | 🧪 `Experimental_SandboxSession` (fs + spawn), Vercel Sandbox, just-bash | ❌ (Codex's own `sandbox` mode only) | **P1** for safe code execution |
| Skills | ✅ harness `skills`, `uploadSkill` | ❌ | P2 |
| Built-in permission modes | ✅ `permissionMode` | ❌ (Claude Code runs with `bypassPermissions`) | **P1** |
| Your own tools inside the CLI | ✅ | ✅ local MCP bridge | — |
| Workflow utilities for harnesses | ✅ `@ai-sdk/workflow-harness` | ❌ | P3 |

## 6. MCP

| Feature | TypeScript | Python | Gap |
|---|---|---|---|
| stdio, streamable HTTP | ✅ | ✅ | — |
| SSE, WebMCP, custom transports | ✅ | ❌ | P2 |
| Resources, prompts, completions | ✅ | ❌ | P1 |
| OAuth | ✅ `authProvider` | ❌ (static headers only) | **P1** |
| Elicitation | ✅ | ❌ | P2 |
| Retries on tool calls | ✅ `maxRetries` | ❌ | P1 |
| MCP Apps, events | ✅ / 🧪 | ❌ | P3 |

## 7. State, durability, streaming

| Feature | TypeScript | Python | LangGraph | Gap |
|---|---|---|---|---|
| Durable agent | ✅ `WorkflowAgent` (Workflow DevKit), Azure Durable Task | 🟡 `ai.durable.DurableAgent` + Temporal and Workflows example apps (the docs still say "no built-in durability") | ✅ checkpointers (Postgres, SQLite, Redis) | **P1** |
| Checkpoint / time travel | 🟡 via WorkflowAgent | ❌ | ✅ | **P1** to compete |
| Resumable streams (reconnect) | ✅ `resumeStream` + `resumable-stream` | ❌ | ✅ hosted platform | **P1** |
| Message persistence helpers | ✅ validate, convert, server IDs | ✅ `to_messages`, `to_ui_messages`, `use_random` | ✅ | — |
| Compaction | 🟡 manual (`prepareStep` + `pruneMessages`); server-side via provider | 🟡 server-side only (`ContextManagementParams`) | 🟡 `trim_messages` | P1 |
| Long-term memory | 🟡 provider tool + 3rd-party integrations | 🟡 Anthropic memory tool only | ✅ `Store` | P2 |
| UI message stream | ✅ full protocol + transports (HTTP, WebSocket, Direct, Workflow) | ✅ protocol v1 out; no source, data or custom emitters | 🟡 | P1: sources/data parts |

## 8. Production plumbing

| Feature | TypeScript | Python | LangGraph | Gap |
|---|---|---|---|---|
| Automatic retries + backoff | ✅ `maxRetries`, `streamRetries` | ❌ (`is_retryable` flag only) | ✅ per-node `RetryPolicy` | **P0** |
| Model middleware (guardrails, cache, logging, defaults) | ✅ `wrapLanguageModel` + 7 built-ins | ❌ | 🟡 | **P1** |
| Structured output | ✅ `Output.object/array/choice`, partial streaming | ✅ `output_type=` (pydantic); ❌ partial streaming | ✅ | P2 |
| Telemetry | ✅ OTel, devtools, tracing channel | ✅ spans, OTel adapter, durable span handoff | ✅ LangSmith | — |
| Cost tracking | 🟡 gateway spend APIs | ❌ | ✅ LangSmith | P2 |
| Testing | ✅ mock models for every modality | ✅ `FakeModel` scripted replays | 🟡 | — |
| Provider breadth | ✅ ~66 providers | 🟡 4 provider classes, plus any OpenAI- or Anthropic-compatible models.dev provider (OpenRouter native on our branch) | ✅ (LangChain integrations) | P2 |
| Evals | ❌ in SDK | ❌ | ✅ LangSmith | P2 (pair with a tool) |

## What to build first (Python), to run in production and beat LangGraph

1. **Loop safety (P0):**
   - A `stop_when` argument with a default step cap, plus `step_count_is`,
     `has_tool_call` and `stopped_by`.
   - Per-step and per-tool timeouts.
   - Automatic retries with backoff, using the existing `is_retryable`
     errors.
2. **`prepare_step` and lifecycle callbacks (P1):** this matches
   TypeScript's ergonomics without forcing a `loop()` override. Pair it with
   a `prune_messages` helper for compaction.
3. **Tool-call repair and strict tool schemas (P1):** these matter most on
   OpenRouter and open-weight models.
4. **Durable state (P1), the main fight with LangGraph:**
   - Turn `DurableAgent` + hook replay into a documented checkpointer
     interface with Postgres and Redis backends.
   - Add resumable UI streams.
   - Python's hook/replay design is a good base; it is missing storage and
     docs.
5. **Full MCP (P1):** resources, prompts, OAuth and retries.
6. **Model middleware (P1):** guardrails, caching, logging and default
   settings.
7. **Sandbox interface + permission modes (P1):** needed before any
   "run code" agent ships. The harness in this repo runs code on the host.

Where Python already beats both: typed hooks for any pause (not only
approvals), hooks inside subagents, streaming tool aggregators, multimodal
tool results and the `RunBlocked` signal. Lead with these when positioning
against LangGraph.

## Evidence

The full inventories, with file and line references, came from two research
passes in this session:

- **TypeScript:** `next-monorepo/node_modules/ai/docs/**` and
  `dist/index-*.d.ts`.
- **Python:** `ai-python/src/ai/agents/agent.py`, `hooks.py`,
  `durable.py`, `agents/mcp/client.py`, `ui/ai_sdk/*` and `external/*`.

Key Python "not found" checks: `max_steps`, `stop_when`, `prepare_step`,
`middleware`, `max_retries`, `resumable`, `list_resources`,
`elicitation` and `runtime_context` each have zero hits in `src/ai`.
