# Review: ai-python Phase 0 and Phase 1a-1e (10 commits)

Worktree: `ai-python-review`, `origin/main..HEAD` (6e9ad52 .. 6d1348e).
Baseline: `pytest` 1320 passed, `ruff check`, `ruff format --check`,
`mypy src` and `ty check` are clean. Every "Repro" below was run against
the worktree with throwaway scripts (kept in the scratchpad, not in the repo).

## Verdict

**Phase 0 (5 commits): good to go**, with release-note items and two small
notes. **Phase 1 (5 commits): not ready.** The shape is right and the code is
lean, but three bugs defeat the features they add:

1. the total timeout is not enforced across retry backoff (0.2 s limit ran
   6 s and raised the wrong error);
2. setting the vendor SDKs to `max_retries=0` removes all retries from
   `embed`, images, audio, video, rerank, transcribe, `decide`, `probe`;
3. `MAX_TURNS` is silently disabled by the in-place history edit that the
   `prepare_turn` docstring recommends.

The deviations from the plan are mostly sound (table at the end). The
deadline-instead-of-cancel-scope choice is the right call for this codebase,
but it needs the gaps in S3 closed or documented.

---

## Blockers

### B1. Total timeout is not enforced across retries

`src/ai/models/core/api.py:68-87` (`_retry_or_raise`), `:91-154`
(`_resilient_stream`).

The backoff `asyncio.sleep` is not bounded by `deadline`, and the deadline
is only applied as an `asyncio.timeout` around `anext(gen)`. A provider
that fails without suspending (connection refused, immediate 429) raises
before the already-expired timeout can fire, so the loop keeps sleeping and
retrying.

Repro: provider whose stream raises
`ProviderAPIError("busy", is_retryable=True)` at once;
`models.stream(model, msgs, timeout=0.2)`.
Result: `elapsed=6.00s`, 3 calls, raises `ProviderAPIError`, never
`TotalTimeoutError`. With a `retry-after: 60` header the overshoot is up
to 120 s. The same path runs inside `Agent.run(timeout=...)`, because the
agent passes `time_left` as the stream total. `generate()` is fine (outer
`asyncio.timeout`).

Fix: in `_resilient_stream`, after a retryable failure compute the delay,
and if `deadline is not None and loop.time() + delay >= deadline` raise
`TotalTimeoutError` from the provider error instead of sleeping. That also
covers the "attempt starts after the deadline" case. Add one test (patch
nothing, use `timeout=0.05` and assert `TotalTimeoutError` and < 1 s).

### B2. `max_retries=0` on the SDK clients drops retries for everything but stream/generate

`src/ai/providers/openai/provider.py:86`,
`src/ai/providers/anthropic/provider.py:87`.

The same client serves `decide`, `generate_image`, `generate_video`,
`generate_audio`, `embed`, `transcribe`, `rerank`, `list_models` and
`probe` (`providers/base.py:480-660`). `_retry_or_raise` is only used
in `stream` and `generate` (`api.py:153`, `:743`). On `origin/main`
those calls got the SDK default of 2 retries; now a single 429 or connection
reset fails an `ai.embed` call. Nothing in the commit message or docs says
so.

Fix (leanest): keep the client default and disable SDK retries only where the
new loop wraps the call, e.g. `client.with_options(max_retries=0)` in the
two protocols' `stream`/`generate` entry points. Alternative: wrap the
other `api.py` entry points with the same retry loop, which is more code.

Related, same commit: a user-supplied SDK client keeps its own retries, so
those users now get up to 3 x 3 attempts. The `with_options` fix solves
that too.

### B3. `MAX_TURNS` / `turn_count_is` break when history is edited in place

