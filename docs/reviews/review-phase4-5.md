# Review: phase 4-5 (90396cd..ad8dfdd)

Reviewed the detached worktree `ai-python-review` at ad8dfdd. Nothing in it
was changed. Every repro was run as
`cd ai-python-review && uv run python <script>`. The new scripts are in:

```
/private/tmp/claude-501/s/013806500785/scratchpad/p45/
```

The old ones (`p34/`) were all still there and were run again.

## Verdict

Not ready to merge. One blocker: the new interrupted-turn code crashes in its
most common case (some tools done, some still running) and leaves a history
that does not validate. Its test does not test it: the test passes on the
commit before the feature. Six should-fix items.

What holds up:

- All ten B/S items of the last review are fixed, one of them only partly
  (S3). No regressions found in the old repros.
- Interrupted turn, the cases that work: cancel mid text, cancel with no tool
  finished, cancel with every tool finished, cancel after the turn is done
  (nothing added twice), cancel in turn 2 before output (nothing added),
  cancel during the retry backoff (nothing kept, right, the UI was told to
  drop it), cancel in the second attempt (that attempt is kept), consumer
  `break` (same results as cancel). These pass
  `history_utils.validate` and convert for Anthropic, OpenAI chat and
  Responses.
- MCP `connect_http` and `connect_sse` against a real `MCPServer` on
  uvicorn, and `connect_stdio` against a subprocess (mcp 2.1.1): the
  session is the real `ClientSession`, `headers=` and `auth=` arrive,
  prompts with several roles, images and embedded resources convert, text
  and binary resources convert, everything closes cleanly. Two pooled
  connections now close cleanly in every old `t6.py` mode.
- SQLite: 2 instances x 200 saves and one instance on two loops, 0 errors.
  Python 3.14.3 with SQLite 3.50.4 here.

CI:

| command | result |
| --- | --- |
| `uv run ruff format --check src tests examples` | pass, 294 files |
| `uv run ruff check src tests examples` | pass |
| `uv run mypy` | 35 errors, all in `examples/` (pre-existing) |
| `uv run ty check` | pass |
| `uv run pytest -q` | 1359 passed, 20 skipped |

## Previous review

| item | status | checked with |
| --- | --- | --- |
| B1 stream id reuse | fixed | `t3.py` A: both readers get run 2. C: second `detach` raises `ValueError`, first run unharmed |
| S1 sub-agent `emit_data` | fixed | `t1.py` A: both data chunks reach the UI |
| S2 `TurnEnd` on a resumed turn | fixed | `t1.py` D: save right after the tool result. Turn numbers repeat, see nits |
| S3 last save under anyio | partly | the save is no longer cancelled, but `saving()` does not wait for it. See S4 below. The `RunBlocked` row and the save-error masking are fixed |
| S4 SQLite `seq` race, lock | fixed | `t2.py` A and B: 0 errors |
| S5 cancel before start | fixed | `t3.py` B: reader gets `abort` and `[DONE]` |
| S6 204 on resume | fixed | `active()` is False for unknown, ended and expired ids |
| S7 MCP close order | fixed | `t6.py` two-headers (http, sse), two-urls, prepare-turn, run-two |
| S8 `start` without `messageId` | fixed | `t1.py` B. The fix has a cost, see S5 below |
| S9 discarded id after retry | fixed | `t4.py` A: `finish` lists only the real message |

Nits fixed: `Retry` before the backoff, `DurableAgent` sentence, private
mcp import, `sort_keys` in `_key`, `on_error` that raises, `?` parameter in
`load`. Still open: the two retry budgets multiply (still 9 calls, 24 s),
the loop uses private `api_._retry_or_raise`, `id(auth)` in the key, unknown
MCP content dropped silently, `emit_data("x", None)` sends no `data` key,
`saving()` compares ids only, a raw `chunks` error in `detach` ends the
stream with no `error` chunk and logs "Task exception was never retrieved".

## Blockers

### B1. Interrupted turn: one tool done, one running, and the handler crashes

`src/ai/agents/agent.py:2063-2065`.

`builders.tool_message` refuses a mix of a `Message` and
`ToolResultPart` values. The handler passes exactly that when at least one
tool has finished and at least one has not. The `TypeError` is raised
inside the `except`, after the assistant message was added and before the
tool message. The caller never sees the error (it gets its own
`CancelledError`, or nothing on `break`). The history keeps tool calls with
no results, the finished result is lost, and a resume runs the finished tool
a second time.

Repro (`q1.py e`, `q2.py`): model calls `fast` and `slow`, cancel
after `fast` returned. Same on consumer `break` (`q1.py g`, case g3).

