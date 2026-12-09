# Review: ai-python Phase 1 fixes and Phase 2 (8 commits)

Worktree: `ai-python-review`, `6d1348e..HEAD` (f075b59 .. 683d0ca).
Baseline: `pytest` 1334 passed / 20 skipped; `ruff format --check`,
`ruff check` and `ty check` clean. `mypy` reports 35 errors, all in
`examples/apps/durable_agent_temporal` (untyped decorators), a directory
these commits do not touch. Every "Repro" below was run against the worktree
with throwaway scripts (`r1.py` to `r6.py` in the scratchpad, not in the
repo). Nothing was run against a live provider; items that depend on provider
behaviour say so.

## Verdict

**Review fixes (70d94a7, 683d0ca): B1, B2, B3, S1, S4, S5, S6 and S8 are
fixed** and I found no new bug in those. **The S2 fix introduced a
regression** (B2 below): stop conditions now also run before the first model
call.

**New features: not ready.** The code is lean and the shapes fit the repo
(plain classes, one override per policy, no new DSL). Three bugs defeat what
the features promise:

1. `ai.Budget` never counts the turn a run ends on, so a shared budget
   misses every sub-agent's final turn (a one-turn sub-agent counts as zero);
2. stop conditions run before the first turn, so a run stopped by
   `has_tool_call` can never be continued with the same arguments, and a
   condition reading `context.turns[-1]` raises `IndexError`;
3. `strict=True` breaks tools with nested models (the forced `null` fails
   validation) and corrupts the schema of a parameter named `default` or
   `properties`.

`wrap_model`, `Steering`, `tool_approval`, `prune` and `cost` work as
documented on the main path; their findings are under "Should fix".

### Status of the previous review's findings

| Item | Status | Checked by |
|---|---|---|
| B1 timeout across retries | Fixed | `timeout=0.2`, failing provider: `TotalTimeoutError` in 0.00 s, 1 call; same through `Agent.run`; a non-retryable error keeps its own type |
| B2 SDK retries | Fixed | `with_options(max_retries=0)` only on the three stream calls; client default restored, so embed, images etc. retry again |
| B3 `MAX_TURNS` with in-place edits | Fixed | `del context.messages[:-2]` in `prepare_turn`: stops after 3 calls; `model_copy(update=...)` shares `_turns` |
| S1 deadline on a finished run | Fixed | finished context past its deadline: `keep_running()` is `False`, `"model"` |
| S2 conditions after a replayed turn | Fixed, **with a regression** | see B2 |
| S4 empty stream retried | Fixed | cut stream: 2 calls, text arrives; a stream of only `StreamStart` + `StreamEnd` is not retried |
| S5 repair gaps | 3 fixed, 1 documented | `ToolEnd` carries the repaired args, metadata is kept, a raising repair falls back; `DurableAgent` is documented as not calling it. `StreamEnd.message` still has the unrepaired call (nit) |
| S6 `chunk` vs first token | Fixed | 0.3 s to first token with `chunk=0.1` passes; a later gap raises `ProviderTimeoutError` |
| S8 `generate(context=)` timeouts | Fixed | context with 0.2 s left: `TotalTimeoutError` after 0.20 s |

---

## Blockers

### B1. `ai.Budget` does not count the turn a run ends on

`src/ai/agents/budget.py:43-56`, `src/ai/agents/agent.py:1385-1396`.

A budget only counts usage when `keep_running` calls it as a stop
condition. `keep_running` returns earlier when the model finished
(`:1385-1390`) or `max_turns` is hit (`:1391`), and `any()` skips it when
an earlier condition is true. So the last turn of every run is never
counted.

Repro (each mock turn uses 100 tokens):

- tool turn + final answer, `stop_when=[budget]`:
  `budget.usage.total_tokens == 100` (real: 200);
