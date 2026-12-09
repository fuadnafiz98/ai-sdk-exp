# ai-python porting plan: agent loop and harness features

Written 2026-12-07. Plans work against the fork at
`ai-python-fork` (== upstream `main` at `9ba5917`, after v0.10.3). The
TypeScript reference is `ai@7.1.1` (`next-monorepo/node_modules/ai`). The gap
list comes from `docs/ai-sdk-ts-vs-python.md`. Paths like `agent.py:1506` are
relative to `ai-python-fork/src/ai/` unless they start with `harness/`
(= `next-monorepo/apps/agent/harness/`) or `d.ts`
(= `node_modules/ai/dist/index-eqhP8EHS.d.ts`).

Things marked **verified** were run or read in this session. Things marked
**check** are my reading and need a failing test before you rely on them.

<!-- progress -->
## Progress

Updated 2026-12-09. All work is on `main` of the fork
(github.com/fuadnafiz98/ai-python), pushed, and merged with upstream `main`
up to 351e25b; nothing is upstreamed yet. Commits outside this table:
d2b208f (Anthropic tool input streams as it is written), 1fcc317 (thinking
off per Claude 5 model), 8a1c489 (`Agent.TOOL_CONCURRENCY`), f9b20e4
(`StreamEnd` holds the repaired tool call), 58b84f2 (turn numbers continue
on resume), 67a326f, ff8d61e, f65fdf0 (`DurableAgent`: one approval call,
summary through the streamer, mid-stream retry). Of 27 PRs: 24 done,
1 partial, 0 to do, 1 deferred, 1 won't do.

| # | PR | Status | Commits and notes |
|---|---|---|---|
| 1 | Keep non-dict tool results as they are on replay | done | 6e9ad52 |
| 2 | Report unknown tool names to the model | done | e8fec68 |
| 3 | Drop unfinished tool parts on request (`unfinished_tools=`) | done | a0f8ac8 (always drops unfinished parts of earlier messages, no flag) |
| 4 | Add turn records, `MAX_TURNS` and `stop_when` | done | 70cfb3e, 683d0ca, f0b274e (no `LimitReached` event; `stopped_by` instead) |
| 5 | Add `TurnStart` / `TurnEnd` and `on_events` | done | 05920cd (no `on_events` helper: the event stream is enough) |
| 6 | Add `prepare_turn` and run `state` | done | 1a6574c |
| 7 | Add stream and tool timeouts | done | cc7fa7e, dc88bec |
| 8 | Add run and turn timeouts; keep the partial turn | done | fa2400f, 70d94a7, fbbbafb, 591ae95, 092681c (`total` and `turn` timeouts; interrupted turn kept; `DurableAgent` ignores `turn`) |
| 9 | Retry model calls that fail before output | done | cc7fa7e, 70d94a7 |
| 10 | Retry mid-stream failures with `Retry` | done | 90396cd, de03bc4 (only before any tool starts; one budget per turn) |
| 11 | Add `repair_tool_call` | done | 6d1348e |
| 12 | Add strict tool schemas | done | f075b59, 6c3c54a, 58d8b35, 71e7ec0 (wire-format tests for Anthropic and OpenAI) |
| 13 | Add `ai.wrap_model` and middleware | done | 35dbd27, 66abe56 (built-ins: `DefaultParams`, `ExtractReasoning`, `ExtractJson`; no simulate-streaming) |
| 14 | Add `ai.history`: prune, estimate, breakdown | done | 3b1d0a3, 0f5dd4f (`prune`, `estimate_tokens`, `context_breakdown` in `ai.providers.history_utils`) |
| 15 | Clamp reasoning effort per provider | won't do | per-model level lists go stale; providers pass the value through |
| 16 | Add `tool_approval` policy | done | bcebf6f (no modes) |
| 17 | Add `ai.Steering` | done | e151e6b, b4d5623 (no outcomes; `SteeringMessage` event) |
| 18 | Move `compact` into core | done | 15d543b, 2410c73 (`ai.agents.compact`, called from `prepare_turn`) |
| 19 | Add `ai.Budget` and `ai.cost` | done | 366cab0 |
| 20 | Add `ai.sandbox` protocol and `LocalSandbox` | done | 071cdf4, 2410c73, c0bedc1 (`spawn` with stdin and streamed output) |
| 21 | Sandbox tools and permission modes in `ai.harness` | deferred | needs #341 |
| 22 | Emit UI data parts, metadata and error text | done | eb895a9 + review fixes (`ai.emit_data`, `message_metadata=`, `on_error=`); fd1b132, cf2ce99: `source-url` parts from search results (http(s) only) |
| 23 | MCP client object, resources and prompts | done | 8db1387 (`connect_*` give the `mcp` session; `get_prompt`, `read_resource`) |
| 24 | MCP SSE transport, auth and retries | done | fd7f2d4 (`get_sse_tools`, `auth=`, connection key covers headers/env/cwd; no transport retries) |
| 25 | MCP elicitation through hooks; rich tool results | partial | fd7f2d4: rich results; elicitation deferred (hook ids must be stable across resume) |
| 26 | Add `ai.checkpoint` with memory and SQLite | done | cd7544b (`Checkpointer` protocol, memory and SQLite, `saving()`) |
| 27 | Add resumable UI streams | done | 926da65 (`detach`, `StreamStore`, `MemoryStreamStore`) |

**Reviews.** Five review passes (`docs/reviews/`). Every blocker and
should-fix item is fixed, and the open items from those passes were fixed on
2026-12-09. Still open:

- MCP elicitation (PR 25). Blocked on design: over stdio/HTTP a server's
  elicitation request does not say which tool call asked, pooled connections
  are shared, `HookDeferredException` inside a tool becomes an error result
  (needs a core-loop change), and the 30 s MCP tool timeout would expire
  while a person answers. mcp 2.1.1 `call_tool(..., allow_input_required=True)`
  solves the first two for servers on the 2026-07-28 protocol.
- UI `steering-message` chunks are not sent: inbound conversion cannot read
  them back yet; add both together.
