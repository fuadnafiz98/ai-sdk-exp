# Review: ai-python Phase 2 fixes and Phase 3 (4 commits)

Worktree: `ai-python-review`. Commits: 15d543b (`compact`, `context_window`),
071cdf4 (`ai.sandbox`), 6c3c54a and f0b274e (fixes for
`review-phase1-2.md`). Baseline at HEAD: `pytest` 1343 passed / 20 skipped;
`ruff format --check`, `ruff check`, `ty check` clean; `mypy` has the same 35
errors in `examples/apps/durable_agent_temporal` as before. Every "Repro" was
run with throwaway scripts (`p3_sbx.py`, `p3_yes.py`, `p3_fix.py`,
`p3_compact.py`, `p3_fixes.py`, `p3_cw.py` in the scratchpad) on macOS, Python
3.14.3; the sandbox hang also on 3.12.13. Nothing was run against a live
provider.

## Verdict

**Fix commits (6c3c54a, f0b274e): good. B1, B2, B3(b), S2, S3, S4, S5, S6 and
S8 are fixed, no regression found.** B3(a) and S7 are fixed for the reported
cases but each leaves a gap (S4, S5 below). Not blocking.

**`ai.sandbox`: not ready.** Path checks are solid (no escape found). `run`
has one blocker: with a command that prints fast, a timeout or a cancel
never returns (B1). Background children are also mishandled (S1).

**`compact`: close.** Cut points are right: 2,253 random histories, no split
tool call/result pair, leading system messages kept, summary request and
result both pass `history_utils.inspect`. One blocker: when the model
answers the summary request with a tool call, the old history is replaced by
an empty summary (B2).

### Status of the previous review's findings

| Item | Status | Checked by |
|---|---|---|
| B1 budget misses last turn | Fixed, one gap | tool turn + answer: 200; one-turn run: 100, `exceeded`; `turn_count_is(2)` + budget: 200; `MAX_TURNS = 1`: 100. Gap: a turn that ends "blocked" is never counted (S3) |
| B2 conditions before first turn | Fixed | history ending in `work` call + result with `has_tool_call("work")`: 1 call, "model"; `c.turns[-1]` on a fresh run: no error. Resumed turn still has empty `turns` (nit) |
| B3(a) nested nulls | Fixed for models, lists, optionals; **not for unions of models** | see S4 |
| B3(b) `default`/`properties` names | Fixed | `t(a, default, properties)`: all three in `required`, call works |
| S1 strict keywords | Fixed as far as offline checks go | `$ref` siblings dropped, tuples and sets raise, constraints documented. Still no live call, no wire test |
| S2 middleware leaves stream open | Fixed | break after first event: `['provider', 'inner', 'outer']` closed at exit, no gc; a middleware calling `call_next` twice and one that raises also close the provider |
| S3 `Middleware.generate` | Fixed | removed; `ai.generate(wrapped)` goes through `stream` |
| S4 prune drops kept results | Fixed | repro returns the last two messages intact, `inspect` clean. `tool_calls=0`, `-1` still mean "all", `True` is 1 (nit) |
| S5 steering | Fixed (documented, taken only when the run goes on) | `MAX_TURNS = 1` + `queue`: "model", message stays in `pending`; same with a budget hit |
| S6 `tool_approval` | Fixed | `"nope"` and `None`: "Rejected: denied by policy"; resume rule documented |
| S7 `estimate_tokens` | Fixed for text and file parts; **not for files in tool results** | see S5 |
| S8 `max_usd` without prices | Fixed as proposed | raises on the first check, after one paid call; the docs do not say so (nit) |

---

## Blockers

### B1. `LocalSandbox.run` hangs on timeout or cancel when output is fast

`src/ai/sandbox.py:152-168`.

On timeout (or cancel) `read()` is cancelled, then the group is killed, then
`await proc.wait()`. asyncio only finishes `wait()` once the stdout pipe is
closed. If the `StreamReader` buffer is over its limit (128 kB) at that moment,
reading is paused, nobody reads any more, EOF is never seen, and `wait()` never
returns.

Repro (`p3_yes.py`, also on Python 3.12):

```python
await sbx.run("yes", timeout=0.3)          # never returns
await sbx.run("cat /dev/zero", timeout=0.3)  # never returns
```

The task sits at `sandbox.py:168 await proc.wait()`; `yes` is already dead.
Cancel does the same: `task = create_task(sbx.run("yes")); task.cancel()`: the
task never finishes, so a tool timeout (`@ai.tool(timeout=...)`) or closing the
agent stream hangs the run. Slower writers (`find /`, a shell `echo` loop)
return, so it depends on speed: exactly the runaway command the timeout is for.

Same root cause, second case: a child that left the group still holds the
pipe. `python3 -c 'import os,time; os.setsid(); time.sleep(9)' & sleep 20` with
`timeout=0.5` returns only when the escaped child exits.

Fix: do not wait on a pipe. Send output to a temp file, wait for the shell
only, always kill the group. This also fixes S1 and S2 and is shorter:

