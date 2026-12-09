# Handoff prompt: keep the Python AI SDK in 1-to-1 sync with the TypeScript AI SDK

Copy everything below the line into a fresh agent session started at the root
of a clone of github.com/fuadnafiz98/ai-sdk-exp
(`git clone --recurse-submodules`).

---

You are continuing a port of the TypeScript AI SDK's agent-loop, tool,
harness and UI-stream features to the Python AI SDK. The goal is feature
parity, 1 to 1 in behaviour, with Python-shaped APIs. You own design
decisions; do not wait on upstream maintainers.

## Where things are

- `ai-python-fork/`: git submodule, github.com/fuadnafiz98/ai-python, branch
  `main`. All port work lands here. Upstream is `vercel-labs/ai-python`
  (remote `upstream`); merge `upstream/main` into `main` before you start
  and whenever upstream moves.
- TypeScript reference: `next-monorepo/node_modules/ai` (run `npm install` in
  `next-monorepo` first). Read its `docs/` and `dist/*.d.ts`. Note the
  version from its `package.json`; parity is measured against that version.
- `docs/ai-python-porting-plan.md`: the plan. Its **Progress** table is the
  source of truth for what is done, partial, deferred or won't do.
- `docs/reviews/`: earlier review passes. `AGENTS.md`: status, open issues,
  how to run everything.
- `next-monorepo/apps/agent`: a FastAPI agent harness that uses the fork as an
  editable dependency; `next-monorepo/apps/web`: its Next.js chat UI. Use them
  to prove features work end to end.

## Rules

- Follow `ai-python-fork/AGENTS.md` strictly (imports by module, locality of
  behaviour, `util.TaskGroup` in async generators, composable primitives,
  minimal framework concepts, simple serializable data).
- Port behaviour, not names: `prepareStep` → `prepare_turn`, `stopWhen` →
  `stop_when`, callbacks → agent events. Where Python already has a better
  primitive (typed hooks, `RunBlocked`, `SubAgentTool`, `content_output`),
  keep it and extend it instead of copying the TS shape.
- Match the existing code and test style. No explanatory comment noise; tests
  only where the suite would have them.
- One PR-sized change per feature, one or a few commits, short imperative
  subjects like the existing history.
- Every change passes `./runtests` in `ai-python-fork` (ruff format, ruff
  check, mypy, ty, pytest, examples).
- Never commit secrets (`next-monorepo/apps/agent/.env`). Don't push or open
  upstream PRs unless the owner asks; pushing to the fork's `main` is fine
  when asked to sync.

## Step 1: audit (deliverable: docs/ts-python-parity.md)

Build a complete parity table from the TypeScript package, not from memory:

1. List every public export of `ai` that concerns: generateText/streamText
   options and results, ToolLoopAgent/Agent options, stop conditions,
   prepareStep/prepareCall, timeouts, retries, tool(), dynamicTool, tool
   approval, repair, strict schemas, activeTools/toolChoice, concurrency,
   middleware (wrapLanguageModel and every built-in), structured output
   (Output.*), UI message stream (every chunk/part type), resumable streams,
   MCP client (transports, auth, resources, prompts, elicitation, retries),
   harness/sandbox (HarnessAgent, Experimental_SandboxSession, skills,
   permissionMode), telemetry, testing utilities.
2. For each option, event or part type: Python equivalent (file:line), status
   (ported / renamed / partial / missing / won't do / deferred-experimental),
   and a one-line note on any behaviour difference.
3. Verify each "ported" row with a quick test or by reading the code path;
   mark what you only read as "read, not run".

## Step 2: plan

Rank the gaps: P0 (loop safety and correctness), P1 (what production apps
need), P2 (nice to have), deferred (TS-experimental). Add the new items to the
plan's Progress table with ids, keeping the existing rows.

## Step 3: implement, review, prove

For each item in priority order:

1. Read the TS implementation and docs for exact semantics (defaults, edge
   cases, error types, event order).
2. Implement in the fork with tests; run `./runtests`.
3. Review your own diff against the TS reference as a skeptical reviewer would
   (or have a separate reviewer agent do it); fix blockers before moving on.
   Save the review under `docs/reviews/`.
4. Where the harness has its own version of the feature, switch it to the new
   primitive and delete the harness code; check the app still works
   (`npm run dev` in `next-monorepo`, run a real prompt).
5. Update the Progress table and `AGENTS.md` Status in the same change.

## Already known

- Done so far: see the Progress table (24 of 27 planned PRs, plus Anthropic
  eager tool-input streaming and per-model thinking-off).
- Open review issues and not-yet-built items are listed in `AGENTS.md`
  (Status). Check whether they were fixed since; don't redo finished work.
- Deliberate differences: no per-provider effort clamping (won't do);
  TS-experimental features are deferred (plan section 9) unless the owner asks.
- Claude 5 thinking off: Sonnet 5.5 needs `between_tools`; Haiku accepts
  `disabled`; Opus 5.5 and Fable 5.2 cannot turn thinking off.

## Finish

Report: the parity table summary (counts per status), what you changed (commit
hashes), what is still missing and why, and any breaking changes for the
upstream PR descriptions.