- one-turn run with `Budget(max_tokens=50)`: usage 0, `exceeded` is False
  (real: 100). This is the sub-agent case the docstring and docs advertise
  ("give sub-agents the same budget to share it"): a sub-agent that answers
  in one call is free, and every sub-agent's last turn is free;
- `stop_when=[ai.turn_count_is(2), budget]`: 2 calls, budget shows 100;
- `MAX_TURNS = 1`: 1 call, budget shows 0.

The docs print `budget.usage.total_tokens, budget.usd` after the run
(`agents.mdx:112-116`); both are low by one turn per run.

Fix: let every condition see every turn, before the early returns. In
`keep_running`, after the "blocked" check:

```python
hit = after_turn and any([c(self) for c in self.stop_when])  # list, not gen
```

then keep the order "model", "max_turns", `if hit`. (`after_turn` is from
B2.) `has_tool_call` and `turn_count_is` are unaffected: "model" still
wins. Add a test that asserts usage after a run that ends normally.

### B2. Stop conditions run before the first model call

`src/ai/agents/agent.py:1391-1396` (the `if self.turns:` guard removed in
683d0ca), `:1284-1299` (`has_tool_call`).

The guard was dropped so a replayed turn can trigger a condition (S2). The
conditions now also run at the top of the run, before any turn.

Repro 1: history `[user, assistant(tool_call work), tool(result)]`,
`stop_when=[ai.has_tool_call("work")]`. Result: 0 model calls,
`stopped_by == "stop_condition"`. That history is exactly what a run
stopped by `has_tool_call` leaves behind, and the docs say "A run that
stops early ends on its last tool results, so the next run picks up from
there" (`agents.mdx:102-104`). With the same `stop_when` it never does. The
same happens when a client-side tool result arrives as the last message.

Repro 2: `stop_when=[lambda c: c.turns[-1].usage is not None]`: the run
raises `IndexError` before any call. `StopCondition` is documented as
"Decides, after a turn" (`:1274`), and the old `has_tool_call` itself
indexed `turns[-1]`.

Fix: evaluate `max_turns` and `stop_when` only after a turn of this run,
live or replayed:

```python
after_turn = bool(self.turns) or (
    last_message.role == "tool" and any(m.replay for m in self.messages)
)
```

`test_stop_condition_holds_after_resumed_turn` keeps passing (the replayed
assistant message stays flagged). Add repro 1 as a test.

### B3. `strict=True`: nested optionals fail, some parameter names corrupt the schema

`src/ai/types/tools.py:27-60` (`to_strict_schema`),
`src/ai/agents/agent.py:571-578` (`_validate_kwargs`).

**(a) Nulls are only stripped at the top level.** `to_strict_schema` makes
optional properties nullable at every depth (it rewrites `$defs` too), but
`_validate_kwargs` drops `None` only for top-level fields.

Repro:

```python
class Inner(pydantic.BaseModel):
    x: int
    y: int = 3

@ai.tool(strict=True)
async def t(inner: Inner, lim: int = 10) -> str: ...
```

Args `{"inner": {"x": 1, "y": null}, "lim": null}` give
`ValidationError: inner.y Input should be a valid integer`. Strict mode
forces the model to send that `null`, so the tool fails on every call where
the model would have left `y` out. The same holds for models inside lists
and unions.

**(b) `convert` treats the `properties` map as a schema.** Line 41 drops
every key named `default`, and line 42 treats any dict with a `properties`
key as an object schema. Both also hit the map of parameter names.

Repro: `async def t(default: str, properties: str, x: int = 1)`. The
emitted schema has no `default` parameter at all, has
`"required": ["properties", "x", "required", "additionalProperties"]`, and
lists `{"anyOf": [false, {"type": "null"}]}` as a "property". The provider
rejects it, or accepts it and no call can validate.

Fix: (b) recurse by keyword: for `properties` and `$defs` convert the
values only; drop `default` only on a schema node. (a) strip nulls with the
same walk that made them nullable: before validating, drop a `None` value at
any depth whose key is not in the `required` list of its object in the
original schema, `validator.model_json_schema()` (follow `$ref`, `items`,
`anyOf`). Add both repros as tests; the current tests cover only a flat
tool.

