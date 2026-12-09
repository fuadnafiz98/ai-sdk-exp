# Review: phase 3-4 (2410c73..90396cd)

Reviewed the detached worktree `ai-python-review` at 90396cd. Nothing in it
was changed. Every repro below was run as
`cd ai-python-review && uv run python <script>`. The scripts are throwaway;
the key lines are copied here. They live in:

```
/private/tmp/claude-501/s/013806500785/scratchpad/p34/
```

## Verdict

Not ready to merge as is. One blocker: the resumable stream store breaks with
the usage the docs show. Nine should-fix items, most of them small. The rest
holds up well:

- Mid-stream retry is safe. It does not run a tool twice, does not count usage
  twice (a failed attempt has no usage), stops after `max_retries`, respects
  `Timeouts.total`, and `max_retries=0` turns it off. `MessageAggregator`
  and a retry inside a sub-agent both give the right final messages.
- The UI chunks (`data-*`, `message-metadata`, `abort`, `error`,
  `reset-step`) match the chunk schema of `ai` 7.1.1. I fed the real SSE
  output through `readUIMessageStream` from that package: one copy of the
  parts after a retry, data parts with the same id replace each other,
  transient ones are not kept. Inbound `to_messages` accepts a message that
  has data parts.
- MCP streamable HTTP and SSE both work against a real in-process
  `MCPServer` on uvicorn (mcp 2.1.1): list, call, `headers=`, `auth=`,
  image results as `ContentOutput`.
- `saving()` saves completed turns only, also when the run raises or is
  cancelled by plain asyncio.

CI:

| command | result |
| --- | --- |
| `uv run ruff format --check src tests examples` | pass, 294 files |
| `uv run ruff check src tests examples` | pass |
| `uv run mypy` | 35 errors, all in `examples/` (pre-existing) |
| `uv run ty check` | pass |
| `uv run pytest -q` | 1354 passed, 20 skipped |

## Blockers

### B1. A reused stream id kills the next run (MemoryStreamStore)

`src/ai/ui/ai_sdk/resumable.py:42-56`, and the docs example at
`docs/ai-python/content/docs/basics/ai-sdk-ui.mdx:62` which uses the chat id
(`request.id`) as the stream id, so every message of a chat reuses it.

The store keys everything by id only:

- `close` schedules `self._streams.pop(stream_id)` after `ttl`. If the id
  was created again in the meantime, the timer of the old stream removes the
  new, live one. The next `append` raises `KeyError`, the run dies, and a
  reader that was attached waits forever. With the docs example this hits any
  chat whose reply is still streaming five minutes after the previous reply
  ended.
- `create` on an id whose run is still going replaces the stream, but the
  old drain task keeps appending by id, into the new stream, and its `close`
  ends the new stream early.

Repro (`t3.py`, parts A and C):

```python
store = ai_sdk.MemoryStreamStore(ttl=0.3)
await (await ai_sdk.detach(first(), store, "chat-1"))   # run 1 ends
await asyncio.sleep(0.1)
t2 = await ai_sdk.detach(second(), store, "chat-1")     # runs 0.5 s
```

```
run 2 task exception: KeyError('chat-1')
reader that was attached: ['run2-a', '<<HANG: reader timed out>>']
new reader: []
# overlap: second detach while the first still runs
reader of old: ['old0', 'old1', '<<HANG>>']
reader of new: ['old2', 'new0', 'old3']      # new1..new5 lost
```

Fix: make the timer drop only its own stream
(`if self._streams.get(stream_id) is stream: del ...`), and make `create`
raise when the id has a stream that is not closed. In the docs, either use a
fresh stream id per run and keep `chat id -> active stream id`, or cancel the
previous task before `detach`. Add a test for both cases.

## Should fix

### S1. `ai.emit_data` inside a sub-agent never reaches the UI

`src/ai/agents/runtime.py:58-72`, `src/ai/agents/agent.py:252-259`,
`src/ai/ui/ai_sdk/outbound_stream.py:659`.

A nested `agent.run` has its own runtime, so a `Data` event from a tool of
the sub-agent comes out of the `SubAgentTool` wrapped in a
`PartialToolCallResult`. `MessageAggregator` ignores it and `to_stream`
never looks inside, so it is dropped without a word. The docs introduce
`emit_data` right after the sub-agent paragraph.

Repro (`t1.py` part A): outer tool `research` (a `SubAgentTool`)
calls `emit_data` itself and runs a sub-agent whose tool also calls it.

```
top-level Data events: [{'from': 'outer-tool-body'}]
Data wrapped in PartialToolCallResult: [{'from': 'inner-tool'}]
UI data events: [('data-progress', {'from': 'outer-tool-body'})]
```

Fix: in `to_stream`, when a `PartialToolCallResult` carries a `Data`
value, emit the `UIDataEvent` (recursively, for deeper nesting). Add a test.

### S2. A resumed turn gets no `TurnEnd`, so its tool results are not saved

`src/ai/agents/agent.py:1975-1978, 2054`, `src/ai/durable.py:41-42, 71`.

