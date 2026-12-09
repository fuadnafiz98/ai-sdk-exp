# ai-sdk-exp: porting the AI SDK agent loop to Python

This repo ports the agent-loop and harness features of the TypeScript AI SDK
(`ai@7.1.1`) to the Python AI SDK (`vercel-labs/ai-python`), and tests them
in a real app: a Python agent backend with a Next.js chat UI.

Read this file first. It says how the work is done, where it stands and what
to pick up next.

## Layout

| Path | What it is |
|---|---|
| `ai-python-fork/` | Git submodule: github.com/fuadnafiz98/ai-python, branch `main`. The port lives here. Upstream is `vercel-labs/ai-python`. |
| `next-monorepo/apps/agent/` | The harness: a FastAPI agent backend (`harness/`) that uses the fork as an editable path dependency (`pyproject.toml`, `[tool.uv.sources]`). |
| `next-monorepo/apps/web/` | Next.js 16 chat UI on `useChat` and the AI SDK UI stream. Components in `components/harness/`. |
| `next-monorepo/packages/ui/` | shadcn components (style `ui-sdk-nova`, base `ui-sdk`), imported as `@workspace/ui/components/*`. |
| `docs/ai-python-porting-plan.md` | The plan. Its **Progress** table is the source of truth for status. |
| `docs/ai-sdk-ts-vs-python.md` | The gap analysis the plan came from. A snapshot from **before** the port; the plan's Progress table supersedes it. |
| `docs/reviews/` | Five review passes over the port, phase by phase. |
| `.agents/skills/` | Agent skills (`ai-sdk`, `shadcn`, `ui-sdk`), linked from `.claude/skills/`. |

Not in this repo: the upstream clone `ai-python/`. Its OpenRouter provider
work is on the fork as branch `feat/openrouter-provider` and is **not** merged
into the fork's `main`. The harness imports it if present and otherwise turns
the OpenRouter option off (`harness/config.py`).

## Run it

```sh
git clone --recurse-submodules git@github.com:fuadnafiz98/ai-sdk-exp.git
cd ai-sdk-exp/next-monorepo
npm install
cp apps/agent/.env.example apps/agent/.env   # add at least one API key
(cd apps/agent && uv sync)
npm run dev        # web on :3000, agent on :8787
```

Checks:

- Fork: `uv run pytest`, `uv run ruff check src tests examples`,
  `uv run ruff format --check src tests examples`, `uv run mypy`,
  `uv run ty check` (see `ai-python-fork/AGENTS.md`).
- Agent: `npm run lint` and `npm run test` in `apps/agent`.
- Web: `npx tsc --noEmit -p .` and `npm run lint` in `apps/web`.

## How the porting is done

1. **Reference.** The TypeScript behaviour is read from
   `next-monorepo/node_modules/ai`: its bundled `docs/` and
   `dist/index-*.d.ts`. The plan cites `d.ts:<line>` from that file.
2. **Port behaviour, not names.** Each feature gets a Python-shaped API that
   fits the fork's conventions (`ai-python-fork/AGENTS.md`): `prepareStep`
   became `prepare_turn`, `stopWhen` became `stop_when`, callbacks became
   agent events. Where Python already had a better primitive (typed hooks,
   `RunBlocked`, `SubAgentTool`), it was kept and extended.
3. **Order.** Phase 0 correctness fixes, then the core loop (turn cap, stop
   conditions, timeouts, retries, repair, strict schemas, middleware), then
   harness building blocks (history, steering, compaction, budgets, approval
   policy, sandbox), then integration (MCP, checkpoints, resumable streams, UI
   data parts). TypeScript-experimental features are deferred (plan section
   9).
4. **One plan item = one PR-sized commit set** in the fork, with tests in the
   style of the existing suite. No extra comments or tests beyond what the
   repo already does.
5. **Review.** After each phase an independent reviewer read the diff against
   the plan and the TypeScript reference (`docs/reviews/`). Every blocker and
   should-fix was fixed; what is still open is listed in the plan's Progress
   section.
6. **Prove it in the app.** The harness in `apps/agent` is rewritten onto
   each new primitive (plan section 8 lists the harness code each PR
   deletes), and the UI is checked live in a browser.
7. **Decisions.** The fork owner decides open design questions (plan section
   10); we do not wait for upstream maintainers. Fix commits get squashed into
   their feature before each upstream PR.

## Status (2026-12-09)

- **Plan:** 24 of 27 PRs done, 1 partial (MCP elicitation), 1 deferred (sandbox
  tools and permission modes in `ai.harness`, waiting on upstream PR #341),
  1 won't do (per-provider effort clamping). Details and commit hashes are in
  the plan's Progress table.
- **Also done:** Anthropic tool input streams as the model writes it
  (`eager_input_streaming`), and "thinking off" maps per Claude 5 model:

  | Model | `disabled` | `between_tools` |
  |---|---|---|
  | Sonnet 5.5 | rejected | ok |
  | Haiku 5.5 / 4.5 | ok | rejected |
  | Opus 5.5, Fable 5.2 | rejected | rejected (cannot turn off) |

- **Fork tests:** 1362 passing on `main`.
- **Upstream:** nothing is upstreamed yet. The fork's `main` is upstream
  `9ba5917` plus the port commits.
- **App:** chat with sidebar and search, resizable workspace panel for
  artifacts and files, collapsible "Working for …" trace with live steps and
  a "Thinking" line between steps, approvals, charts, live artifact previews.

Open issues from review:

- Steering messages emit no event.
- `DurableAgent` calls `tool_approval` twice, redoes a summary call on replay
  and has no mid-stream retry.
- `StreamEnd.message` holds the tool call before repair.
- A resumed run repeats turn numbers.
- Before-output and mid-stream retries have separate budgets (worst case 9
  model calls for one turn).
- Strict schemas have no live-provider test.
- Not built: per-turn timeout, `context_breakdown`, UI `source-url` parts,
  MCP elicitation, sandbox `spawn`, built-in middlewares,
  `toolCallConcurrency`.

## What to pick up next

1. Split the fork's `main` into the upstream PRs listed in plan section 7,
   rebased on current upstream `main`, with the breaking changes called out
   (Progress section).
2. Fix the open review issues above.
3. PR 21 (sandbox tools and permission modes) once upstream #341 lands, or
   build it on our side.
4. Close the remaining TypeScript gaps: per-turn timeout, tool concurrency,
   built-in middlewares, `source-url` parts, MCP elicitation.
5. Merge `feat/openrouter-provider` into the fork if we want it in `main`.

When you finish an item, update the plan's Progress table and this Status
section in the same change.

## Gotchas

- `apps/agent/.env` holds API keys and is git-ignored; never commit it.
- `apps/agent/.data/` holds chats and workspaces; it is git-ignored.
- `HARNESS_ALLOW_AUTO_APPROVE=1` lets the UI run shell commands on the host
  without asking. Leave it off unless you accept that risk.
- Both servers only answer to local host names (DNS-rebinding guard). To serve
  on another host, set `ALLOWED_HOSTS` for the web app and
  `HARNESS_ALLOWED_HOSTS` for the agent.
- Opus 5.5 always thinks; the harness maps effort "off" to "low" for it
  (`ModelInfo.always_thinks`).
- `next dev` rewrites `next-monorepo/AGENTS.md`; read the Next.js docs in
  `node_modules/next/dist/docs/` before changing Next code.