---

## Should fix

### S1. Strict schemas use keywords the providers reject (not verified live)

`src/ai/types/tools.py:27-60`, `docs/.../basics/tools.mdx:87-89`.

`to_strict_schema` handles `required` and `additionalProperties` only.
These go out unchanged with `strict=True`:

- `{"$ref": "#/$defs/Inner", "description": "..."}` for a nested model
  field with a description. OpenAI's own helper
  (`openai.lib._pydantic.to_strict_json_schema`, already used for
  `output_type` at `openai/protocol.py:609`) inlines such refs because the
  API refuses `$ref` with siblings; on the same input it emits the inlined
  object.
- `prefixItems` (tuples) and `uniqueItems` (sets): not in OpenAI's strict
  subset.
- `minimum`, `maximum`, `minLength` and similar: Anthropic's strict tool use
  rejects numeric and string constraints (its SDK strips them and moves them
  into the description).

So `strict=True` on a tool with a constrained field or a described nested
model is likely a 400 on one provider or the other, and the docs promise all
three. Also `a: str | None = "foo"`: an explicit `null` from the model
becomes `"foo"` (repro: result `'foo'`), since null now means "omitted".

Fix: inline `$ref` nodes that have siblings (5 lines in `convert`); raise
`ValueError` at decoration time for `prefixItems` and `uniqueItems`, like
free-form objects; say in the docs that constraints may be refused. Please
run one live call per provider with a nested, constrained tool before
merging. There is also no wire-format test for `strict`: the four protocol
lines are untested (the shapes are right for a flat tool, checked by hand).

### S2. An async-generator middleware leaves the provider stream open

`src/ai/models/core/middleware.py:75-106`.

The natural override, and the one in
`tests/models/core/test_middleware.py`, is
`async for event in call_next(request): yield event`. When the consumer
stops early, the middleware generator is closed but the inner generator is
not; it is left to the garbage collector. `api.py:204-206` says why that
matters: "Closed with the outer generator, not left to the garbage
collector: a provider with state cleans up in it".

Repro: provider with a `finally`, pass-through async-gen middleware, break
out of `ai.stream` after the first delta: the `finally` has not run when the
`async with` block exits; it runs after a later `gc.collect()`. Without
middleware it runs at once.

Fix: make `_WrappedProvider.stream` an async generator that records every
generator `call` creates and closes them in a `finally`
(`contextlib.AsyncExitStack` with `aclosing`, about 6 lines). Users then
need no `aclosing` of their own.

### S3. `Middleware.generate` does nothing useful for the built-in providers

`src/ai/models/core/middleware.py:43-48`, `:109-141`; `api.py:759-763`;
`providers.mdx:185` ("Override `stream`, `generate` or both").

No built-in protocol has a native `generate`, so `call_next` raises
`NotImplementedError` and `ai.generate` falls back to the stream path.

Repro: a generate-only and a stream-only middleware on `ai.generate`: both
are entered once, but the generate one never gets a result back. So a
`generate` override that logs, caches or checks the response is silently
skipped, and one with `except Exception:` around `call_next` (a fallback or
guardrail) swallows the `NotImplementedError` and breaks the fallback.

Fix (leanest): drop `Middleware.generate` and have
`_WrappedProvider.generate` raise `NotImplementedError`, so every call goes
through `stream`. One method, one place to change a request, about 35 lines
less. If native generate must stay reachable, document that `generate` only
runs for providers that implement it and that `NotImplementedError` must
pass through.

### S4. `prune` removes tool results from the messages it says it keeps