`src/ai/agents/agent.py:1211-1216` (`Context.turns`), `:1904`
(`context._start = len(context.messages)`), `:1717-1725`
(`prepare_turn` docstring: "Edit `context.messages` in place to change
the history for good").

Turns are derived from a list index captured at the start of the run. Any
in-place trim (compaction, the main use case named in the plan for
`prepare_turn`) shifts messages below `_start`, so `turns` shrinks or
becomes empty and the `if self.turns:` guard at `:1258` skips both the cap
and `stop_when`.

Repro: `MAX_TURNS = 3`, `prepare_turn` does
`del context.messages[:-2]`, model always calls a tool, 5 messages of
prior history. Result: 12 model calls (the whole script), no stop.

Fix: record turns instead of deriving them. A private
`_turns: list[Message]` appended in `Context.add` for each non-replay
assistant message (`:1285-1309`) is about four lines, removes `_start`,
and makes `turns` O(1) (it is rebuilt up to three times per
`keep_running` call today).

---

## Should fix

### S1. `keep_running()` raises `TotalTimeoutError` for a run that is already done

`agent.py:1237-1243`. The deadline check runs before the "model finished" and
"blocked" checks. A final answer that lands just before the deadline is
followed by a `keep_running()` call just after it, and the completed run
raises. It also makes a predicate that callers poll throw after the fact.

Repro: `Context` whose last message is a final assistant message and
`_deadline` in the past: `keep_running()` raises instead of returning
`False` with `stopped_by == "model"`.

Fix: move the deadline check to just before `return True` (only raise when
another turn would start).

### S2. `stop_when` and `MAX_TURNS` are skipped after a replayed turn

`agent.py:1258` (`if self.turns:`), `:1168-1172` (`has_tool_call`).
On resume after approval the replayed assistant message sits before
`_start` and `Context.add` drops it, so `turns` is empty when the tool
results arrive and no condition is evaluated.

Repro: history `[user, assistant(tool_call finish)]`,
`stop_when=[ai.has_tool_call("finish")]`. The tool runs, then the model is
called again (`call_count == 1`, `stopped_by == "model"`). So
`has_tool_call` on an approval-gated tool never fires across requests,
which is the common "ask the user, then finish" shape.

Fix: drop the `if self.turns` guard and make `has_tool_call` look at the
last assistant message in `context.messages` (a replayed turn is still the
turn that just ran). Not counting the replay toward `MAX_TURNS` is right.
Add the test; the plan listed it ("resume after approval counts turns once").

### S3. The total timeout has holes; the docs say it does not

`agent.py:1240`, `:846-851`; docs `basics/agents.mdx` ("Past `total`
the run raises `ai.TotalTimeoutError`").

The deadline is enforced in three places: the model stream, each tool call,
and `keep_running`. It is not enforced while the run waits on an in-process
approval hook, inside `prepare_turn` / `repair_tool_call`, or in retry
backoff (B1).

Repro: `@ai.tool(require_approval=True)`, `run(..., timeout=0.1)`, nobody
resolves the hook: the run is still waiting after 1 s.

This is a fair trade for not holding a cancel scope across yields (a scope in
`_events` would fight `util.decouple`'s re-cancel logic and the
`LOOP_BUFFER = 0` lockstep). Keep the design; fix B1 and state in the
docstring and docs that approval waits are not covered. Also note that with
`LOOP_BUFFER = 0` a slow consumer eats the budget.

### S4. A stream cut before any output is not retried

`api.py:322-333` (`Stream.__anext__`) raises
`ProviderIncompleteResponseError(is_retryable=True)` when the generator
ends without `StreamEnd`. That check sits outside `_resilient_stream`, so
the one error the codebase already marks "worth retrying" never is.

Repro: provider yields `StreamStart` then returns on the first call:
`calls == 1`, error raised.

Fix: in `_resilient_stream`, when the inner generator ends and `started`
is false and no `StreamEnd` was seen, raise that error inside the `try`
so the normal retry path handles it.

### S5. `repair_tool_call`: four gaps

`agent.py:1692-1715` (`_repair`), `:1746-1769` (loop),
`durable.py:37-66`.

- **Events show the unrepaired call.** `yield event` (`:1748`) runs
  before `_repair`, and `StreamEnd.message` is the provider's message.
  Repro: consumer sees `ToolEnd` and `StreamEnd` with `{"a": "one"}`
  while history and the tool run use `{"a": 1, "b": 2}`. The UI stream
  therefore renders arguments that never ran, and a client that persists UI
  messages stores the bad call. TS repairs before emitting the call. Fix:
  repair first and yield
  `event.model_copy(update={"tool_call": part})`.
- **`provider_metadata` is lost** when the override builds a fresh
  `ToolCallPart` (repro: metadata `None` in history). The plan flagged
  this as the main risk (signed tool-call blocks). Fix: copy
  `provider_metadata` along with `tool_call_id` at `:1712` when the
  fixed part has none, or say in the docstring "return
  `tool_call.model_copy(update=...)`".
- **A raising repair kills the run.** Repro: `repair_tool_call` raises
  `RuntimeError`; the run raises it. A repair is usually a model call, so
  it fails for the same reasons the turn does. Fall back to the original
  error result.
- **`DurableAgent` ignores the override.** `durable.py` got
  `prepare_turn` but not `_repair`. Either call it there or say so.

Smaller: `type(self).repair_tool_call is Agent.repair_tool_call` is a
brittle way to skip work (an instance attribute or a mixin wrapper defeats
it), and args are validated twice. Validating in `_repair` only when
`BoundToolCall.kwargs` raises would remove both.

### S6. `Timeouts.chunk` also bounds time to first token

`api.py:55-56`, `:113-136`. The plan had a separate `first_chunk`. With
one knob, `chunk=30` (the value in the docs example) aborts any reasoning
model that thinks for more than 30 s before its first event, and because
that happens before output it is retried: three billed attempts, then a
`ProviderTimeoutError`. Either apply `chunk` only after the first event,
or add `first_chunk` (TS has `firstChunkMs`). At minimum say it in the
field docstring.

### S7. `MAX_TURNS = 20`: breaking, silent, and `stream.output` raises

`agent.py:1623`, `:1891`. Matching TS is defensible, but:

- an existing long-running agent now stops at 20 with no event and no error;
- `stream.output` then raises `ValueError: get_output() requires a final
  assistant message` (repro with `MAX_TURNS = 1`). The docs section "Limit
  turns" does not mention it;
- there is no per-run override (`max_retries` has both a class var and a
  keyword; turns only has the class var, and `stop_when` can only lower
  it). In TS `stopWhen` replaces the default.

Fix: document the `output` behaviour next to `stopped_by`, flag the
default as breaking in the commit/PR, and consider a `max_turns=` keyword
on `run()` for symmetry.

### S8. `generate(context=...)` ignores the context's timeouts

`api.py:668-707`. `stream()` reads `time_left` and `timeouts.chunk`
from the context (`:536-541`); `generate()` reads only `max_retries`,
while its docstring says "Retries and timeouts work as in `stream`". A
custom loop using `ai.generate(context=context)` gets no total or chunk
limit. Mirror the four lines.

### S9. Breaking changes that need calling out (or their own commit)

None is wrong, but each can bite an existing user and several are buried:

- fa2400f also unwraps singleton `ExceptionGroup`s from `Agent.run`
  (`agent.py:1968-1974`). Good change, unrelated to timeouts; users with
  `except ExceptionGroup` or `pytest.RaisesGroup` break (`except*`
  keeps working). Give it its own commit.
- `Agent.resolve` / `Context.resolve` no longer raise `KeyError`.
- MCP timeout raises `TimeoutError`, not `RuntimeError`.
- Anthropic and claude_code `input_tokens` now include cache writes
  (correct per `types/usage.py:18`, matches `external/pi`); cost code
  doing `input - cache_read` must also subtract `cache_write`.
- `StreamStart` is now delayed until the first output event.
- Stored `Message` JSON from the old inbound path keeps `{"value": x}`.
- `provider.sdk_client` users lose SDK retries (see B2).

### S10. Tests worth adding (risky paths only)

- B1, B3, S1, S2, S4 as regression tests (each is 10-15 lines).
- `DurableAgent`: unknown tool name, `MAX_TURNS`, tool timeout under
  `LOOP_BUFFER = 0`. Nothing exercises the new code through `durable.py`.
- Tool timeout on a streaming tool (the `_aggregate_from` branch,
  `agent.py:873-880`) and that the tool's `finally` runs.
- `retry-after` / `retry-after-ms` parsing and a non-retryable error.
- Inbound: an unfinished part in the **last** message is kept (client-side
  tool, pending approval); today only the "dropped" side is tested.

---

## Nits

- `api.py:74-87`: the comment says "when it is short enough, else back off
  exponentially", but the code clamps to 60 s (`retry-after: 600` sleeps
  60 s). TS ignores a long header and uses the exponential delay. An
  HTTP-date value is ignored silently; `retry-after: nan` raises
  `ValueError: Invalid delay` from `asyncio.sleep` and masks the provider
  error.
- `api.py:58`: `Timeouts.tool` lives in `models.core` but only the
  agent reads it; `ai.stream(timeout=Timeouts(tool=5))` is accepted and
  does nothing.
- `api.py:535-540`: `getattr(context, "max_retries", None)` etc. Add the
  three optional members to `StreamContext` or pass them explicitly from
  the loop; attribute sniffing hides the contract.
- `agent.py:1862-1864` duplicates `api._timeouts`.
- `api.py:710`: `_generate` exists only so the body can sit inside
  `asyncio.timeout`; AGENTS.md asks for fewer helpers. An inline
  `async with` plus the `except TimeoutError` reads the same.
- `agent.py:1181-1199`: `Context` ("Everything that goes into the LLM")
  now carries five run-control fields, all `exclude=True`. A context that
  is dumped and re-validated silently loses its turn cap and timeouts. Worth
  a sentence in the docstring; update the docstring either way.
- `agent.py:1240-1243` and `api.py:130`: inside an agent the stream
  raises "model call timed out after 0.0312s" (the remaining time, not the
  configured total).
- `agent.py:895`: "tool 'x' timed out" does not say after how long, or
  that the run deadline (not the tool limit) caused it. A tool that awaits
  `ai.hook` in its body now counts the human wait against
  `Timeouts.tool`.
- `agent.py:1741`: `prepare_turn` also runs for replayed turns, where no
  model call is made.
- `agent.py:557`: `NoSuchToolError.available` lists every registered
  tool, including ones a `prepare_turn` copy hid for the turn.
- `current_context().state` is per run: a sub-agent's tools see `None`
  unless the parent tool passes `state=` on. Matches the plan; one line in
  the docs would save a bug report.
- `ai/__init__.py`: `has_tool_call` and `turn_count_is` are exported
  at the top level but the `StopCondition` / `StoppedBy` types are not.
- `inbound_messages.py:153`: an earlier-message part in
  `approval-responded` with no output is still kept (dangling
  `ToolCallPart`, and `extract_approvals` still returns its approval). A
  dropped tool part can leave an assistant message holding only a
  `ReasoningPart`. Both are edge cases of "the user moved on".
- `agents/mcp/client.py:143-149`: MCP calls now sit under two timeouts
  (`wait_for` and `AgentTool.timeout` / `Timeouts.tool`). The plan's
  `AgentTool(timeout=timeout)` and no `wait_for` is one mechanism less.
- `tests/models/core/test_api.py` (`sleeps` fixture): the patch target
  `ai.models.core.api.asyncio.sleep` is the global `asyncio.sleep`.
- `tests/agents/test_agent.py`: module docstring says "Telemetry spans
  emitted by `Agent.run`"; eight non-telemetry tests now live there.
- Retries are invisible: no span attribute and no note unless they run out.
  A `retries` count on `AiStreamSpanData` would be cheap.

---

## Deviations from the plan

| Deviation | Verdict |
|---|---|
| Stop conditions take `Context`, not `Sequence[Turn]` | Sound. No new type; conditions can read usage and messages. Needs B3/S2 so `turns` is reliable. |
| `stop_when` is Sequence-only, sync-only | Sound. `keep_running` is sync; one shape is simpler. |
| No `TurnStart`/`TurnEnd`, no `LimitReached` event | Sound for now; `stopped_by` covers it. A UI cannot tell a capped run from a finished one mid-stream, so revisit with Phase 3d. |
| Deadline instead of a cancel scope | Sound and safer with `decouple` and lockstep. Costs: B1, S1, S3. |
| Unfinished tool parts dropped by default, last message kept | Sound. Keeping the last message preserves client-side tools and the approval round trip; earlier messages cannot be resumed anyway. Changes behaviour without an opt-out, so call it out. |
| No mid-stream retry | Sound. Tools may already have run; the `Retry` event stays unused. |
| `Timeouts` without `turn` / `first_chunk` / per-tool map | Mostly sound; `first_chunk` is missed (S6). |
| No `RetryPolicy`, no jitter | Sound; matches TS defaults (2 s, x2). |
| No `run(prepare_turn=...)` / `repair_with_model` | Sound; subclassing is enough and both are user-writable. |

## Phase 0 commit notes

- 6e9ad52 (non-dict results): correct; live and replay paths now agree.
- e8fec68 (unknown tool): correct, also covers `DurableAgent` via
  `resolve`. No span is emitted for the missing call.
- a0f8ac8 (drop unfinished): correct for the three states; see the
  `approval-responded` nit.
- dc88bec (MCP timeout): fine; see the double-timeout nit.
- c1664a5 (Anthropic usage): correct and consistent with the `Usage`
  comment; label it breaking.