`TurnStart`/`TurnEnd` copy `replay` from the last message, and
`Agent.run` drops replay events. On a resume after an approval the model
call is replayed, but the tool really runs and its result is new. The
consumer sees `tool_call_result` with no turn events around it, and
`saving()` writes nothing until the end of the *next* turn. A crash during
that next model call loses the tool result, and the next resume runs the
approved tool again.

Repro (`t1.py` part D): tool with `require_approval=True`, run 1
defers the hook, run 2 loads the checkpoint and resolves it.

```
run2 kinds: ['tool_call_result', 'turn_start', 'stream_end', 'turn_end']
run2 tool ran: ['a']
run2 save after [..., 'tool_call_result', 'turn_start']
  -> [user, assistant, tool, assistant]
```

Fix: emit `TurnEnd` (and `TurnStart`) with `replay=False` always; they
describe the loop, not the model stream. Same in `DurableAgent`.

### S3. `saving()`: the last save is lost when Starlette cancels the response

`src/ai/checkpoint.py:189-193`.

On a client disconnect Starlette cancels through an anyio cancel scope. Inside
one, every `await` raises again, so `await save()` in the `finally` is
cancelled at once for any checkpointer that does real async I/O. (The SQLite
one survives by luck: the thread it started still finishes.)

Repro (`t2b.py`): a checkpointer whose `save` awaits 0.5 s, run under
`anyio.move_on_after(0.2)`.

```
live messages: ['user', 'assistant', 'tool', 'assistant']
saved: None
```

Fix: run the final save in its own task and wait for it shielded
(`await asyncio.shield(asyncio.ensure_future(save()))`, keeping a reference).

Two smaller things in the same function:

- Line 189: the save on `RunBlocked` writes the history from *before* the
  blocked turn (repro `t2.py` part E: seq 1 is `['user']`, seq 2 after
  `TurnEnd` is `['user', 'assistant', 'tool']`). It is a wasted row. Drop
  it and fix the sentence in `agents.mdx:83-85`.
- Line 192: when the run raised and `save` raises too, the caller gets the
  save error (`OperationalError`, the provider error only as
  `__context__`). Catch and log the save error when another one is in flight.

### S4. SQLiteCheckpointer: `seq` race between instances, lock tied to a loop

`src/ai/checkpoint.py:99, 117-127, 136`.

`save` reads `MAX(seq)+1` and then inserts. The `asyncio.Lock` only
covers one instance in one event loop. Two instances on the same file (two
workers, or two objects) race:

Repro (`t2.py` part A): two instances, 200 saves each to one thread,
with `asyncio.gather`.

```
errors per instance: [(15, "IntegrityError('UNIQUE constraint failed:
  checkpoints.thread_id, checkpoints.seq')"), (28, ...)]
```

And one instance used from two event loops fails when the lock is contended
(part B, 50 saves per loop): `RuntimeError: <asyncio.locks.Lock ...> is bound
to a different event loop`, 50 times.

Fix: one atomic statement, no lock:

```sql
INSERT INTO checkpoints
SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ? FROM checkpoints
WHERE thread_id = ? RETURNING seq
```

Checked with 4 threads x 300 saves on separate connections: 0 errors, seq
1..1200 (`fix_sql.py`).

The f-string at line 150 is safe (`int(seq)`), but use a `?` parameter
like the rest; it costs nothing.

### S5. `detach`: cancelling the task before it starts hangs every reader

`src/ai/ui/ai_sdk/resumable.py:84-100`.

A task cancelled before its first step never enters `drain`, so neither the
abort chunk nor `store.close` happens.

Repro (`t3.py` part B):

```python
t = await ai_sdk.detach(chunks(), store, "s")
t.cancel()
[c async for c in store.read("s")]      # never ends
```

Fix: close from a done callback when the task was cancelled before it ran, or
do the abort-and-close in a wrapper that is sure to run (for example
`loop.create_task(..., eager_start=True)` on 3.14, or a started flag checked
in `add_done_callback`).

### S6. Resume endpoint: no way to answer 204

`src/ai/ui/ai_sdk/resumable.py:17-25`, docs `ai-sdk-ui.mdx:69-74`.

`useChat` treats `204` as "nothing to resume" (`ai` 7.1.1,
`reconnectToStream`: `if (response.status === 204) return null`). The docs
endpoint always answers 200: with an empty body for an unknown chat, and with
a full replay of the last reply for five minutes after it ended.
`StreamStore` has no call to ask whether a stream is active, so the user
cannot write the right endpoint. I read the client code; I did not run a
browser.

Repro (`t3.py` part E): `unknown: []`,
`finished (within ttl) replays: ['x']`.

Fix: add `async def active(stream_id) -> bool` to the protocol (or let
`read` return `None`), and return `Response(status_code=204)` in the docs
when there is no active stream.

### S7. Two MCP connections opened in one task break the run on close

`src/ai/agents/mcp/client.py:449` (old code), reached more easily now through
`_key` at `:325, :358`.