```
tool_message RAISED: TypeError tool_message() cannot mix tool messages
  with ToolResultPart values | arg types: ['Message', 'ToolResultPart']
messages: [user, assistant[call(c1), call(c2)]]
validate: Message history has 2 issue(s): orphaned-tool-call, orphaned-tool-call
RESUME: tool[result(c1,'fast-ok'), result(c2,'ok')]     # both ran again
```

Fix: pass parts only.

```python
builders.tool_message(
    *(finished.tool_results if finished else []),
    *[... the "Interrupted" parts ...],
)
```

Checked on a patched copy (`p45/new/`): history is
`tool[result(c1,'fast-ok'), result(c2,'Interrupted...',err)]`, validates, and
the resume makes one model call and runs no tool.

The test did not catch it because it does not reach this code, see S1.

## Should fix

### S1. The test passes without the feature; a timeout mid-stream keeps nothing

`tests/agents/test_agent.py:421`, `src/ai/agents/agent.py:2032, 2079`,
`docs/ai-python/content/docs/basics/agents.mdx:172`.

In `test_run_keeps_the_interrupted_turn` the total timeout ends the slow
tool through the tool's own time limit. The turn then finishes the normal way
(`turn_end` is emitted) and the next `keep_running` raises. The new
`except` never runs. The same test body gives the same output on 8db1387,
the commit before the feature (`q3.py`, run with
`PYTHONPATH=p45/old/src`).

And a total timeout while the model is still writing does not reach the new
code either: it arrives as `ExceptionGroup(TotalTimeoutError)` in the second
handler (line 2079). The docs say a run that "times out or is cancelled
mid-turn" keeps what the turn produced.

Repro (`q1.py t`, case t2): model sends "par" and stalls, `timeout=0.3`.

```
t2: raised=TotalTimeoutError   messages: [user]          # "par" is gone
a : raised=CancelledError      messages: [user, assistant[text('par')]]
```

Fix: move the keep-the-turn code into a helper and call it from the second
handler too when the unwrapped error is `TotalTimeoutError` (adding the
class to the first `except` is not enough, I tried: it is in a group). Or
narrow the docs sentence to cancellation. Replace the test with one that
cancels the task while one tool is done and one is running, and asserts
`history_utils.validate(stream.messages)`. Add one for consumer `break`.

### S2. The interrupted turn can add an empty assistant message

`src/ai/agents/agent.py:2035-2057`.

`output` is true after any event, but an unfinished tool call is filtered
out and a text block can still be empty. Three cases (`q1.py b c d`):

```
c: cancel while tool args stream    -> [user, assistant[]]
d: cancel during repair_tool_call   -> [user, assistant[]]
b: cancel right after TextStart     -> [user, assistant[text('')]]
   wire anthropic: {"role": "assistant", "content": [{"type": "text", "text": ""}]}
```

`validate` accepts all three. Case b sends an empty text block, which the
Anthropic API rejects, so every later request of that chat fails. Cases c
and d count as a turn (`context.turns` is 1), and a resume from that
history does nothing: the last message is an assistant message, so
`keep_running` stops with `"model"`. Before this commit the history was
`[user]` and a resume asked the model again. Tool arguments take a large
part of the stream time, so case c is not rare.

Fix: drop text and reasoning parts with empty text, and add the message only
when parts remain.

### S3. Cancel in a resumed (replayed) turn leaves a tool call with no result

`src/ai/agents/agent.py:2035` (`not replay`).

On a resume after an approval the run start removes the deferred placeholder
result, then the approved tool really runs. A cancel at that moment is
skipped by `not replay`, so the history ends with the assistant message and
its unanswered call. `saving()` then stores this as the newest checkpoint,
after the one that had the deferred result.

Repro (`q3h.py`): approval tool that sleeps, resume, cancel after 0.4 s.

```
run1: [user, assistant[call], tool[Deferred on hook 'approve_tc-1']]
run2 raised CancelledError, tool: ['start']
run2 messages: [user, assistant[call]]   issues: ['orphaned-tool-call']
```

The next resume repairs it and asks for approval again, so nothing breaks
hard, but "stays valid to save and resume" is not true here and the model
never learns the tool had started. Fix: on a replayed turn skip only the
assistant message; still add the tool message (finished results plus
"Interrupted" for the rest of `ended`).

### S4. `saving()` still does not wait for the last save under anyio

`src/ai/checkpoint.py:186-191`.

Inside a cancelled anyio scope `await asyncio.shield(task)` raises at once.
The save task lives on, so the data lands if the process keeps running, but
`saving()` returns first. Code that reads the checkpoint right after, or a
process that exits, misses it. A second plain `task.cancel()` does the
same.