`src/ai/providers/history_utils.py:325-348`;
`messages-and-events.mdx:197-199` ("`n` to keep the last `n` messages as
they are").

`dropped` is built from the old messages and then applied to all messages.
An agent history ends `[..., assistant(call), tool(result)]`, so with
`tool_calls=1` the call is "old", its id is dropped, and the kept last
message loses its result and disappears.

Repro: `[user, asst(t1), tool(t1), asst(t2, t3), tool(t2, t3)]` with
`prune(msgs, tool_calls=1)` returns
`[user, asst(reasoning), asst(reasoning)]`: the last message is gone. In
`prepare_turn` that hides from the model the result it just asked for, so it
calls the tool again. The TypeScript `pruneMessages` keeps calls whose ids
appear in the kept messages.

Fix: subtract the ids the kept window refers to:

```python
dropped -= {
    getattr(p, "tool_call_id", None)
    for m in messages[tools_end:]
    for p in m.parts
}
```

Smaller: `tool_calls=0` means "all", `True` is accepted as 1, and a negative
number prunes everything. Validate or document.

### S5. Steering messages are invisible to the stream consumer

`src/ai/agents/agent.py:1378-1384`.

`keep_running` appends the taken messages straight to `context.messages`.
No event is emitted.

Repro: `steering.queue("more")`, run to the end: the events are only
`StreamStart`, text events and `StreamEnd`; none carries the user message. A
UI fed from the stream cannot show when the message was taken, and a client
that persists what it streamed (the AI SDK UI path) loses the message, so
the next request sends a history where the model answers a question nobody
asked.

Two smaller effects of doing this inside a predicate:

- with `MAX_TURNS` reached, a queued message is still moved into history
  and then the run stops. History ends on an unanswered user message,
  `steering.pending` is empty (the docs say waiting messages are there),
  and `stopped_by` is `"max_turns"` although the model had finished. Repro:
  `MAX_TURNS = 1` plus `queue`;
- `keep_running()` is no longer a pure check: a custom loop that calls it
  to peek consumes messages.

Fix: take messages only when the run will go on (after the `max_turns` and
stop checks), and yield a message event for each from `loop`, or at least
document that steering messages show up in `stream.messages` only. Also say
in the docs that one `Steering` shared by two runs feeds whichever checks
first (repro: run A got it, run B did not), and that a `DurableAgent` replay
will not see the same messages again.

### S6. `tool_approval`: three sharp edges

`src/ai/agents/agent.py:1806-1845`.

- **A value other than the three literals crashes the run.** The `match`
  has no default, so `resolve` returns `None`. Repro: the policy returns
  `"nope"` (or forgets a `return`):
  `TypeError: 'NoneType' object is not callable` from
  `ToolRunner.schedule`. A forgotten branch in a security policy should
  fail closed: add `case _: return _DeniedToolCall(tc)` or raise a clear
  `TypeError`.
- **The policy runs again on resume and can override the user.** Repro:
  history ending in an `rm` call,
  `resolve_hook("approve_tc-1", {"granted": False})`, and a policy that
  returns `"allow"` this time (a per-session flag, a changed config): the
  tool runs, result `deleted`, the denial is never read. Say in the
  docstring that the policy must give the same answer on resume, or have
  `resolve` gate the call whenever a resolution for its approval hook is
  pending.
- **`DurableAgent` calls it twice per tool call** (`durable.py:56`,
  `:59`; repro: a counter reads 2). Harmless for a pure policy, wrong for
  one that counts or logs.

Also: `Context.resolve` (`:1410-1419`, deprecated) skips the policy. Repro:
a custom loop using `context.resolve` under a deny-all policy runs the
tool. The docs use `self.resolve`, so one line in the `tool_approval`
docstring is enough. There is no test for a policy across an approval
resume (the `"ask"` path); the one test covers allow and deny.

### S7. `estimate_tokens` is off by 5x to 50x

`src/ai/providers/history_utils.py:352-354`.

It counts the whole JSON dump: ids, `provider_metadata` (signatures,
encrypted reasoning), usage, and base64 file data.

Repro: `ai.user_message("hello")` estimates 45 tokens (183 characters of
JSON for 5 of text); one 400 kB image estimates 100 054 tokens. A
compaction trigger built on it fires far too early in any chat with an
image.

Fix: sum the text the model sees (`part.text`, `tool_args`, the JSON of tool
results) and a flat number per file part. Still one expression.

### S8. `Budget(max_usd=...)` reports missing prices only after spending

`src/ai/agents/budget.py:49-55`.

Repro: unknown model, `stop_when=[ai.Budget(max_usd=1)]`:
`ConfigurationError` is raised after the first model call and its tools ran.
Fail on the first check instead: when `max_usd` is set and
`models.cost(context.model, Usage())` is `None`, raise before counting.
With B2 fixed the first check comes after turn one, so do this lookup in
`keep_running`'s first pass or accept one paid turn and say so.

---

## Nits

- `agent.py:1935-1948`: after a repair, `StreamEnd.message` still holds the
  unrepaired call (repro: `{"a": "one"}` there, `{"a": 1, "b": 2}` in
  `ToolEnd` and history). The UI stream reads `ToolEnd`, so only consumers
  that collect `StreamEnd.message` see it.
- `api.py:728`: with `generate(context=)` the error says "timed out after
  0.19998920790385455s", the time left, not the configured total.
- `middleware.py:52-65`: `ai.probe(wrapped)` raises
  `AttributeError: '_WrappedProvider' object has no attribute 'probe'`, and
  `Context.model_dump_json()` with a wrapped model raises
  `PydanticSerializationError` (pickle works). Middleware also runs once per
  retry attempt; worth a sentence.
- `providers.mdx` example: `if request.params is None` only sets the
  temperature when the caller passed no params at all.
- `cost.py:23-24`: the price tier is picked from `usage.input_tokens`, which
  is right for one call. `ai.cost(model, summed_usage)` over a run picks the
  over-200k tier for models that have one (Gemini 2.5 Pro: 2x). The docs say
  "the price of any usage"; say "one call's usage". The math itself checks
  out: fresh / cache read / cache write split, per-million prices, tiers
  (Sonnet 4.5, GPT-5, Gemini 2.5 Pro checked by hand).
- `budget.py`: `usd` stays `0.0` when prices are unknown and only
  `max_tokens` is set; `None` would be more honest. A `Budget` cannot be
  saved, so a run resumed after approval in a new request starts from zero.
- `openai/protocol.py:1143`: the Responses API treats a missing `strict` as
  true where it can. Sending `"strict": spec.strict` there makes the default
  explicit (verify against the API).
- `history_utils.prune`: pruning reasoning can be refused by providers that
  tie tool calls to their reasoning (OpenAI Responses item references,
  `openai/protocol.py:1046-1052`; Anthropic thinking blocks on the last
  tool-use turn). One line in the docstring.
- `agent.py:1264-1270`: `_as_user_message` is a two-line helper used twice;
  AGENTS.md prefers it inline. `tool()` now has eight overloads; the new
  `strict`-only one exists for the type checker.
- `agent.py:1822-1826`: arguments are validated in `_repair`, `resolve` and
  the call (the last two share a cache). Fine, but the bare `tc.kwargs`
  statement with its `noqa` is easy to delete by mistake.
- `tool_approval` is sync; a check that needs I/O (a classifier, a database)
  has to move into a `loop` override. Fine for now.
- Exports: `Budget`, `Steering`, `Middleware`, `ModelRequest`,
  `WrappedModel`, `cost` and `wrap_model` are in `ai`; `prune` and
  `estimate_tokens` only in `ai.providers.history_utils`, which matches
  `repair` and `validate`.
- Tests worth adding (risky paths only): the B1-B3 repros, the S4 repro, the
  strict wire format per protocol, a policy `"ask"` across a resume, and
  steering through `DurableAgent` (works by hand:
  `[user, one, user, two]`).