Connections are closed in the order they were opened. Each holds an anyio task
group, and those must be closed last-in-first-out in the task that opened
them. Closing the first one cancels the host task. The cause is older than
this range (two different URLs fail at 2410c73 too), but keying by headers now
opens a second connection for the same URL, so "same server, two tokens"
moved from "silently used the first token" to "run fails".

Repro (`t6.py prepare-turn`, real `MCPServer` on uvicorn): an agent
whose `prepare_turn` calls `get_http_tools(url, headers=A)` and
`get_http_tools(url, headers=B)`.

```
FAILED: CancelledError Cancelled via cancel scope ... by <Task ... decouple ...>
```

Same with `ensure_connection_pool()` around two `get_http_tools` or
`get_sse_tools` calls; there the caller's task stays cancelled afterwards.

Fix: `for conn in reversed(list(pool.values()))`. With that change the
two-connection case closes cleanly (`t6.py fix-reversed`). Add a test
with two real connections.

### S8. `start` chunk loses its `messageId` when metadata or data comes first

`src/ai/ui/ai_sdk/outbound_stream.py:672, 690`.

Both call `_ensure_started()` with no id. If `message_metadata` returns
something for the first event (`TurnStart` is now always first), or a custom
loop emits data before the model call, `start` goes out without
`messageId` and the client makes up its own id.

Repro (`t1.py` part B):
`message_metadata=lambda e: {...} if isinstance(e, TurnStart) else None`

```
data: {"type": "start"}                                  # with the callback
data: {"type": "start", "messageId": "msg_56da6fce9b63"} # without
```

Fix: hold metadata and data back until the first event that has a message,
then send `start` with the id (metadata can ride on `start` itself, the
chunk has a `messageMetadata` field).

### S9. After a retry the UI message keeps the discarded attempt's id

`src/ai/ui/ai_sdk/outbound_stream.py:379-394` (`on_retry`, older code, but
this range makes `Retry` a normal event).

`on_retry` does not forget the discarded attempt in `source_messages`. The
`finish` metadata lists both attempts, and `to_messages` on the next
request restores the id of the discarded one. The server history (and a
checkpoint) has the other id.

Repro (`t4.py` part A, then `ui.mjs` and `t5.py`):

```
finish: sourceMessages: [msg_a089... (discarded), msg_2f01... (real)]
history ids: ['msg_2f01db7198b1']
to_messages(...) -> assistant msg_a089551a9c59
```

Fix: in `on_retry`, remove the messages of the discarded step from
`source_messages`.

## Nits

- `agent.py:2042-2053`: `Retry` is yielded after the backoff sleep. The UI
  shows the dead partial text for 2-4 s and then drops it
  (`t=0.1s text_delta`, `t=2.1s retry`). Decide, yield `Retry`, then
  sleep.
- `agent.py:1980-2053`: the mid-stream budget and the before-output budget in
  `models.stream` multiply. Worst case with defaults is 9 model calls and
  24 s of backoff for one turn (`t4.py` part B). Share one counter or
  say so in the docs.
- `agent.py:2042`: the loop calls the private `api_._retry_or_raise` and
  `DEFAULT_MAX_RETRIES`. A user who overrides `loop` cannot get the same
  behaviour from public bricks. `DurableAgent` has no mid-stream retry;
  say so in the docs.
- `agents.mdx:149-151`: "so no tool runs twice" is true inside one run. If a
  tool finished and the stream then fails, the run raises and the history has
  no trace of the call (`t4c.py`), so a resume from a checkpoint can run
  it again. Older behaviour, worth one sentence.
- `checkpoint.py:183`: comparing ids misses edits in place (compaction in
  `prepare_turn` that keeps ids). `checkpoint.py:99-105`: `__init__` does
  blocking SQLite I/O. Every save stores the whole history again, and there
  is no way to list or delete; fine for "experimental", but say it.
- `mcp/client.py:323`: imports the private `mcp.shared._httpx_utils`. Build
  the `httpx2.AsyncClient` here instead (`follow_redirects=True`, the same
  timeouts).
- `mcp/client.py:371-374`: `_key` depends on header order (no
  `sort_keys=True`), and `id(auth)` means two equal auth objects never
  share. The key is fixed when the tools are listed, so changing the headers
  dict later (token refresh) keeps the old key.
- `mcp/client.py:188-218`: content types it does not know are dropped
  silently, and `structured_content` still wins over images (line 185).
- `outbound_stream.py:671-678`: `emit_data("x", None)` sends a chunk with
  no `data` key. The schema allows it; sending `"data": null` is clearer.
- `outbound_stream.py:716`: if `on_error` raises, the client gets no
  `error` chunk and no `[DONE]`. Fall back to the fixed text.
- `resumable.py:84-95`: when `chunks` is not from `to_sse` and raises,
  readers see a clean end with no `error` chunk, and asyncio logs "Task
  exception was never retrieved". The store grows without bound while a slow
  reader lags; fine for memory, note it for Redis implementers.
- Tests are thin for this range: nothing covers the HTTP/SSE factories, id
  reuse in the store, SQLite across instances, `saving()` on cancel or
  error, or turn events on a resumed run.