Repro (`q4.py` part 1, as old `t2b.py`): save takes 0.5 s,
`anyio.move_on_after(0.2)`.

```
returned after 0.21s; saved now: None   pending saves: 1
1 s later: ['user', 'assistant', 'tool', 'assistant']
```

Fix (checked on the patched copy: returns after 0.71 s with the save done):

```python
with anyio.CancelScope(shield=True):
    await asyncio.shield(task)
```

anyio comes with `httpx2` already. Without anyio: loop on
`await asyncio.shield(task)` until `task.done()`, then re-raise.

Related (`q4.py` part 3b): when the consumer closes `saving()` itself
(`contextlib.aclosing` and `break`), the last save runs before the run has
shut down, so it stores `['user']` while `stream.messages` ends up as
`['user', 'assistant', 'tool']`. Fix: `await stream.aclose()` before the
last save on `GeneratorExit`.

### S5. `to_stream` holds data back until the model's first chunk

`src/ai/ui/ai_sdk/outbound_stream.py:662, 690, 704-711`.

The S8 fix holds every data and metadata chunk until the message has
started. Data sent before the model answers, the usual "searching..." status,
now shows up together with the first token. If the model call fails it is
never sent.

Repro (`q5.py` parts 1 and 2): `prepare_turn` calls
`emit_data("status", "searching", transient=True)`, the model answers after
1 s.

```
t=1.0s {"type": "start", "messageId": "msg_9e8a..."}
t=1.0s {"data": "searching", "transient": true, "type": "data-status"}
# model call fails: only {"type": "error"} and [DONE], no data chunk
```

Fix: send transient data at once, with no `start` before it; hold only the
rest. I fed both orders to `readUIMessageStream` of `ai` 7.1.1: with a
transient chunk before `start` the message keeps the id from `start`; a
non-transient data chunk before `start` is dropped by the client, so holding
those is right. Also flush `held` when the event stream raises, before the
error chunk.

Ordering after the start is fine: tool data comes out in order, same-id data
replaces, nothing is lost at the end of the stream (`q5.py` parts 3, 4).

### S6. `get_*_tools` inside a `connect_*` block cancels the run

`src/ai/agents/mcp/client.py:385-396`, docs `tools.mdx:233-244`.

Same root as the old S7. Inside a run (or `ensure_connection_pool`) a pooled
connection opened while a session block is open outlives the block, so the
two task groups close in the wrong order.

Repro (`q8.py mix-run`, also `mix-pool`): in `prepare_turn`

```python
async with ai.mcp.connect_http(url) as session:
    tools = await ai.mcp.get_http_tools(url)
```

```
CancelledError: Cancelled via cancel scope ... by <Task ... decouple ...>
```

Outside a run the same code is fine (`mix-nopool`), and two nested
sessions are fine. Fix: at least say in the docs to list tools before or
after the session block. Better: let `get_prompt` and `read_resource` take
the same url/command arguments and use the pooled connection.

## Nits

- `agent.py:1976`: on a resumed run the turn numbers repeat:
  `start 1, end 1, start 1, end 1, start 2, end 2` (`q3h.py`). The
  docstring says so, but a consumer that keys on `turn` gets two turns 1.
- `agent.py:2037`: the partial message has no `usage`, so `ai.Budget`
  does not count the interrupted call (`q1.py u`). Say so in the docs.
- `resumable.py:125-129`: after cancel-before-start the abort runs in a
  later task, so a `detach` on the same id right away raises `ValueError`
  (`q6.py` part 2). In the docs example a second POST for a chat that is
  still streaming (two tabs) is a 500; catch the error and answer 409, or
  cancel and await the old task first.
- `resumable.py:26`: `active` is new in the `StreamStore` protocol; custom
  stores must add it. Note it in the changelog.
- `checkpoint.py:122`: `RETURNING` needs SQLite 3.35 (2021). Fine with
  uv and python.org builds; a distro Python on RHEL 8 or Ubuntu 20.04 links
  an older one. One line in the docstring is enough.
- `mcp/client.py:429`: an empty text resource becomes `TextPart(text="")`
  (`q7.py`); skip empty text. `get_prompt` can return a message with no
  parts when the content type is unknown.
- `mcp/client.py:385`: a dead server gives a bare
  `ExceptionGroup(ConnectError)` (`q8.py closed`), and `initialize` has
  no timeout, unlike `get_*_tools`.
- `ai-sdk-ui.mdx:81`: one line of 138 columns, not wrapped.
- Tests: only `_connect` with `InMemoryTransport` is covered, not the three
  public `connect_*`; nothing covers the held data in `to_stream`, the
  shielded last save, or two real MCP connections closing.