```python
with tempfile.TemporaryFile() as out:
    proc = await asyncio.create_subprocess_shell(
        command, ..., stdout=out, stderr=asyncio.subprocess.STDOUT,
        start_new_session=True,
    )
    timed_out = False
    try:
        async with asyncio.timeout(timeout):
            await proc.wait()
    except TimeoutError:
        timed_out = True
    finally:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGKILL)
        await proc.wait()
    out.seek(0)
    output = out.read(MAX_OUTPUT)
```

Checked in `p3_fix.py`: `yes` with `timeout=0.3` returns in 0.3 s; the escaped
child case in 0.5 s; cancel of `yes` finishes; the timeout test still gives
`"start\n"`; exit code and interleaved stderr unchanged. (`yes` can write a lot
to disk before the timeout; if that matters keep the pipe and close the
transport after the kill instead.) Add `yes` with a timeout as a test.

### B2. `compact` wipes the history when the model answers with a tool call

`src/ai/agents/compaction.py:50-60`.

The summary request passes `tools=context.tools` and `params=context.params`
(right for the cache, and Anthropic needs the tools when history has tool
calls). Only the prompt asks the model not to call tools. If it does, or
the reply has no text for another reason (refusal, only reasoning,
`max_tokens` hit), `reply.text` is `""` and is used as the summary.

Repro: summary model replies with a `work` tool call:

```
[system 'sys', user 'Summary of the conversation so far:\n\n', user 'ccc…', …]
```

Everything before the cut is gone, silently, and the docs example writes that
back with `context.messages[:] = ...`. With
`params.tool_calling.tool_choice` set to `REQUIRED` or to one tool (a common
agent setting) this happens on every compaction.

Fix (3 lines): send the request with `tool_choice=ToolChoiceMode.NONE` (keep the
rest of `params`), and never accept an empty summary:

```python
if not reply.text.strip():
    return messages  # or raise; do not drop history for nothing
```

Add the tool-call reply as a test.

---

## Should fix

### S1. Background children: `run` waits for them, then leaks them

`src/ai/sandbox.py:159-168`. Gone with the B1 fix.

`gather(read(), proc.wait())` ends when the pipe closes, not when the shell
exits, and the group is only killed `if proc.returncode is None`.

Repro:

- `sbx.run("sleep 3 & echo hi")`: returns after 3.1 s, not at once. With a dev
  server (`npm run dev &`) and no timeout it never returns.
- `sbx.run("sleep 30 & echo hi", timeout=1)`: `timed_out=True, exit_code=None`
  although the shell exited 0, and `sleep 30` is still running afterwards
  (`pgrep` finds it). The docs say it "kills a command and its children on
  timeout".

Fix: kill the group in `finally` whatever `returncode` is (as in B1), and wait
for the shell, not the pipe.

### S2. `run` output has no size limit

`src/ai/sandbox.py:150-155, 171`.

Repro: `sbx.run("yes | head -c 200000000")` returns a 200 MB string, which the
docs example hands to the model as a tool result. `yes` for one second is
several GB in `chunks`. Cap it (keep the last N bytes, say 1 MB, and say so in
`ExecResult`).

### S3. A turn that ends "blocked" is never counted by `Budget`

`src/ai/agents/agent.py:1396-1408` (rest of the old B1).

"blocked" returns before the conditions run, and on resume the replayed turn
is not in `turns`.

Repro: turn with usage 100 whose tool result is hook-deferred:
`keep_running()` is False, "blocked", budget 0. Resume with the same budget and
one more call: budget 100, real 200. An approval-heavy serverless agent
under-counts one turn per approval.

Fix: compute `results` before the "blocked" return (move the three
`after_turn`/`results`/`hit` lines above it; `after_turn` is true there because
`turns` is not empty).

### S4. `strict=True`: nulls in a union of models still fail

`src/ai/agents/agent.py:576-597` (rest of the old B3(a)).

`omit_nulls` takes the first object option of an `anyOf` and ignores `oneOf`.

Repro, `B` has `z: int | None` (required) and `w: int = 7`:

- `u: A | B`, args `{"u": {"kind": "b", "z": null, "w": null}}`: nulls are
  stripped by `A`'s rules, so the required `z` is dropped: "u.B.z Field
  required".
- `u: Annotated[A | B, Field(discriminator="kind")]` (schema uses `oneOf`),
  args `{"kind": "b", "z": 1, "w": null}`: nothing is stripped: "u.b.w Input
  should be a valid integer".

Strict mode forces the model to send those nulls, so such tools fail on
most calls. Fix: loop over
`[*node.get("anyOf", []), *node.get("oneOf", [])]` and, among object options,
take the one whose `const` properties match the value (fall back to the
first). Or refuse unions of models in `to_strict_schema` like tuples. Also:
`model_json_schema()` is rebuilt on every tool call; fine for now.

### S5. `estimate_tokens`: a file in a tool result is still counted as base64

`src/ai/providers/history_utils.py:374-375` (rest of the old S7).

Repro: a tool result that is a `ContentOutput` with one 400 kB image estimates
100,035 tokens (a user message with the same image: 1,000). A screenshot
tool makes the docs' compaction trigger fire on every turn.
`BuiltinToolReturnPart` (web search results, often large) counts as 0.