- No `source-document` parts (providers' document citations are not kept),
  and Gateway `source` stream parts are still dropped.
- No simulate-streaming middleware (middleware only wraps streaming here).
- `DurableAgent`: no `turn` timeout; its streamer's before-output retries
  still have their own budget; durable summaries need
  `compact(..., generate=self.generate)` in `prepare_turn`.

**Breaking changes to call out in PRs.** A lone error inside an
`ExceptionGroup` is unwrapped; runs stop after 20 turns by default;
Anthropic `input_tokens` include cache writes; MCP tool timeouts are
`TimeoutError`; `StreamStart` is sent later; new agent event kinds
(`turn_start`, `turn_end`, `data`, `steering_message`) reach exhaustive
`match` statements; turn numbers continue from the history on resume;
`MAX_RETRIES` is one budget per turn and retries open new turn spans;
`Context.time_left` includes the turn deadline; `Sandbox` has a required
`spawn`; strict schemas keep `Optional` fields as one `anyOf`.

**Decisions taken.** The fork owner decides the section 10 questions. Fix
commits get squashed into their feature before each upstream PR.
Permission modes and sandbox tools wait for #341.
<!-- /progress -->

## 1. Executive summary

- **Fix first (Phase 0).** Two bugs crash real runs today. Both were
  reproduced against the fork source:
  1. A replayed tool result that is not a dict is wrapped as
     `{"value": x}` and then fails validation against the tool's return
     type. Every follow-up turn after a tool that returns `str` or `list`
     crashes.
  2. A tool call for a tool name the agent does not have raises `KeyError`
     inside the loop and kills the whole run, instead of becoming an error
     result the model can react to.
- **Then make the loop safe (Phase 1).** Turn cap and stop conditions,
  timeouts, retries, per-turn preparation and lifecycle events, tool-call
  repair, strict tool schemas, model middleware. All of it lands in
  `ai.Agent` / `ai.stream`, so the default loop, `DurableAgent` and the
  draft `ai.harness.Agent` (#341) all get it.
- **Then the harness layer (Phases 2 and 3).** Build on the open upstream
  PRs instead of next to them: #341 already has steering, `MAX_TURNS`,
  `compact()`, `Budget`, subagents and `bash`/`read`; #350/#351 have
  remote execution; #381-#386 have the error groundwork that retries need.
  This plan adds what they lack: history hygiene, permission modes, a
  sandbox fs/exec interface, full MCP, checkpointing, resumable streams and
  UI data parts.
- **Naming.** Python calls one loop iteration a *turn*
  (`LoopTurnSpanData` at `telemetry/span.py:220`, `MAX_TURNS` in #341).
  TypeScript calls it a *step*. This plan uses `turn` in Python names and
  says which TS name each one maps to.
- **Style.** The repo's `AGENTS.md` asks for small composable bricks, no
  DSL, and a simple data model. So: settings are class variables or plain
  keyword arguments, behaviour is a method you override or a function you
  pass, and "callbacks" are events in the stream you already iterate.

### Phase overview

| Phase | Goal | Features | Size | Depends on |
|---|---|---|---|---|
| 0 | Stop crashes | replay bug, unknown-tool crash, unfinished tool parts, MCP timeout error type, usage note | S | nothing |
| 1a | Bounded loop | turn records, `MAX_TURNS`, `stop_when`, `stopped_by` | M | 0 |
| 1b | Bounded time | run / turn / chunk / tool timeouts, partial turn kept on cancel | M | 1a |
| 1c | Survive flaky providers | retries with backoff, `Retry` event for mid-stream | M | #381 (soft), 1b |
| 1d | Per-turn control | `prepare_turn`, turn events, `on_events` helper, run state for tools | M | 1a |
| 1e | Bad tool calls | `repair_tool_call`, typed tool-call errors | S | 0 |
| 1f | Strict schemas | `@ai.tool(strict=True)` on all 4 wire formats | M | nothing |
| 1g | Middleware | `ai.wrap_model`, 3 built-ins | M | nothing |
| 2a | History hygiene | `prune_messages`, token estimate, context breakdown, effort clamp | S | 0 |
| 2b | Steering | `ai.Steering` (steer / queue) | M | 1a, #341 |
| 2c | Compaction | `compact()` in core, auto trigger | M | 1d, 2a, #341 |
| 2d | Budgets and cost | `Budget`, `ai.cost()` | S-M | 1a, #341, #399 |
| 2e | Permission modes | `tool_approval` policy, modes | M | 0 |
| 2f | Sandbox interface | `ai.sandbox.Sandbox`, local impl, fs/exec tools | L | 1b, #341, #350/#351 |
| 3a | MCP completeness | client object, resources, prompts, SSE, OAuth, elicitation, timeouts | L | 1b, 1c |
| 3b | Checkpointing | `Checkpointer` protocol, memory + SQLite | M | 1d |
| 3c | Resumable streams | `StreamStore`, detach + replay | M | 3d |
| 3d | UI stream extras | data parts, sources, metadata, abort, error text | M | 1d |
| 4 | Deferred | see section 9 | - | - |

Sizes: S is up to about 150 changed lines with tests, M up to about 500,
L more than that (split into several PRs in section 7).

## 2. How the code is shaped today (read this before designing)

- `ai.Agent` is "a bag of configuration" (`agents/agent.py:1448`). Its
  constructor takes only `tools=` (`agent.py:1472`). Class variables hold
  defaults: `TOOLS` (`agent.py:1451`), `LOOP_BUFFER` (`agent.py:1463`).
- `Agent.run(model, messages, *, output_type, params, hook_registry)`
  (`agent.py:1555`) is an async context manager that yields an
  `AgentStream` (`agent.py:1171`). The stream has `.messages`,
  `.context`, `.output`, `.blocked`, `.deferred_hooks`.
- The loop is 18 lines (`agent.py:1506-1534`): `while
  context.keep_running()`, open `models.stream(context=context)` and a
  `ToolRunner`, merge them, schedule a tool on every `ToolEnd`, then
  `context.add(...)` both messages. Users customise by overriding
  `loop()`. `DurableAgent` (`durable.py:21`) and #341's
  `ai.harness.Agent` both do that, and both copy the turn body.
- `Context` (`agent.py:1085`) is a pydantic model: `model`, `messages`,
  `tools`, `output_type`, `params`. `keep_running()`
  (`agent.py:1104`) is the only stop rule: stop when the last message is
  an assistant message without `replay`, or when a tool result is a
  deferred hook.
- Model calls go through `models.stream()` / `generate()`
  (`models/core/api.py:363`, `:489`), which build a private
  `_StreamRequest` (`api.py:38`) and call
  `model.provider.stream(...)` via `_Executor` (`api.py:62`). A model is
  anything with `.id` and `.provider` (`ModelLike`,
  `models/core/model.py:72`).
- Tools: `@ai.tool` (`agent.py:627`) builds an `AgentTool`
  (`agent.py:479`). `ToolResolver.resolve` (`agent.py:546`) returns a
  `BoundToolCall` or, for `require_approval`, a `GatedToolCall`
  (`agent.py:888`). `BoundToolCall._execute` (`agent.py:782`) turns
  every exception, including `CancelledError`, into an error result
  (`agent.py:862`).
- Events: `types/events.py`. An unused `Retry` event already exists
  (`events.py:733`, "Nothing in the library emits this yet") and
  `MessageHydrator`, `RunStateTracker`, `MessageAggregator` and the UI
  adapter all handle it. Phase 1c is the first emitter.
- Errors: `errors.py`. `ProviderAPIError.is_retryable`
  (`errors.py:91`) defaults from the HTTP status
  (`errors.py:326`). Nothing reads it.
- Tests use `tests/conftest.py` (`MOCK_MODEL`, `mock_llm`,
  `tool_call_msg`, `text_msg`) and `ai.testing.FakeModel`
  (`testing.py:306`). The tests tree mirrors `src`.
- Every PR needs one label: `breaking`, `feature`, `fix` or `internal`
  (`CONTRIBUTING.md`). CI runs `ruff format --check`, `ruff check`,
  `mypy`, `ty check`.

## 3. Phase 0: correctness fixes

### 0.1 Replayed non-dict tool results crash (fix)

**Current state (verified).**
`ui/ai_sdk/inbound_messages.py:46-50` wraps any non-dict output as
`{"value": output}`. `_build_result_part` uses it for plain results
(`inbound_messages.py:105`) and then validates with the tool context
(`:107-115`). `ToolResultPart._validate_tool_result`
(`types/messages.py:332-353`) runs
`TypeAdapter(tool.return_type).validate_python(self.result)`, so a tool
declared `-> str` gets `{"value": "..."}` and raises:

```text
ValidationError: 1 validation error for ToolResultPart
  Input should be a valid string [input_value={'value': 'file body'}]
```

Reproduced with `to_messages(ui_messages, tools=[read_file])` on the fork
source. Without `tools=` there is no crash, but the model is then sent
`{"value": "file body"}` instead of the string, which is a second, silent
bug. The outbound side sends the raw value
(`ui/ai_sdk/outbound_stream.py:35-50`), so the wrap is not a round trip of
anything. It has been there since the adapter moved (#215). The harness
monkeypatches it away (`harness/app.py:37`).

**Fix.**

```python
# inbound_messages.py, _build_result_part
    else:
        result = output          # was: _normalize_tool_result(output)
        result_kind = "json"
```

Keep the dict shape only in `_error_result` (error results skip validation,
`messages.py:334`), and inline the three lines it needs so
`_normalize_tool_result` can be deleted.

**Tests** (`tests/ui/ai_sdk/test_inbound_messages.py`): parametrise over
tools returning `str`, `list[dict]`, `int`, `bool`, `None`, a pydantic
model and a dict; for each, build the UI message the outbound side would
produce, call `to_messages(..., tools=[tool])` and assert
`part.result == original`. Add one full round trip: run an agent with
`FakeModel`, convert with `to_ui_messages`, convert back, run a second
turn.

**Risk.** Anyone who stored `ai.messages.Message` JSON produced by the old
inbound path has `{"value": x}` baked in. UI message stores (the normal
case) are not affected. Mention it in the PR body; label `fix`.

### 0.2 Unknown tool name kills the run (fix)

**Current state (verified).** The loop calls `self.resolve(event.tool_call)`
(`agent.py:1527`). `ToolResolver.resolve` raises `KeyError` for an
unknown name (`agent.py:553-558`). Nothing catches it, so the run ends
with `ExceptionGroup: unhandled errors in a TaskGroup`. Invalid
*arguments* are handled well (they become a `ValidationError` error
result, `agent.py:806-813`), so only the name case is broken. Open-weight
models and long histories with removed tools hit this.

TS turns both cases into a tool error the model sees
(`NoSuchToolError` at `d.ts:3973`, `InvalidToolInputError` at
`d.ts:3958`).

**Fix.** Make `resolve` total: for an unknown name return a tool call
whose `__call__` yields an error result.

```python
# agent.py, ToolResolver.resolve
tool = self._tools_by_name.get(tool_part.tool_name)
if tool is None:
    return _MissingToolCall(tool_part, available=list(self._tools_by_name))
```

`_MissingToolCall` satisfies the `ToolCall` protocol (`agent.py:959`);
its result text is `NoSuchToolError: no tool named 'x'. Available: a, b`.
`Context.resolve` and `Agent.resolve` keep their signatures. Phase 1e
plugs repair in at the same point.

**Tests** (`tests/agents/test_tools.py`): script
`[tool_call_msg(name="nope")], [text_msg("done")]`; assert the run
finishes, the tool message has `result_kind == "error"` and the second
model call happened. Same for `DurableAgent`.

**Risk.** Someone may rely on the `KeyError` from `agent.resolve()` in a
custom loop. Call it out; label `fix` (or `breaking` if maintainers
prefer).

### 0.3 Unfinished tool parts after a stopped run (fix, small API)

**Current state.** After the user stops a run, the stored UI message can
hold tool parts in `input-streaming`, `input-available` or
`approval-requested`. The inbound parser drops only `input-streaming`
(`inbound_messages.py:248`, `:302`). What happens to the others:

- Not the last message: the provider layer adds a synthetic
  "Tool result not available" error and logs a warning
  (`providers/history_utils.py:174`, called from every protocol, e.g.
  `providers/anthropic/protocol.py:245`). Works, but noisy, and the model
  sees a failed call the user never wanted.
- Last message: `_process_interrupted_hooks` marks it `replay=True`
  (`agent.py:115`) and the tool **runs again**. That is right for an
  approval round trip and wrong after a stop. **check**: write the test
  first; the harness always appends a user message, so it never hits this
  path.
- `approval-requested` with no answer and a newer user message: becomes a
  pending `HookPart` (`inbound_messages.py:334`). **check** what the
  provider sees.

The harness strips all three states by hand (`harness/app.py:139-165`).

**Proposed API.**

```python
messages, approvals = ai.ui.ai_sdk.to_messages(
    ui_messages,
    tools=agent.tools,
    unfinished_tools="drop",   # "keep" (default, today's behaviour) | "drop"
)
```

`"drop"` removes tool parts with no output and no approval answer from
every assistant message except a trailing one whose approval was answered
in this request. Implement inside `_normalize_ui_messages`
(`inbound_messages.py:118`), which already heals stale states.

**Tests.** One per state, at the tail and mid-history, with and without an
approval response.

**Open question.** Should `"drop"` be the default? It is safer, but it
changes behaviour; propose `"keep"` now and flip later.

### 0.4 MCP tool timeout is a bare `RuntimeError` (fix)

`agents/mcp/client.py:142-149` hard-codes 30 s and raises `RuntimeError`.
Make the timeout a parameter now (`timeout: float | None = 30.0` on
`get_stdio_tools` / `get_http_tools`) and raise `TimeoutError` so Phase
1b can map it. Coordinate with #386, which moves SDK errors under
`ai.AIError`. Label `fix`.

### 0.5 Anthropic `input_tokens` leaves out cache writes (doc or fix)

`types/usage.py:18` says `input_tokens` "includes both cached and
uncached input tokens". The Anthropic adapter adds cache reads but not
cache writes (`providers/anthropic/protocol.py:888-898`). The harness
corrects it by hand (`harness/app.py:253-262`) and #341's `to_usd` works
around it too. Either add `cache_creation_input_tokens` to `input_tokens`
(label `breaking`: token counts change) or fix the docstring. Ask in an
issue first; do not bundle with other work.

## 4. Phase 1: core loop

One decision shapes every PR here, so settle it with the maintainers in the
first one (PR 4): **where do settings live?** The proposal follows what
exists and what #341 does:

- static defaults are **class variables** (`MAX_TURNS`, like `TOOLS` and
  `LOOP_BUFFER`);
- per-request values are **keyword arguments of `run()`** (`stop_when=`,
  `timeout=`, `max_retries=`), stored on `Context` so custom loops can
  read them;
- behaviour is a **method to override** (`prepare_turn`,
  `repair_tool_call`) with a matching `run()` keyword for people who do
  not want a subclass.

### 1a. Turn records, turn cap, stop conditions

**TS reference.** `stopWhen` (`d.ts:6554`, default `isStepCount(20)` for
`ToolLoopAgent`, `isStepCount(1)` for `generateText`), `StopCondition`
(`d.ts:3840`, receives `{steps}`), `isStepCount` (`d.ts:3849`),
`hasToolCall` (`d.ts:3863`), `isLoopFinished` (`d.ts:3856`),
`StoppedBy = 'model' | 'stop-condition' | 'tool-without-execute' |
'approval'` (`d.ts:3018`). Note: 7.1.1 names it `isStepCount`, not the
older `stepCountIs`.

**Current Python state.** No cap. `keep_running()` (`agent.py:1104`) is
the only rule; a model that always calls a tool loops forever (confirmed:
no counter anywhere in `agent.py:1506-1534`). #341 adds `MAX_TURNS` and a
`LimitReached` event, but only inside `ai.harness.Agent.loop`.

**Proposed API.**

```python
# ai/agents/turns.py (new)
@dataclasses.dataclass(frozen=True)
class Turn:
    """One model call and the tool results that followed it."""
    number: int                               # 0-based, within this run
    message: types.messages.Message           # the assistant message
    tool_message: types.messages.Message | None
    usage: types.usage.Usage | None
    finish_reason: str | None

type StopCondition = Callable[[Sequence[Turn]], bool | Awaitable[bool]]

def turn_count_is(n: int) -> StopCondition: ...      # TS isStepCount
def has_tool_call(*names: str) -> StopCondition: ...  # TS hasToolCall
```

```python
class Agent:
    MAX_TURNS: ClassVar[int | None] = 20   # TS default isStepCount(20)

    def run(self, model, messages, *, output_type=None, params=None,
            hook_registry=None,
            stop_when: StopCondition | Sequence[StopCondition] = (),
            ) -> AbstractAsyncContextManager[AgentStream[Any]]: ...

# usage
async with agent.run(model, msgs, stop_when=ai.has_tool_call("finish")) as s:
    async for event in s: ...
print(s.stopped_by)   # "model" | "turns" | "stop_condition" | "blocked"
print(s.turns)        # list[ai.Turn]
```

A stop condition is a plain function over a list, so "stop after 50k
tokens" is `lambda turns: sum(t.usage.total_tokens for t in turns if
t.usage) > 50_000` with no new concept. TS `isLoopFinished()` maps to
`MAX_TURNS = None`; no helper needed.

**Implementation notes.**

- `Context` (`agent.py:1085`) gets two excluded fields, like
  `output_type`: `turns: list[Turn]` and
  `stop_when: tuple[StopCondition, ...]`. Custom loops read them from the
  context they already receive.
- Add `async def stop_reason(self, context) -> str | None` on `Agent`:
  returns `"turns"` when `len(context.turns) >= self.MAX_TURNS`,
  `"stop_condition"` when any condition is true, else `None`. The default
  loop becomes:

```python
while context.keep_running():
    if (limit := await self.stop_reason(context)) is not None:
        yield events_.LimitReached(limit=limit)
        return
    async with (...same four context managers as today...):
        ...
    context.add(stream.message)
    tool_message = tr.get_tool_message()
    context.add(tool_message)
    context.turns.append(Turn(len(context.turns), stream.message,
                              tool_message, stream.usage, ...))
```

- New event `ai.events.LimitReached(limit: Literal["turns",
  "stop_condition", "tokens", "usd"], usage, usd=None)`, added to the
  `AgentEvent` union (`events.py:751`). This is #341's event
  (`harness/events.py` there, kind `harness_limit_reached`) moved into
  core; its docstring already says the harness events "join `AgentEvent`
  later".
- `AgentStream._track` (`agent.py:1200`) records `LimitReached` so
  `stream.stopped_by` is `"turns"`/`"stop_condition"`, `"blocked"` when
  `self._blocked`, else `"model"`. `RunSpanData`
  (`telemetry/span.py:197`) gets `stopped_by`.
- The UI adapter's `to_stream` (`outbound_stream.py:645-667`) must ignore
  the new event (its default branch feeds unknown events to
  `state.on_event`). Add an explicit `case events_.LimitReached(): pass`
  now; 3d maps it to a data part.
- Replayed turns (`replay=True`, resume after approval) must not count
  twice: only append a `Turn` when `not stream.message.replay`.
- `DurableAgent.loop` (`durable.py:37`) gets the same two lines.

**Tests** (`tests/agents/test_stop.py`): model that always calls a tool
stops after 20 turns with `LimitReached(limit="turns")` and a history that
ends in a tool message; `MAX_TURNS = None` subclass runs past 20;
`has_tool_call` stops after the turn that called it (its result is still
in history); async condition; resume after approval counts turns once;
`stream.stopped_by` for all four values; sub-agent has its own count.

**Open PRs.** #341: ask the author to reuse `Agent.MAX_TURNS`,
`stop_reason` and `events.LimitReached`; the harness then only adds its
budget limits. If #341 merges first, this PR moves those pieces down.

**Risks.** A default of 20 changes behaviour for every existing user:
label `breaking`, and say so in the release note. If maintainers refuse a
default, ship `None` plus a doc warning; the rest of the design is the
same. Ending on a tool message is valid history (the next `run` continues),
but `stream.output` raises there (`messages.py:570`); document
`stopped_by` as the thing to check first.

### 1b. Timeouts and cancellation

**TS reference.** `timeout` in `RequestOptions` (`d.ts:1049`);
`TimeoutConfiguration = number | { totalMs, stepMs, firstChunkMs, chunkMs,
toolMs, tools: { [name + 'Ms']: number } }` (`d.ts:987-994`);
`abortSignal` (`d.ts:1040`); `onAbort` for streams (`d.ts:6698`).

**Current Python state.** No timeouts in the loop. Only transport ones:
gateway 300 s (`providers/ai_gateway/client/_client.py:60`) and 600 s
(`providers/ai_gateway/protocol/_shared.py:789`), MCP 30 s
(`agents/mcp/client.py:142`). Cancellation works through `aclose()` and
task cancel, but the partial turn is lost: `context.add` runs only after
the turn (`agent.py:1530`). The harness hand-rolls subprocess timeouts
(`harness/tools.py:281`, `:324`).

**Proposed API.** Seconds, not milliseconds, like the rest of Python.

```python
# ai/agents/timeouts.py (new)
@dataclasses.dataclass(frozen=True, kw_only=True)
class Timeouts:
    total: float | None = None        # whole run          (TS totalMs)
    turn: float | None = None         # model + its tools  (TS stepMs)
    first_chunk: float | None = None  # until first output (TS firstChunkMs)
    chunk: float | None = None        # between chunks     (TS chunkMs)
    tool: float | None = None         # each tool call     (TS toolMs)
    tools: Mapping[str, float] = dataclasses.field(default_factory=dict)

agent.run(model, msgs, timeout=120)                       # total
agent.run(model, msgs, timeout=ai.Timeouts(turn=60, chunk=20, tool=30))

@ai.tool(timeout=10)            # per-tool default, beats Timeouts.tool
async def fetch(url: str) -> str: ...

async with ai.stream(model, msgs, timeout=ai.Timeouts(chunk=20)) as s: ...
```

Errors (in `errors.py`, under `AIError` so they sit with #386):

```python
class RunTimeoutError(AIError, TimeoutError):
    scope: Literal["total", "turn"]

class StreamTimeoutError(ProviderTimeoutError):   # is_retryable = True
    scope: Literal["first_chunk", "chunk"]
```

A tool timeout is **not** an exception for the run. It becomes an error
result (`"TimeoutError: tool 'fetch' timed out after 10s"`), same as any
other tool failure, so the model can try something else.

**Implementation notes.**

- `Context` gets an excluded `timeouts: Timeouts | None`. `run()`
  normalises a number to `Timeouts(total=n)`.
- total: wrap the body of `_events()` (`agent.py:1629`) in
  `asyncio.timeout(t.total)` and convert `TimeoutError` to
  `RunTimeoutError("total")`. `_events` runs inside the single worker
  task that `util.decouple` creates (`util.py:296`), so the timeout scope
  never crosses tasks.
- turn: `asyncio.timeout(t.turn)` around the turn's `async with` in
  `loop()`.
- first_chunk / chunk: in `Stream.__anext__` (`api.py:202`), wrap
  `self._gen.__anext__()` in `asyncio.timeout(...)`; use `first_chunk`
  until `_first_output_seen` (already tracked at `api.py:230`), `chunk`
  after. On timeout close the generator and raise `StreamTimeoutError`.
  `models.stream(..., timeout=)` carries it; with `context=` it reads
  `context.timeouts` (add `timeouts` to the `StreamContext` protocol,
  `api.py:314`, as an optional attribute read with `getattr`).
- tool: `AgentTool` gets `timeout: float | None = None`
  (`agent.py:479`); `tool()` gets `timeout=` on each overload
  (`agent.py:577-634`). In `BoundToolCall._execute` wrap the call section
  (`agent.py:831-861`) in `asyncio.timeout(...)`. The existing
  `except (Exception, CancelledError)` (`agent.py:862`) already turns the
  `TimeoutError` into an error result; just improve the text. The
  effective value is `tool.timeout`, else `timeouts.tools[name]`, else
  `timeouts.tool`. `BoundToolCall` reads the run's `Timeouts` from a
  contextvar set next to `_current_agent` (`agent.py:1667`).
- Approval waits must not count against the tool timeout: the timeout
  starts inside `BoundToolCall`, after `GatedToolCall` got its answer
  (`agent.py:928-939`). They do count against `turn` and `total`; say so
  in the docs, and skip the `turn` timeout while the run is blocked
  (**open question**, see risks).
- Keep the partial turn on cancel or timeout. #341 has this as
  `_add_partial_turn` (harness `agent.py`): keep tool calls whose args
  finished, give each unfinished call an `"Interrupted by user"` error
  result. Move that into core as
  `Context.add_partial(message, tool_message, ended)` and call it from
  the default loop's `except asyncio.CancelledError`. Then
  `stream.messages` is always safe to persist.
- MCP: pass the 0.4 `timeout=` through `AgentTool.timeout` and delete the
  `wait_for` in `client.py:142`.

**Tests** (`tests/agents/test_timeouts.py`, fake clock via short real
sleeps of 10-50 ms): each scope fires and raises or returns the right
thing; tool timeout yields an error result and the run continues; the tool
task is cancelled (assert a `finally` ran); `@ai.tool(timeout=)` beats
`Timeouts.tool`; approval wait does not trip the tool timeout; after a
total timeout `stream.messages` passes
`history_utils.validate` (`history_utils.py:258`); `LOOP_BUFFER = 0`
agent with a slow consumer (documents the caveat below).

**Open PRs.** #341 (partial turn, `bash` timeout): share
`add_partial`. #350 adds `execution_strategy` to the same `tool()`
overloads and `AgentTool` fields: expect a mechanical rebase conflict;
land after it or keep the diff to one line per overload.

**Risks.** With `LOOP_BUFFER = 0` (lockstep, `DurableAgent`) the loop
waits for the consumer, so a slow consumer eats `turn`/`total` time.
Document it. A `turn` timeout during an approval wait would kill
human-in-the-loop runs; the simple rule is "turn timeout covers model
streaming plus tool execution, and is suspended while
`RunStateTracker.blocked`". If that is fiddly, ship `total`,
`first_chunk`, `chunk` and `tool` first and add `turn` after.

### 1c. Automatic retries with backoff

**TS reference.** `maxRetries` (`d.ts:1036`, default 2), `streamRetries`
plus `onError → { retry: true }` for errors after streaming started
(`d.ts:4499-4522`, default off), `RetryError` (`d.ts:9358`).

**Current Python state.** No retry code in `src/ai` outside
`ai.external`. `is_retryable` exists (`errors.py:91`, `:144-150`) and a
cut stream raises a retryable `ProviderIncompleteResponseError`
(`api.py:207-213`). The `Retry` event exists and is handled everywhere
(`events.py:733`) but is never emitted.

One thing the parity doc missed (**verified**): the Anthropic and OpenAI
providers build the vendor SDK client without `max_retries`
(`providers/anthropic/provider.py:82`, `providers/openai/provider.py:80`),
so the SDK default applies. In the installed versions that is 2 for both
(`anthropic.DEFAULT_MAX_RETRIES`, `openai.DEFAULT_MAX_RETRIES`). So direct
Anthropic/OpenAI calls already retry connection errors and 429/5xx before
the stream starts; the gateway client (`httpx`) does not retry at all.
Retries must therefore be made uniform, or direct providers would retry
3 x 3 times.

**Proposed API.**

```python
# ai/models/core/retry.py (new)
@dataclasses.dataclass(frozen=True, kw_only=True)
class RetryPolicy:
    max_retries: int = 2
    initial_delay: float = 2.0
    backoff: float = 2.0
    max_delay: float = 60.0
    jitter: bool = True
    retry_stream: bool = False   # also retry after output started

ai.stream(model, msgs, max_retries=2)                # int or RetryPolicy
await ai.generate(model, msgs, max_retries=ai.RetryPolicy(max_retries=5))

class Agent:
    MAX_RETRIES: ClassVar[int | RetryPolicy] = 2

agent.run(model, msgs, max_retries=0)                # per-run override
```

The delay is `exc.retry_after` when the error has one (#381), capped by
`max_delay`, else exponential. When retries run out, **re-raise the last
provider error** (so `except ai.ProviderRateLimitError` keeps working)
with `exc.add_note("after 2 retries")` and the earlier errors on
`exc.attempts`. This is simpler than a wrapping `RetryError`; see open
question.

**Implementation notes.**

- Before output (covers most failures): in `_stream` (`api.py:444-455`)
  replace `executor._do_stream(request)` with a small async generator
  that loops: open the provider stream, and if it raises a
  `ProviderError` with `is_retryable` **before yielding any event**,
  sleep and reopen. Same loop around `_do_generate` in `generate`
  (`api.py:543`). Record each attempt as a span event on
  `AiStreamSpanData`.
- After output started (`retry_stream=True`): this must live in the agent
  loop, because tools may already be scheduled. In `loop()` catch a
  retryable `ProviderError` raised by the merged stream, call
  `tr.discard_all()` (`agent.py:1051`), `yield events_.Retry()`, and
  restart the turn. `_RetryFilter` (`events.py:762`) already drops late
  output from the discarded tools, and the UI adapter already sends
  `reset-step` (`outbound_stream.py:379`). Tools that had side effects
  are the reason this is off by default.
- Make vendor SDK retries explicit: pass `max_retries=0` in
  `_make_sdk_client` for both providers so one policy applies everywhere.
  A user-supplied SDK client keeps its own setting.
- `StreamTimeoutError` from 1b is retryable, so "no first chunk in 20 s"
  becomes "try again" for free.
- `Context` gets an excluded `retry: RetryPolicy`; `StreamContext`
  gains it the same way as `timeouts`.

**Tests** (`tests/models/core/test_retry.py`,
`tests/agents/test_retry.py`): provider that fails N times then succeeds;
non-retryable error is not retried; `retry_after` honoured (patch
`asyncio.sleep`); failure after first event is not retried by default;
with `retry_stream` the agent emits `Retry`, discards the scheduled tool,
and the final history has one assistant message; `max_retries=0`; the SDK
clients are built with `max_retries=0` (assert on the mock constructor).

**Open PRs.** #381 adds `retry_after` and class-level `is_retryable`;
#382-#384 make stream errors raise the right classes (today a failed
OpenAI stream ends with `finish_reason="error"` instead of raising, per
#382's description). Retries are only as good as those. Land 1c after
#381-#384 if they merge soon; otherwise read `retry_after` with
`getattr(exc, "retry_after", None)`.

**Risks / open questions.** Setting SDK `max_retries=0` changes behaviour
for people who call `provider.sdk_client` themselves; mention it. Is a
default of 2 acceptable inside durable workflows (Temporal already
retries activities)? `DurableAgent` users can set `MAX_RETRIES = 0`.
`RetryError` wrapper vs re-raise: ask maintainers.

### 1d. `prepare_turn`, lifecycle events, run state for tools

**TS reference.** `prepareStep` (`d.ts:6614`), `PrepareStepFunction`
(`d.ts:3564`: `steps`, `stepNumber`, `model`, `instructions`,
`messages`, `initialMessages`, `responseMessages`, `runtimeContext`),
`PrepareStepResult` (`d.ts:3628`: `model`, `toolChoice`, `activeTools`,
`toolOrder`, `instructions`, `messages`, `providerOptions`, call
settings). Callbacks: `onStart`, `onStepStart`,
`onLanguageModelCallStart/End`, `onToolExecutionStart/End`, `onStepEnd`,
`onStepError`, `onError`, `onAbort` (`d.ts:6635-6700`).
`runtimeContext` (`d.ts:6593`).

**Current Python state.** None of it as an API. The only way is to
override `loop()`. Tools can reach the agent and their own call through
`ai.current_agent()` / `ai.current_tool_call()` (`agent.py:1723`,
`:1737`), but not the run's context or any user state.

**Proposed API: `prepare_turn`.**

```python
class Agent:
    async def prepare_turn(self, context: Context) -> Context:
        """Return the context to send for the next model call.

        Return `context` unchanged, or a copy with a different model,
        tools, params or messages for this turn only. To change history
        for good (compaction), edit `context.messages` in place.
        """
        return context

# without a subclass
agent.run(model, msgs, prepare_turn=my_fn)   # async (context) -> Context
```

```python
class Router(ai.Agent):
    async def prepare_turn(self, context):
        if len(context.turns) == 0:                       # TS toolChoice
            return context.model_copy(update={"params": dataclasses.replace(
                context.params or ai.InferenceRequestParams(),
                tool_calling=ai.ToolCallingParams(
                    tool_choice=ai.ToolRef("plan")))})
        if len(context.turns) > 10:                       # TS model
            return context.model_copy(update={"model": cheap_model})
        return context
```

TS `activeTools` is "copy with a filtered `tools` list"; TS
`instructions` is "copy with a different first system message". No
`PrepareStepResult` type is needed: the result is the same `Context` the
loop already passes to `models.stream(context=...)`.

**Proposed API: lifecycle.** Python's answer to callbacks is the event
stream. Two events are missing to make it complete:

```python
class TurnStart(BaseEvent):          # TS onStepStart
    turn: int
    kind: Literal["turn_start"] = "turn_start"

class TurnEnd(BaseEvent):            # TS onStepEnd
    turn: int
    usage: usage_.Usage | None
    message: messages.Message        # assistant message
    tool_message: messages.Message | None
    kind: Literal["turn_end"] = "turn_end"
```

| TS callback | Python |
|---|---|
| `onStart` | code before `async for` |
| `onStepStart` | `TurnStart` |
| `onLanguageModelCallStart/End` | `StreamStart` / `StreamEnd` (exist) |
| `onToolExecutionStart` | `ToolEnd` (args complete, tool scheduled; exists) |
| `onToolExecutionEnd` | `ToolCallResult` (exists) |
| `onStepEnd` | `TurnEnd` |
| `onEnd` | code after `async for`; `stream.stopped_by`, `stream.turns` |
| `onError` / `onAbort` | `try/except` around the loop; `CancelledError` |

For people who want the callback shape, one plain helper over any event
stream (it is ten lines and users could write it themselves, which is the
point):

```python
async for event in ai.agents.on_events(
    stream,
    turn_end=lambda e: store.save(chat_id, stream.messages),
    tool_result=log_tool,
):
    ...
```

**Proposed API: run state for tools** (TS `runtimeContext`).

```python
agent.run(model, msgs, state=Deps(db=db, user_id=uid))

@ai.tool
async def lookup(q: str) -> str:
    deps = ai.current_context().state     # typed: current_context(Deps)
    ...
```

`Context.state: Any` is excluded from serialisation. `current_context()`
is a contextvar set next to `_current_agent` (`agent.py:1667`). Tool
functions keep their plain signatures (the pydantic validator is built
from the signature at `agent.py:669-679`, so an injected parameter would
leak into the schema).

**Implementation notes.** In `loop()`: `request = await
self.prepare_turn(context)`, then `models.stream(context=request)`;
results are still added to the original `context`. Yield `TurnStart`
before and `TurnEnd` after the turn, not for replayed turns. Add both to
`AgentEvent` (`events.py:751`), to `RunStateTracker.feed`'s ignore branch
(`events.py:905`), to `MessageAggregator.feed` (`agent.py:250`: skip,
they carry no new message) and to `to_stream`. Same lines in
`DurableAgent.loop`. `Agent._run` stores the `prepare_turn=` keyword on
the context; the default method calls it when set.

**Tests** (`tests/agents/test_prepare_turn.py`, `test_turn_events.py`):
model swapped on turn 2 (assert via `FakeModel.calls`); tool list filtered
for one turn only; in-place message edit persists, copied edit does not;
event order `TurnStart, StreamStart, ..., StreamEnd, ToolCallResult,
TurnEnd`; no turn events on replay; `on_events` calls sync and async
handlers; `current_context().state` visible in a tool and in a sub-agent
tool (own context); UI stream unchanged by the new events (snapshot test in
`tests/ui/ai_sdk/test_outbound_stream.py`).

**Open PRs.** #341's loop does steering, limits and compaction inline
before each request; with `prepare_turn` those become one override and its
loop copy can go. #350 adds `Agent._loop` as the hook `RemoteAgent`
overrides; no conflict, but touch the same lines in `_run`
(`agent.py:1632`).

**Risks.** New event kinds break exhaustive `match` statements in user
code; label `feature` but mention it. Serialised event logs gain two
kinds. `state=` vs the name `Context` may confuse; alternative name
`deps=`.

### 1e. Tool-call repair

**TS reference.** `repairToolCall` (`d.ts:6618`; `experimental_repairToolCall`
is the deprecated alias, `d.ts:6624`), `ToolCallRepairFunction`
(`d.ts:4001`: gets `messages`, `toolCall`, `tools`, `inputSchema`,
`error: NoSuchToolError | InvalidToolInputError`; returns a tool call or
`null`), `ToolCallRepairError` (`d.ts:9211`).

**Current Python state.** Bad arguments become an error result
(`agent.py:806-813`) and the model usually fixes them next turn, which
costs a full turn. Unknown names crash (0.2). `history_utils.fix_tool_args`
(`providers/history_utils.py:92`) only repairs stored history.

**Proposed API.**

```python
# errors.py
class NoSuchToolError(AIError): tool_name: str; available: list[str]
class InvalidToolInputError(AIError): tool_name: str; tool_args: str

class Agent:
    async def repair_tool_call(
        self,
        tool_call: types.messages.ToolCallPart,
        error: NoSuchToolError | InvalidToolInputError,
        context: Context,
    ) -> types.messages.ToolCallPart | None:
        """Return a fixed call, or None to report the error to the model."""
        return None

agent.run(model, msgs, repair_tool_call=ai.agents.repair_with_model())
```

`ai.agents.repair_with_model(model=None)` is the built-in strategy: one
`ai.generate` call with `output_type=` the tool's validator (strict
structured output) and a prompt holding the bad args and the validation
error. For unknown names it offers the closest name
(`difflib.get_close_matches`) only when the args validate against it.

**Implementation notes.** One place: in `loop()` right before
`tr.schedule(...)` (`agent.py:1526-1528`), via a helper
`await self._checked(event.tool_call, context)` that (1) looks the tool
up, (2) validates args with `_validate_kwargs` (`agent.py:566`), (3) on
failure calls `repair_tool_call` once, (4) resolves the repaired part or
falls back to today's error result. The repaired part keeps the same
`tool_call_id`; replace the part in `stream.message` before
`context.add` so history holds the args that actually ran. Repair runs at
most once per call (no loops).

**Tests** (`tests/agents/test_repair.py`): repair fixes args and the tool
runs with them; history has repaired args; repair returns `None` gives
today's error result; repair raising gives an error result, not a crash;
unknown name repaired to a real tool; approval-gated tool asks for
approval with repaired args; `repair_with_model` against `FakeModel`.

**Open PRs.** #386 (all errors under `AIError`): put the two new classes
where that PR puts tool errors.

**Risks.** Rewriting the assistant message means history differs from what
the provider sent; some providers sign tool-call blocks
(`provider_metadata` on `ToolCallPart`, `messages.py:392`). Keep
`provider_metadata` and test Anthropic thinking + tool use in a live
example before merging.

### 1f. Strict tool schemas

**TS reference.** `strict?: boolean` on a tool
(`@ai-sdk/provider-utils` `index.d.ts:2485`), carried on
`LanguageModelV4FunctionTool.strict`.

**Current Python state.** `ToolSpec` has only `description` and
`params` (`types/tools.py:15`). Strict is used only for structured output
on OpenAI (`providers/openai/protocol.py:608-609`, `:1425-1426`). Tool
wire builders: OpenAI chat `protocol.py:65`, OpenAI responses
`protocol.py:1139`, Anthropic `providers/anthropic/protocol.py:100`,
gateway `providers/ai_gateway/protocol/_shared.py:133-138`.

**Proposed API.**

```python
@ai.tool(strict=True)
async def create_ticket(title: str, priority: Literal["low", "high"]) -> str:
    ...

class ToolSpec(pydantic.BaseModel):
    description: str | None = None
    params: dict[str, Any]
    strict: bool | None = None     # None = provider default
```

**Implementation notes.** `tool()` passes `strict` into `ToolSpec`
(`agent.py:697-705`). Each wire builder emits the provider's flag when
`spec.strict` is true: OpenAI `"strict": True` on the function; gateway
`"strict": true` next to `inputSchema`; Anthropic `"strict": true` on the
tool (**check** the current Anthropic API field and beta header). Strict
mode needs a strict schema: every property required, optional ones
nullable, `additionalProperties: false`. Add one function
`types/tools.py: to_strict_schema(schema: dict) -> dict` and call it at
wire time. It must work on plain dicts, because MCP tools carry raw JSON
Schema (`agents/mcp/client.py:315`), so the OpenAI SDK helper that takes a
pydantic class (`providers/openai/_sdk.py:27`) is not enough. Schemas that
cannot be made strict (free-form `dict[str, Any]` params) raise
`ConfigurationError` at decoration time, not at request time. Because
optionals become nullable, the validator must accept `null` for a
parameter with a default: drop `None` values for such fields before
`model_validate` (`agent.py:572`).

**Tests** (`tests/types/test_tools.py` and one per provider under
`tests/providers/*/`): schema transform cases (optional, nested model,
enum, list, union); wire payload contains the flag; non-strict payload is
byte-identical to today; nullable optional round trip executes the tool
with its default.

**Open PRs.** None touch tool specs. #350 touches `tool()` overloads
(rebase only).

**Risks.** OpenAI strict mode rejects some JSON Schema keywords
(`minLength`, `format` ...); strip or raise? Start with raise, list the
keyword in the message.

### 1g. Model middleware

**TS reference.** `wrapLanguageModel({ model, middleware, modelId,
providerId })` (`d.ts:10918`); `LanguageModelMiddleware` (`d.ts:177`)
with `transformParams`, `wrapGenerate`, `wrapStream`, `overrideProvider`,
`overrideModelId` (`@ai-sdk/provider` `index.d.ts:3414-3755`). Built-ins:
`defaultSettingsMiddleware`, `defaultInstructionsMiddleware`,
`extractReasoningMiddleware`, `extractJsonMiddleware`,
`simulateStreamingMiddleware`, `addToolInputExamplesMiddleware`,
`defaultEmbeddingSettingsMiddleware` (`d.ts:10773-10885`).

**Current Python state.** No middleware. But the seam exists: a model is
any object with `id` and a `provider` that has `stream` and `generate`
(`ModelLike` / `ProviderLike`, `models/core/model.py:32-85`), and
`Context.model` accepts `ModelLike` (`agent.py:1088`). So middleware is
"a provider that wraps a provider", in plain Python.

**Proposed API.**

```python
# ai/models/core/middleware.py (new)
@dataclasses.dataclass(frozen=True)
class ModelRequest:                 # public twin of _StreamRequest
    model: ModelLike
    messages: list[types.messages.Message]
    tools: Sequence[types.tools.Tool] | None = None
    output_type: type[pydantic.BaseModel] | None = None
    params: InferenceRequestParams | None = None

class Middleware:
    """Subclass and override what you need."""
    async def transform(self, request: ModelRequest) -> ModelRequest:
        return request
    def stream(self, request, call_next) -> AsyncGenerator[types.events.Event]:
        return call_next(request)
    async def generate(self, request, call_next) -> types.messages.Message:
        return await call_next(request)

def wrap_model(model: ModelLike, *middleware: Middleware) -> ModelLike: ...

model = ai.wrap_model(
    ai.get_model("anthropic:claude-sonnet-5-5"),
    ai.middleware.default_params(ai.InferenceRequestParams(...)),
    Guardrail(),
)
```

Built-ins to ship: `default_params` (TS `defaultSettingsMiddleware`),
`extract_reasoning(tag="think")` (turns `<think>` text into
`ReasoningStart/Delta/End`; matters for open-weight models on OpenRouter),
`simulate_streaming` (turns `generate` into events with
`_replay_message_events`, `events.py:489`). Cache and logging go in the
docs as 15-line examples.

**Implementation notes.** `wrap_model` returns a small `_WrappedModel`
(`id`, `provider`) whose provider keeps the inner `name` (telemetry reads
`model.provider.name` at `agent.py:1656` and `api.py:427`; #341 looks up
prices by `provider.name:id`). The first middleware is outermost, as in
TS. `ModelRequest` replaces `_StreamRequest` (`api.py:38`) and stays
importable under the old private name. If `generate` is not overridden and
the inner provider raises `NotImplementedError`, let it through so
`ai.generate` falls back to streaming (`api.py:547`).

**Tests** (`tests/models/core/test_middleware.py`): order of two
middlewares; `transform` changes params seen by the provider; `stream`
wrapper can filter events and the hydrated message reflects it; wrapped
model works in `Agent.run`, in `ai.generate`, with retries (1c wraps the
outermost call) and with `FakeModel`; `extract_reasoning` across chunk
boundaries; pickling a `Context` with a wrapped model (**check**: #350
pickles agents for remote runs).

**Open PRs.** #350/#351 pickle models and send them to workers: a wrapped
model must pickle (make `_WrappedModel` a pydantic model or a dataclass
with picklable middleware). Mention in the PR.

**Risks.** `Context.model` is `SerializeAsAny[Model | ModelLike]`
(`agent.py:1088`): decide what a wrapped model serialises to (proposal:
the inner model; middleware is code, not data).

## 5. Phase 2: harness building blocks

**Ground rule: do not build a second `ai.harness`.** Draft PR #341
(`src/ai/harness/`: `agent.py`, `events.py`, `prompts.py`, `tools.py`,
`__main__.py`) already has: steering through a `steer` hook asked before
each request, `MAX_TURNS` / `MAX_TOKENS` / `MAX_USD`, a shared `Budget`
with `to_usd` from models.dev prices, `compact()` with an automatic
trigger, a `subagent` tool, `read` and `bash` (process-group kill on
timeout), "interrupt keeps the partial turn", and a CLI. It is a draft, last
updated 2026-11-16, with an empty description.

So each item below says one of: **lower** (move a piece of #341 into core so
every agent gets it), **extend** (add to `ai.harness` after #341), or
**new** (nothing upstream yet). Before starting Phase 2, ask the author of
#341 which pieces they want lowered (question 3 in section 10). Nothing was
posted on GitHub while writing this plan.

### 2a. History hygiene helpers (new)

**TS reference.** `pruneMessages({ messages, reasoning, toolCalls,
emptyMessages })` (`d.ts:8088`), `validateUIMessages` (`d.ts:7736`),
`convertToModelMessages` (`d.ts:6852`).

**Current Python state.** `providers/history_utils.py` has `repair`,
`validate`, `inspect`, `close_orphaned_tool_calls`, `fix_tool_args`,
`drop_internal`. It is not exported from `ai` (`__init__.py` has no
`history`). No pruning, no token estimate. The harness estimates a context
breakdown by hand at 3.5 chars per token (`harness/app.py:168-202`) and
maps reasoning efforts per provider (`harness/app.py:282-306`,
`harness/config.py:170-181`).

**Proposed API.**

```python
ai.history.repair(messages)                 # re-export of history_utils
ai.history.prune(
    messages,
    reasoning="before-last-message",        # "all" | "before-last-message" | "none"
    tool_calls="before-last-2-messages",    # same literals as TS, or a list
    tools=None,                             # only these tool names
) -> list[Message]

ai.history.estimate_tokens(messages) -> int             # len(json) // 4
ai.history.context_breakdown(context) -> dict[str, int] # system/tools/messages
```

`context_breakdown` uses the provider-reported `input_tokens` of the last
turn when present and splits it by estimated share, which is what the
harness does. Effort: add `ReasoningParams.effort` clamping per provider
(unknown level maps to the nearest supported one with a logged warning)
instead of an error; the level lists live next to each protocol's
`_apply_*_params` (`providers/anthropic/protocol.py:508`,
`providers/openai/protocol.py:403`).

**Notes.** Add `src/ai/history.py` that imports from
`providers/history_utils` (keep the old path). Pruned tool calls must drop
call and result together; reuse `check_tool_ids`
(`history_utils.py:124`) in tests. **Tests:**
`tests/test_history.py`, table-driven against the TS doc examples.
**Open PRs:** #386 moves `IntegrityError` under `AIError`; no conflict.
**Risk:** models with signed reasoning reject histories whose reasoning was
removed for the *last* assistant turn; that is why the default keeps it.

### 2b. Steering (lower + extend #341)

**TS reference.** `experimental_createSteering()` (`d.ts:3827`),
`Steering.steer(message, { id, interrupt })` and `.queue(message)`
(`d.ts:3731-3773`), `SteeringOutcome` (`d.ts:3710`), option
`experimental_steering`.

**Current Python state.** None in core. #341 asks a `steer` hook before
every request; the interface must answer every ask, even with an empty
list. That fits a terminal REPL and is awkward for a web server, where
messages arrive on another HTTP request at any time.

**Proposed API** (a queue the loop drains, as in TS):

```python
steering = ai.Steering()

async with agent.run(model, msgs, steering=steering) as stream:
    ...

# from any other task (another HTTP request handler):
outcome = await steering.steer("Use Paris, Texas instead.")   # next turn
outcome = await steering.queue("Then write tests.")           # after final answer
# outcome.delivered: bool, outcome.turn: int | None, outcome.reason: str | None
```

**Notes.** `Steering` holds two `collections.deque`s and futures for
outcomes. In `loop()`, before `stop_reason`: move waiting steer messages
into `context.messages` as user messages and yield
`events_.Steered(messages=...)` (#341's event, lowered). When
`keep_running()` is false and a queued message exists, add it and continue
(stop conditions still apply). At run end resolve leftovers as not
delivered with reason `"finished"`, `"stop-condition"`, `"blocked"`,
`"aborted"` or `"error"` (TS `SteeringNotDeliveredReason`, `d.ts:3706`).
Sub-agents do not get the parent's steering (same reasoning as #341's
`Subagent.STEERING = False`). The UI adapter maps `Steered` to a data part
(3d). Skip TS `interrupt: true` (section 9).

**Tests:** steer during a tool call lands before the next model call;
steer before the run starts lands in turn 0; queue continues after a final
answer; outcome reasons; same id twice returns the first outcome.
**Open PRs:** #341. Offer this as a replacement for its hook-based
steering, keeping the hook version as the CLI's way to feed the queue.
**Risk:** steering only works while the run lives in this process; with
serverless suspend/resume a "steer" is just the next request's user
message. Document that.

### 2c. Compaction (lower #341)

**TS reference.** Manual: `prepareStep` + `pruneMessages`
("Context Management" in `docs/03-agents/04-loop-control.mdx`).
Provider-side compaction via provider options.

**Current Python state.** Server-side only:
`ContextManagementParams(compaction=TokenThreshold(n))`
(`models/core/params.py:176`). #341 has client-side
`compact(context, keep_recent_tokens=)` that summarises old history with
the same prefix and tools (so the prompt cache hits) and a trigger at
`window - RESERVE_TOKENS`.

**Proposed API.**

```python
new_messages, summary, usage = await ai.agents.compact(
    context, keep_recent_tokens=20_000, prompt=ai.agents.SUMMARY_PROMPT)

class MyAgent(ai.Agent):
    async def prepare_turn(self, context):
        if ai.history.estimate_tokens(context.messages) > 150_000:
            context.messages[:], summary, _ = await ai.agents.compact(context)
        return context
```

**Notes.** Move `compact` and its two prompt constants from #341's
`harness/agent.py` / `prompts.py` to `ai/agents/compaction.py`; the
harness keeps the automatic trigger and yields `events_.Compacted`. Use
`ai.history.estimate_tokens` instead of its inline
`len(model_dump_json()) // 4`. The context window comes from models.dev
(`_modelsdev.get_model_by_id`, used by #341); expose it as
`ai.models.context_window(model) -> int | None` so the harness can stop
hard-coding it (`harness/config.py:54-130`).
**Tests:** cut point never splits a tool call from its result; a leading
system message survives; nothing to cut returns the input; `FakeModel`
script for the summary request. **Open PRs:** #341 owns the code; do this
as a follow-up after it merges, or as a suggestion on it. **Risk:**
summarising with tools attached and `tool_choice=NONE` is not supported by
every provider; fall back to no tools.

### 2d. Budgets and cost (lower #341, use #399)

**TS reference.** No budget primitive; usage on results
(`totalUsage`), gateway cost in provider metadata.

**Current Python state.** `Usage` has tokens only (`types/usage.py:8`).
Cost shows up ad hoc in `usage.raw` for external harnesses
(`external/claude_code/wire.py:516-517`, `external/pi/wire.py:421`). #399
keeps gateway finish metadata and raw usage (which holds `gatewayCost`).
#341 has `Budget(max_tokens, max_usd)`, `to_usd(prices, usage)` and
`UnknownCostError`.

**Proposed API.**

```python
ai.cost(model, usage, provider_metadata=None) -> float | None
# provider-reported cost first (gateway, external CLIs), else models.dev prices

budget = ai.Budget(max_tokens=2_000_000, max_usd=5.0)
agent.run(model, msgs, budget=budget)      # shared with sub-agents
print(budget.usage, budget.usd)
```

**Notes.** A budget is a stop condition with shared state: `stop_reason`
(1a) checks `context.budget.exceeded()` and yields
`LimitReached(limit="tokens" | "usd")`. Spend is recorded at `StreamEnd`,
as in #341. Sub-agents find the parent's budget through a contextvar, as
in #341. **Tests:** take #341's `tests/harness/test_agent.py` budget cases
and run them against `ai.Agent`. **Open PRs:** #341 (lower `Budget`,
`to_usd`), #399 (read `gatewayCost` once it lands). **Risk:** models.dev
prices can be missing or stale; `max_usd` with unknown prices raises
(#341's choice), which is right.

### 2e. Permission modes (new)

**TS reference.** Core: `toolApproval` (`d.ts:6599`) and per-tool
`needsApproval`. Harness: `permissionMode`, e.g. `'allow-edits'`
(`docs/03-ai-sdk-harnesses/03-tools.mdx:245-250`).

**Current Python state.** `require_approval` is a bool fixed at
decoration time (`types/tools.py:39`, checked at `agent.py:560`). The
harness rebuilds every tool per request to flip it
(`harness/tools.py:260`, `:298`: `require_approval=not auto_approve`).
External CLIs run with their own modes.

**Proposed API.** Core gets one hook; modes are a harness-level policy on
top.

```python
type ApprovalDecision = Literal["allow", "ask", "deny"]

class Agent:
    async def tool_approval(self, call: ToolCall) -> ApprovalDecision:
        return "ask" if call.tool.require_approval else "allow"

agent.run(model, msgs, tool_approval=my_policy)   # (call) -> decision

# ai.harness (after #341)
@ai.tool(effect="write")          # "read" | "write" | "exec"; default "read"
async def edit_file(...): ...

ai.harness.Agent.PERMISSION_MODE = "default"
# "default": ask for write + exec    "allow-edits": ask for exec only
# "plan": deny write + exec          "bypass": allow all
```

**Notes.** `ToolResolver.resolve` always returns the bound call; the loop
asks `tool_approval` before scheduling: `"allow"` schedules it,
`"ask"` wraps it in `GatedToolCall` (`agent.py:888`), `"deny"` schedules
an error result `"Rejected: denied by policy"` (same text shape as
`agent.py:943`). `ToolCall` (`agent.py:959`) gains a `tool` property.
`effect` is a field on `AgentTool`, not on the serialised `Tool`. MCP
tools default to `"exec"` (unknown side effects).
**Tests:** each decision; policy sees validated kwargs (path-based rules);
mode table; a denied call does not create a hook; sub-agent inherits the
policy. **Open PRs:** #341 has no approvals yet, so this is additive.
#350's `execution_strategy` is orthogonal. **Risk:** `"deny"` vs UI state:
map it to `tool-output-denied` (`ui_events.py:274`).

### 2f. Sandbox interface: fs and exec (new, largest item)

**TS reference.** `Experimental_SandboxSession`
(`@ai-sdk/provider-utils` `index.d.ts:2144`): `readFile`,
`readBinaryFile`, `readTextFile`, `writeFile`, `writeBinaryFile`,
`writeTextFile`, `listDirectory`, `deleteFile`, plus stat, run and spawn
(option types `Experimental_SandboxRunOptions`, `...SpawnOptions`,
`...StatOptions`). Passed as `experimental_sandbox` and changeable in
`prepareStep` (`d.ts:3618`, `:3684`). Adapters: `@ai-sdk/sandbox-vercel`,
`@ai-sdk/sandbox-just-bash`.

**Current Python state.** Nothing. #341's `read` and `bash` work on the
host. The harness runs model-written commands on the host with a
hand-made path check (`harness/workspace.py:26`), an env filter
(`harness/tools.py:86`) and `asyncio.wait_for`
(`harness/tools.py:273-330`). #350/#351 solve a different problem: they
run *Python functions* (a tool body or the whole loop) in a worker inside
Vercel Sandbox.

**Proposed API.**

```python
# ai/sandbox.py (new)
class ExecResult(pydantic.BaseModel):
    exit_code: int | None      # None = killed
    output: str                # stdout + stderr, interleaved
    timed_out: bool = False

class Sandbox(Protocol):
    async def read_file(self, path: str) -> bytes: ...
    async def write_file(self, path: str, data: bytes) -> None: ...
    async def list_dir(self, path: str = ".") -> list[DirEntry]: ...
    async def delete_file(self, path: str) -> bool: ...
    async def stat(self, path: str) -> FileStat | None: ...
    async def run(self, command: str, *, cwd: str | None = None,
                  env: Mapping[str, str] | None = None,
                  timeout: float | None = None) -> ExecResult: ...
    def spawn(self, command: str, **kw) -> AsyncGenerator[bytes]: ...

class LocalSandbox:            # a directory on this machine; NOT a jail
    def __init__(self, root: Path, *, env: Mapping[str, str] | None = None): ...

agent.run(model, msgs, sandbox=LocalSandbox(root))   # or ai.sandbox.use(sbx)
sbx = ai.sandbox.current()                            # inside a tool

tools = ai.harness.tools.for_sandbox()   # read, write, edit, list, grep, bash
```

**Notes.** `LocalSandbox` takes the harness's containment check and
#341's `bash` process-group kill. Name it honestly: it scopes paths and
env, it does not isolate. The real isolation backend is a
`VercelSandbox(Sandbox)` in `ai.contrib.sandbox` built on #351's
`vercel.py` plumbing. #341's `read`/`bash` become thin wrappers over
`ai.sandbox.current()` with `LocalSandbox(cwd)` as the default, so the
CLI behaves the same. `spawn` feeds a `StreamingTextTool`
(`agent.py:358`) for live output. Tool timeouts come from 1b; permission
effects from 2e.
**Tests:** path escape (`..`, absolute, symlink) refused; timeout kills
children (spawn `sleep 60 &`); env not leaked; conformance suite run
against `LocalSandbox` and an in-memory fake, reusable by adapters.
**Open PRs:** #341 (tools), #350 (the `Runner` protocol), #351 (Vercel
glue). Agree on the split first: `Runner` = "run my Python there",
`Sandbox` = "files and processes there". **Risks:** API surface is large
and TS still marks it experimental; ship under `ai.sandbox` with an
"experimental" note in the docs and keep `spawn` out of the first PR.

## 6. Phase 3: integration features

### 3a. MCP completeness

**TS reference.** `createMCPClient({ transport, authProvider, maxRetries,
onUncaughtError, elicitation })`
(`docs/07-reference/01-ai-sdk-core/23-create-mcp-client.mdx`); transports
`{ type: 'http' | 'sse' }` and stdio; client methods `tools({ schemas })`,
`listTools`, `toolsFromDefinitions`, `listResources`, `readResource`,
`listResourceTemplates`, `listPrompts`, `getPrompt`, `complete`,
`onElicitationRequest` (`docs/03-ai-sdk-core/16-mcp-tools.mdx`).

**Current Python state.** `agents/mcp/client.py` exports only
`get_stdio_tools`, `get_http_tools`, `close_connections`
(`client.py:21-25`). Tools only. Fixed 30 s timeout (`:142`). Errors are
`RuntimeError` (`:147`, `:157`). Results keep only the first text part or
the raw content list (`:161-174`), so images are lost. Static headers only
(`:273`). The connection key ignores headers, env and cwd (`:210`,
`:270`), so two servers that differ only by auth header share one
connection within a run.

**Proposed API.** Keep the two functions; add a client object for the
rest.

```python
async with ai.mcp.connect_http(url, headers=..., auth=oauth,
                               timeout=30, max_retries=2) as client:
    tools = await client.tools(prefix="gh")           # list[AgentTool]
    res = await client.list_resources()
    body = await client.read_resource(uri)            # ai.messages.ContentOutput
    prompts = await client.list_prompts()
    msgs = await client.get_prompt("review", {"pr": "12"})  # list[Message]

ai.mcp.connect_stdio("npx", "-y", "server", env=..., cwd=...)
ai.mcp.connect_sse(url, headers=...)
ai.mcp.get_sse_tools(url, ...)                        # sibling of get_http_tools
```

Elicitation maps to the existing hook system: the client's elicitation
callback awaits `ai.hook(f"elicit_{id}", payload=ai.mcp.Elicitation)`
(`agents/hooks.py:158`), so UIs and serverless resume handle it like an
approval. OAuth: accept any `httpx.Auth` in `auth=` and pass it to the
HTTP client; the `mcp` package ships an OAuth provider of that shape
(**check** the class name in `mcp>=2`, the version pinned in
`pyproject.toml`).

**Notes.** Split in three PRs (section 7). Tool results: map MCP image and
resource content to `ai.content_output(...)` so providers send real image
blocks. Include a hash of headers/env/cwd in the connection key. Retries
reuse `RetryPolicy` (1c) for transport errors only, never for tool errors.
Errors become `ai.errors.MCPError(AIError)` (coordinate with #386).
**Tests:** extend `tests/agents/mcp/test_client.py` with an in-process
server per feature; elicitation round trip through `resolve_hook`; two
header sets get two connections. **Open PRs:** #372 (merged) fixed
parallel MCP calls across event loops; keep its locking. **Risks:** the
`mcp` SDK API moved between majors; every call here needs a check against
the pinned version.

### 3b. Checkpointing

**TS reference.** `WorkflowAgent`
(`docs/03-agents/07-workflow-agent.mdx`) and manual persistence in
`onStepEnd` / `onEnd`.

**Current Python state.** State is already checkpoint-friendly: messages
are pydantic, pending hooks live in history as `HookPart`s, and a new
process resumes by replay (`_process_interrupted_hooks`,
`agent.py:87-150`; `resolve_hook` before iterating). What is missing is
storage and a moment to save. `DurableAgent` (`durable.py:21`) only
splits the loop for workflow engines. The harness saves whole chats from
the client (`harness/store.py`), so a server crash mid-run loses the turn.

**Proposed API.**

```python
# ai/checkpoint.py (new)
class Checkpoint(pydantic.BaseModel):
    thread_id: str
    seq: int
    messages: list[Message]
    metadata: dict[str, Any] = {}
    created_at: datetime.datetime

class Checkpointer(Protocol):
    async def load(self, thread_id: str, seq: int | None = None) -> Checkpoint | None: ...
    async def save(self, thread_id: str, messages: list[Message],
                   metadata: Mapping[str, Any] | None = None) -> Checkpoint: ...
    def history(self, thread_id: str) -> AsyncGenerator[Checkpoint]: ...

saver = ai.checkpoint.SQLiteCheckpointer("chats.db")   # also MemoryCheckpointer

prev = await saver.load(chat_id)
msgs = [*(prev.messages if prev else []), ai.user_message(text)]
async with agent.run(model, msgs) as stream:
    async for event in ai.checkpoint.saving(stream, saver, chat_id):
        ...
```

`saving` is a plain wrapper generator: it saves `stream.messages` on every
`TurnEnd` (1d), on `RunBlocked` and in `finally` (so a cancelled run with
a partial turn from 1b is saved too). Time travel is
`saver.load(thread_id, seq=n)` and running from there.

**Notes.** Core ships memory and SQLite (stdlib `sqlite3` through
`asyncio.to_thread`; no new dependency). Postgres and Redis go in docs or
`ai.contrib` as 40-line examples of the protocol. **Tests:** conformance
suite over both backends; kill a run after turn 2, load, resume, final
history equals an uninterrupted run (`FakeModel`); a pending approval
survives save/load and resumes. **Open PRs:** none. **Risk:** message
schema changes between releases; store `ai.__version__` in `metadata` and
validate on load.

### 3c. Resumable UI streams

**TS reference.** `consumeSseStream` on `createUIMessageStreamResponse`
(`d.ts:7825`), the `resumable-stream` package
(`createResumableStreamContext`, `createNewResumableStream`,
`resumeExistingStream`), client `resumeStream` (`d.ts:7228`) with a GET to
`/api/chat/[id]/stream`, `activeStreamId` bookkeeping
(`docs/04-ai-sdk-ui/03-chatbot-resume-streams.mdx`).

**Current Python state.** `to_sse` (`outbound_stream.py:673`) is tied to
the request: when the client disconnects, the generator is closed and the
run is cancelled.

**Proposed API.**

```python
# ai/ui/ai_sdk/resumable.py (new)
class StreamStore(Protocol):
    async def append(self, stream_id: str, chunk: str) -> None: ...
    async def close(self, stream_id: str) -> None: ...
    def read(self, stream_id: str, start: int = 0) -> AsyncGenerator[str]: ...

store = ai.ui.ai_sdk.MemoryStreamStore()        # Redis version in docs

# POST /api/chat
stream_id = ai.messages.generate_id("stream")
ai.ui.ai_sdk.detach(to_sse(events), store, stream_id)   # runs to the end
return StreamingResponse(store.read(stream_id), headers=UI_MESSAGE_STREAM_HEADERS)

# GET /api/chat/{id}/stream
return StreamingResponse(store.read(active_stream_id))  # replay, then follow
```

**Notes.** `detach` starts a task that drains the SSE generator into the
store and closes it; the HTTP response is just a reader, so a disconnect
no longer cancels the run. Stopping becomes explicit: a stop endpoint
cancels the task (the TS docs have the same caveat, "abort breaks
resumable streams"). The app stores `active_stream_id` with the chat (3b's
`metadata` is a natural place). **Tests:** reader joins mid-stream and
gets every chunk once; two readers; reader after close gets the full
replay then `[DONE]`; cancelling the task writes an `abort` chunk (3d).
**Open PRs:** none. **Risk:** unbounded memory in the memory store; add a
TTL and a max size.

### 3d. UI stream: data parts, sources, metadata, abort, errors

**TS reference.** `createUIMessageStream({ execute({ writer }) })` with
`writer.write({ type: 'data-...' })` and `writer.merge`
(`d.ts:7739-7783`), `messageMetadata` on the UI stream options
(`d.ts:3021`), `onError` to choose the error text, source parts, the
`abort` chunk.

**Current Python state.** The chunk types exist but nothing produces them:
`UIDataEvent` (`ui_events.py:159`) is only serialised
(`outbound_stream.py:619`); `UISourceUrlEvent` (`ui_events.py:110`),
`UIAbortEvent` (`:346`) and `UIMessageMetadataEvent` (`:354`) are never
emitted. `to_sse` hard-codes the error text
(`outbound_stream.py:685-691`). The finish chunk carries only stored
message metadata (`outbound_stream.py:597`). So the harness re-implements
`to_sse` to inject metadata and a real error message
(`harness/app.py:335-363`).

**Proposed API.**

```python
# inside a tool or a custom loop
await ai.emit_data("progress", {"done": 3, "total": 10}, transient=True)
await ai.emit_data("artifact", {"path": p}, id="artifact-1")   # id = update in place

# new AgentEvent
class Data(BaseEvent):
    name: str; data: Any; id: str | None = None; transient: bool = False
    tool_call_id: str | None = None
    kind: Literal["data"] = "data"

ai.ui.ai_sdk.to_sse(
    events,
    message_metadata=lambda event: {...} | None,   # called on StreamEnd / end
    on_error=lambda exc: f"{type(exc).__name__}: {exc}",
)
```

**Notes.** `emit_data` is `runtime.get_runtime().put_event(Data(...))`
(`agents/runtime.py:31`), the same path partial tool results use.
`to_stream` maps `Data` to `UIDataEvent`, `LimitReached` / `Steered` /
`Compacted` to `data-limit` / `data-steering` / `data-compaction`, and
provider web-search results (`BuiltinToolResult`, `events.py:210`) to
`source-url` (**check** per provider what the result holds). Default
metadata on finish: total usage and `stopped_by`. On `CancelledError` /
`GeneratorExit` with a store attached (3c) emit `abort`. Non-transient
data parts must round-trip: `to_ui_messages`
(`ui/ai_sdk/outbound_messages.py`) and `to_messages` need to carry and
then ignore them. **Tests:** extend
`tests/ui/ai_sdk/test_outbound_stream.py` with wire snapshots for each new
chunk; `on_error` text; metadata callback; data emitted from a sub-agent
tool arrives with the right `tool_call_id`. **Open PRs:** #396 (draft,
"Align UI conversion and telemetry reference contracts") touches the same
docs; rebase. **Risk:** `Data` events in history: keep them out of
`Context.messages` (events only), otherwise providers see them.

## 7. PR-sized breakdown

Order matters only where "needs" says so. Each PR includes tests, docs
under `docs/ai-python/content/docs/`, passes the four CI commands, and has
one label.

| # | Title | Label | Scope | Accept when | Needs |
|---|---|---|---|---|---|
| 1 | Keep non-dict tool results as they are on replay | fix | 0.1 | str/list/int/model results survive UI round trip with `tools=`; second turn runs | - |
| 2 | Report unknown tool names to the model | fix | 0.2 | run continues; error result lists available tools | - |
| 3 | Drop unfinished tool parts on request (`unfinished_tools=`) | fix | 0.3 | stopped-run histories replay without warnings or re-execution | - |
| 4 | Add turn records, `MAX_TURNS` and `stop_when` | breaking | 1a | default cap 20; `stopped_by`; `LimitReached` event; `DurableAgent` covered | - |
| 5 | Add `TurnStart` / `TurnEnd` and `on_events` | feature | 1d events | event order test; UI stream unchanged | 4 |
| 6 | Add `prepare_turn` and run `state` | feature | 1d rest | model/tools/params per turn; `current_context()` | 4 |
| 7 | Add stream and tool timeouts | feature | 1b: `first_chunk`, `chunk`, `tool`, `@ai.tool(timeout=)`, MCP (0.4) | timeouts fire; tool timeout is an error result | - |
| 8 | Add run and turn timeouts; keep the partial turn | feature | 1b: `total`, `turn`, `Context.add_partial` | history valid after timeout and cancel | 4, 7 |
| 9 | Retry model calls that fail before output | feature | 1c part 1, SDK `max_retries=0` | backoff + `retry_after`; one policy for all providers | #381 (soft) |
| 10 | Retry mid-stream failures with `Retry` | feature | 1c part 2 | tools discarded; UI gets `reset-step` | 9 |
| 11 | Add `repair_tool_call` | feature | 1e | repaired args run and land in history | 2 |
| 12 | Add strict tool schemas | feature | 1f | flag on all 4 wire formats; non-strict payload unchanged | - |
| 13 | Add `ai.wrap_model` and middleware | feature | 1g + 3 built-ins | works in `run`, `stream`, `generate`; pickles | - |
| 14 | Add `ai.history`: prune, estimate, breakdown | feature | 2a | TS `pruneMessages` cases pass | - |
| 15 | Clamp reasoning effort per provider | fix | 2a effort | unknown level warns, does not fail | - |
| 16 | Add `tool_approval` policy | feature | 2e core | allow / ask / deny; UI denied state | 2 |
| 17 | Add `ai.Steering` | feature | 2b | steer + queue + outcomes | 4, #341 talk |
| 18 | Move `compact` into core | feature | 2c | harness uses it via `prepare_turn` | 6, 14, #341 |
| 19 | Add `ai.Budget` and `ai.cost` | feature | 2d | shared with sub-agents; gateway cost used | 4, #341, #399 |
| 20 | Add `ai.sandbox` protocol and `LocalSandbox` | feature | 2f part 1 (no `spawn`) | conformance suite | 7 |
| 21 | Sandbox tools and permission modes in `ai.harness` | feature | 2f part 2, 2e modes | #341 CLI unchanged by default | 16, 20, #341 |
| 22 | Emit UI data parts, metadata and error text | feature | 3d | wire snapshots; harness drops its `to_sse` copy | 5 |
| 23 | MCP client object, resources and prompts | feature | 3a part 1 | in-process server tests | 7 |
| 24 | MCP SSE transport, auth and retries | feature | 3a part 2 | key includes headers; `httpx.Auth` accepted | 9, 23 |
| 25 | MCP elicitation through hooks; rich tool results | feature | 3a part 3 | resolve via `resolve_hook`; images reach the model | 23 |
| 26 | Add `ai.checkpoint` with memory and SQLite | feature | 3b | kill/resume test | 5, 8 |
| 27 | Add resumable UI streams | feature | 3c | reconnect mid-stream gets every chunk once | 22 |

Suggested first week: PRs 1, 2, 3 (independent, small, obviously right),
then 4, which carries the one design discussion.

## 8. What the harness in `next-monorepo` deletes

| Piece | Harness code today | After |
|---|---|---|
| PR 1 | monkeypatch `inbound_messages._normalize_tool_result` (`app.py:33-37`) | delete |
| PR 3 | `drop_unfinished_tools` and `UNFINISHED_TOOL_STATES` (`app.py:139-165`) | `to_messages(..., unfinished_tools="drop")` |
| PR 4 | nothing: the loop is unbounded today | set `MAX_TURNS`; show `stopped_by` in the UI |
| PR 5, 22 | `events()` wrapper that sums usage (`app.py:311-322`) and the hand-built finish metadata (`app.py:335-357`) | `to_sse(..., message_metadata=...)` reading `stream.turns` |
| PR 22 | own `try/except` that formats the error chunk and `[DONE]` (`app.py:358-363`) | `to_sse(..., on_error=...)` |
| PR 7 | `asyncio.wait_for` + `proc.kill()` in `run_command` / `run_python` (`tools.py:273-330`), `httpx` timeout in `fetch_url` (`tools.py:403`) | `@ai.tool(timeout=...)` and `Sandbox.run(timeout=)` |
| PR 9 | none (errors go straight to the user) | default retries; nothing to write |
| PR 12 | none | `strict=True` on `write_todos`, `create_chart` for open-weight models |
| PR 13 | provider-specific `params` branches (`app.py:282-306`) | `default_params` middleware per provider in `config.resolve` |
| PR 14 | `_chars`, `_tool_chars`, `context_breakdown` (`app.py:168-202`), `_input_tokens` (`app.py:253-262`, also 0.5) | `ai.history.context_breakdown(stream.context)` |
| PR 15 | effort tables and fallback (`config.py:170-181`, `app.py:283-290`) | pass the level through |
| PR 16, 21 | rebuilding tools with `require_approval=not auto_approve` (`tools.py:260`, `:298`) | `PERMISSION_MODE` per request |
| PR 17 | none: a new message while a run is active means stop + resend | `steering.steer(text)` endpoint |
| PR 18 | none: long chats hit the window | automatic compaction |
| PR 19 | usage totals only | cost in metadata; per-chat `max_usd` |
| PR 20, 21 | `Workspace.path` containment (`workspace.py:26-31`), `_safe_env` (`tools.py:86`), `read_file` / `write_file` / `edit_file` / `list_files` / `search_files` / `run_command` bodies | `LocalSandbox(ws.root)` + `ai.harness.tools.for_sandbox()`; later a real sandbox |
| #341 | `delegate_task` (`tools.py:425-450`) | `ai.harness.subagent` |
| PR 26 | client-driven `PUT /api/chats/{id}` and JSON files (`store.py`) | server saves each turn through a `Checkpointer` |
| PR 27 | none: a reload loses the live stream | `GET /api/chats/{id}/stream` |

The harness also defers every approval to the next request
(`app.py:316-318`, `ai.defer_hook`) and applies answers with
`apply_approvals` (`app.py:334`). That code stays: it is the intended
serverless pattern, and it already works.

## 9. Deferred

| Item | TS name | Why later |
|---|---|---|
| Signed approvals | `experimental_toolApprovalSecret` (`d.ts:6610`) | TS-experimental; you asked to delay it. Server-side checkpoints (3b) remove most of the need, since the server no longer trusts client-held history. |
| Steering that cancels the current model call | `steer(..., { interrupt: true })` | Experimental in TS; needs 1c's mid-stream restart first; billing surprises. |
| Callback-driven stream retry | `streamRetries` + `onError → { retry }` | PR 10's flag covers the common case. |
| Typed call options | `callOptionsSchema`, `prepareCall` | Python has keyword arguments and subclasses. |
| Tool input refinement | `experimental_refineToolInput` | Experimental; `repair_tool_call` and pydantic validators cover it. |
| Tool concurrency limit | `toolCallConcurrency` | Small (a semaphore in `ToolRunner.schedule`, `agent.py:1011`) but low demand; add when a sandbox needs sequential edits. |
| Tool search / deferred loading | `toolSearch`, `deferLoading` | Niche until tool counts are large; provider-specific. |
| Tool drift detection | `fingerprintTools`, `detectToolDrift` | Niche. |
| Code mode | `@ai-sdk/code-mode` | Experimental; needs the sandbox first. |
| Policy engine approvals | `@ai-sdk/policy-opa` | `tool_approval` (2e) is the hook; OPA is an example, not core. |
| MCP Apps, MCP events, WebMCP | docs `17-mcp-apps`, `17-mcp-events` | Experimental and UI-side. |
| Partial structured output streaming | `Output.object` partial stream | Useful but not a harness need; separate design. |
| More built-in middleware | `extractJsonMiddleware`, `addToolInputExamplesMiddleware`, embedding/image middleware | Easy to add once `wrap_model` exists; wait for demand. |
| Workflow harness utilities | `@ai-sdk/workflow-harness` | Depends on a workflow engine choice. |
| More external CLI adapters, skills upload | `HarnessAgent` adapters, `uploadSkill` | `ai.external` has four; #341 covers skills + `AGENTS.md`. |
| Postgres / Redis backends in core | - | Keep core dependency-free; publish as examples of the 3b / 3c protocols. |
| Sandbox `spawn` with stdin, port exposure | `Experimental_SandboxSpawnOptionsWithStdin` | Experimental in TS; `run` covers the harness. |
| Handoffs / supervisor, long-term memory store, evals, more providers | - | Out of scope for loop and harness parity. |

## 10. Open questions to raise early

1. Default `MAX_TURNS = 20`: acceptable as a breaking change? (PR 4)
2. Settings as class variables + `run()` keywords + overridable methods:
   is that the pattern maintainers want? (PR 4 sets it for all later PRs.)
3. Which parts of #341 should be lowered into `ai.agents`
   (`LimitReached`, `Steered`, `Compacted`, `compact`, `Budget`,
   partial-turn handling) and who does it?
4. Re-raise the last provider error after retries, or wrap in a
   `RetryError`? (PR 9)
5. Should vendor SDK retries be turned off (`max_retries=0`) so one policy
   applies? (PR 9)
6. `Runner` (#350) vs `Sandbox` (2f): confirm the split before PR 20.
7. Count Anthropic cache writes in `input_tokens` (0.5)?