Fix: for `ContentOutput` results walk `value` with the same rules (text length,
4,000 per file); add a `BuiltinToolReturnPart` case like `ToolResultPart`.

### S6. `compact` repeats every turn when the recent part alone is too big

`compaction.py:39-48`, docs example `agents.mdx:182-188`.

Repro: `[system, user, assistant(call), tool(2 MB result)]`, three turns of the
docs' `prepare_turn`: 500,007 -> 500,017 -> 500,017 tokens, three summary
calls. Each one summarises `[system, user(summary)]` again, pays for it, and
frees nothing.

Fix: return `messages` unchanged when the part to summarise is small, for
example `estimate_tokens(messages[start:cut]) < keep_recent_tokens // 10`, or
say in the docs that `prune` must handle big tool results first.

### S7. The summary call ignores the run's timeouts and retries, and its cost

`compaction.py:50-55`.

Repro: context with 0.2 s left and `chunk=0.1`, summary model takes 1 s:
`compact` returns after 1.0 s, no error. A stuck summary call stalls a run
that has a total timeout. Budget: in a 4-call run (3 turns + 1 summary) the
budget shows 300 of 400 tokens; the summary call is the largest request of
the run.

Fix: pass `max_retries=context.max_retries` and
`timeout=models.Timeouts(total=context.time_left, chunk=...)` as
`generate(context=)` does. For the budget, document that summary calls are
not counted, or return the reply's usage.

### S8. `context_window` returns more than the model accepts as input

`src/ai/models/core/cost.py:41-44`.

models.dev has a separate input limit. Repro: `openai/gpt-5`:
`Limits(context=400000, output=128000, input=272000)`; `context_window` returns
400,000. The docs example compacts at `window * 0.8` = 320,000, above the
272,000 the API takes, so the request fails before compaction starts.

Fix: `return info.limits.input or info.limits.context`.

---

## Nits

- `sandbox.py:115-120`: `delete_file` on a symlink inside the root deletes the
  target and leaves the link (repro: `ln_in -> real.txt`: `real.txt` gone, link
  stays). A link that points outside or dangles cannot be deleted
  (`PermissionError`). Check the parent with `_path` and unlink the name itself.
- `sandbox.py` path checks: `../x`, `/etc/passwd`, `a/../../x`, links out (file,
  dir, dangling), `cwd=` through a link, sibling `root2` prefix: all refused. A
  check-then-use race with a command that swaps in a symlink remains; fine
  given "does not isolate".
- `sandbox.py:143` env: only `PATH`, the given `env`, and the shell's own `PWD`,
  `SHLVL`, `_`. No leak. No `HOME` either, which breaks `git`, `npm`, `uv`;
  worth a line in the docs.
- `sandbox.py:49-50`: "None when the command was killed" is only true for the
  timeout; `kill -9 $$` gives `exit_code=-9`.
- `sandbox.py:113, 117, 129`: `is_dir()` and `is_file()` run on the event loop,
  outside `to_thread`.
- `sandbox.py:88`: a root that does not exist (the docs use
  `LocalSandbox("work")`) makes `run` raise a bare `FileNotFoundError` for the
  directory; `write_file` creates it. Create it in `__init__` or say so.
- `sandbox.py:147, 167`: POSIX only (`os.killpg`, `signal.SIGKILL`);
  `pyproject.toml` says "OS Independent". One line in the docstring.
- Sandbox, checked and fine: cancel and tool timeout kill the group for quiet
  commands; no fd leak over 30 timed-out runs; `current()` is visible in tasks
  and threads started inside `use`. A child that calls `setsid` survives the
  kill; covered by "does not isolate".
- `compaction.py:35-38, 57`: a system message that is not at the start is
  summarised away (repro: "RULE: never delete files" after the first user
  message is gone from the result). Keep all system messages or document.
- `compaction.py`: the summary request is as large as the history, so if the
  trigger fires late the summary call itself overflows. Under `DurableAgent` the
  call is made again on replay and gives a different summary. No event tells
  a UI that history was compacted. One line each in the docs.
- `agent.py:1403-1408`: after a resumed (replayed) turn the conditions run
  with `turns` empty: `lambda c: c.turns[-1]...` raises `IndexError` there
  (fresh runs are fine). Say in `StopCondition` that `turns` can be empty.
- `cost.py`: `ai.get_model("anthropic/claude-sonnet-4-5")` gives `None` for both
  `context_window` and `cost` (gateway id spelling); the docs' `or 200_000`
  covers it.
- `history_utils.prune`: `tool_calls=0` and negative numbers still prune
  everything, `True` is 1.
- `agents.mdx`: say that `Budget(max_usd=...)` with unknown prices fails after
  the first call. `providers.mdx:185`: the changed line is 96 columns.
- Tests worth adding: B1 (`yes` + timeout, cancel), B2 (tool-call reply), S1
  (background child), S3, S4, and a `compact` history with tool calls around the
  cut (the one test has none).
