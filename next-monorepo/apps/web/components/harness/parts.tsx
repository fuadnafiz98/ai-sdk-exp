"use client"

import * as React from "react"
import {
  getToolOrDynamicToolName,
  isToolUIPart,
  type DynamicToolUIPart,
  type ToolUIPart,
  type UIMessage,
} from "ai"
import {
  ArrowUpRightIcon,
  BotIcon,
  ChartScatterIcon,
  ChevronRightIcon,
  FileSpreadsheetIcon,
  HourglassIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CirclePauseIcon,
  CircleIcon,
  CodeIcon,
  DownloadIcon,
  FileIcon,
  FilePenIcon,
  FilePlusIcon,
  FileSearchIcon,
  FileTextIcon,
  FolderTreeIcon,
  GlobeIcon,
  ImageIcon,
  ListTodoIcon,
  LoaderCircleIcon,
  PanelRightOpenIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react"

import { ChartCard, type ChartSpec } from "@/components/harness/chart-card"
import { StackTrace, parseStack } from "@/components/harness/stack-trace"
import { HighlightedCode, Markdown } from "@/components/markdown"
import { fileUrl } from "@/lib/api"
import type { HarnessMessage, HarnessTools, Todo } from "@/lib/types"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"
import { CodeBlock, CodeBlockContent } from "@workspace/ui/components/code-block"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@workspace/ui/components/item"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@workspace/ui/components/trace"

export type AnyToolPart = ToolUIPart<HarnessTools> | DynamicToolUIPart
type AnyPart = HarnessMessage["parts"][number] | UIMessage["parts"][number]
type Input = Record<string, unknown>

export type PartActions = {
  chatId: string
  onOpenArtifact: (toolCallId: string) => void
  onOpenFile: (path: string) => void
  onApproval: (id: string, approved: boolean) => void
}

const str = (value: unknown) => (typeof value === "string" ? value : "")

function inputOf(part: AnyToolPart): Input {
  return (part.input ?? {}) as Input
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

type ToolMeta = {
  icon: LucideIcon
  verb: [running: string, done: string, failed: string]
  target: (input: Input) => string
  // Shown while the model is still writing the call's input, so the line
  // doesn't flash a placeholder and then change.
  preparing?: string
}

const TOOL_META: Record<string, ToolMeta> = {
  list_files: {
    icon: FolderTreeIcon,
    verb: ["Listing", "Listed", "Failed to list"],
    target: (i) => str(i.path) || "workspace",
  },
  read_file: {
    icon: FileTextIcon,
    verb: ["Reading", "Read", "Failed to read"],
    target: (i) => str(i.path),
  },
  write_file: {
    icon: FilePlusIcon,
    verb: ["Writing", "Wrote", "Failed to write"],
    target: (i) => str(i.path),
  },
  edit_file: {
    icon: FilePenIcon,
    verb: ["Editing", "Edited", "Failed to edit"],
    target: (i) => str(i.path),
  },
  search_files: {
    icon: FileSearchIcon,
    verb: ["Searching for", "Searched for", "Failed to search for"],
    target: (i) => str(i.pattern),
  },
  run_command: {
    icon: TerminalIcon,
    verb: ["Running", "Ran", "Failed to run"],
    target: (i) => str(i.description) || str(i.command),
    preparing: "Preparing a command",
  },
  run_python: {
    icon: CodeIcon,
    verb: ["", "", "Failed:"],
    target: (i) => str(i.description),
    preparing: "Writing Python",
  },
  create_chart: {
    icon: ChartScatterIcon,
    verb: ["Drawing", "Drew", "Failed to draw"],
    target: (i) => str(i.title) || "chart",
    preparing: "Drawing a chart",
  },
  fetch_url: {
    icon: GlobeIcon,
    verb: ["Reading", "Read", "Failed to read"],
    target: (i) => hostOf(str(i.url)),
  },
  perplexity_search: {
    icon: SearchIcon,
    verb: ["Searching the web for", "Searched the web for", "Failed to search"],
    target: (i) => str(i.query) || str(i.q),
  },
}

function metaFor(name: string): ToolMeta {
  return (
    TOOL_META[name] ?? {
      icon: WrenchIcon,
      verb: ["Calling", "Called", "Failed to call"],
      target: () => name,
    }
  )
}

function formatOutput(name: string, output: unknown): string {
  if (output === undefined || output === null) {
    return ""
  }
  if (typeof output === "string") {
    return output
  }
  const o = output as Record<string, unknown>
  if (name === "run_python") {
    const files = (o.files as string[] | undefined) ?? []
    return `${str(o.output) || "(no output)"}${files.length ? `\n\nFiles: ${files.join(", ")}` : ""}\n[exit ${o.exit_code ?? "timeout"}]`
  }
  if (name === "run_command") {
    return `$ ${str(o.command)}\n${str(o.output)}\n[exit ${o.exit_code ?? "timeout"}]`
  }
  if (name === "list_files" && Array.isArray(output)) {
    return output.map((f) => str((f as Input).path)).join("\n") || "(empty)"
  }
  if (name === "search_files" && Array.isArray(output)) {
    return (
      output
        .map((m) => {
          const r = m as Input
          return `${str(r.path)}:${r.line}: ${str(r.text)}`
        })
        .join("\n") || "No matches"
    )
  }
  if (name === "fetch_url") {
    return `${str(o.title)}\n${str(o.url)}\n\n${str(o.content).slice(0, 4000)}`
  }
  return JSON.stringify(output, null, 2)
}

function isDenied(part: AnyToolPart) {
  return (
    part.state === "output-denied" ||
    (part.state === "approval-responded" && part.approval?.approved === false)
  )
}

function isDone(part: AnyToolPart) {
  return (
    (part.state === "output-available" && !part.preliminary) ||
    part.state === "output-error"
  )
}

function lineStatus(part: AnyToolPart, streaming: boolean) {
  if (part.state === "output-error") {
    return "error" as const
  }
  if (isDone(part) || isDenied(part)) {
    return undefined
  }
  return streaming ? ("running" as const) : ("error" as const)
}

// Reasoning summaries usually open with a bold heading; use the latest one
// as the line's title, like "Evaluating optimization options".
function reasoningTitle(text: string) {
  const headings = [...text.matchAll(/^\s*\*\*(.+?)\*\*\s*$/gm)]
  return headings.at(-1)?.[1]
}

export function ReasoningLine({
  text,
  running,
}: {
  text: string
  running: boolean
}) {
  const [open, setOpen] = React.useState<boolean>()
  const heading = reasoningTitle(text)

  const line = (
    <TraceLine status={running ? "running" : undefined}>
      <TraceIcon>
        {running ? <LoaderCircleIcon className="animate-spin" /> : <HourglassIcon />}
      </TraceIcon>
      <TraceTitle>{heading ?? (running ? "Thinking" : "Thought")}</TraceTitle>
    </TraceLine>
  )

  if (text.trim().length === 0) {
    return line
  }

  return (
    <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="max-h-96 overflow-y-auto text-sm [&_strong]:text-foreground/80">
        <Markdown streaming={running}>{text}</Markdown>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

const LANG_BY_EXT: Record<string, string> = {
  py: "python", ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx",
  mjs: "javascript", json: "json", html: "html", css: "css", md: "markdown",
  sh: "bash", yml: "yaml", yaml: "yaml", sql: "sql", toml: "toml",
}

function languageFor(path: string) {
  return LANG_BY_EXT[path.split(".").pop()?.toLowerCase() ?? ""] ?? "text"
}

function editDiff(input: Input) {
  const minus = str(input.old_string).split("\n").map((l) => `- ${l}`)
  const plus = str(input.new_string).split("\n").map((l) => `+ ${l}`)
  return [...minus, ...plus].join("\n")
}

const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"])

// What a finished tool call shows when opened.
function ToolDetails({
  name,
  part,
  actions,
}: {
  name: string
  part: AnyToolPart
  actions?: PartActions
}) {
  const input = inputOf(part)
  const path = str(input.path)
  const open =
    actions && path && FILE_TOOLS.has(name) ? (
      <Button
        variant="outline"
        size="xs"
        className="w-fit"
        onClick={() => actions.onOpenFile(path)}
      >
        <PanelRightOpenIcon data-icon="inline-start" />
        Open {path.split("/").pop()}
      </Button>
    ) : null

  if (name === "write_file") {
    return (
      <>
        <HighlightedCode
          code={str(input.content)}
          language={languageFor(path)}
          title={path}
          className="max-h-72 text-xs"
        />
        {open}
      </>
    )
  }
  if (name === "edit_file") {
    return (
      <>
        <HighlightedCode
          code={editDiff(input)}
          language="diff"
          title={path}
          className="max-h-72 text-xs"
        />
        {open}
      </>
    )
  }
  const text = formatOutput(name, part.output)
  const code = name === "run_python" ? str(input.code) : ""
  return (
    <>
      {code && (
        <HighlightedCode
          code={code}
          language="python"
          title="Python"
          className="max-h-72 text-xs"
        />
      )}
      <CodeBlock size="sm">
        <CodeBlockContent wrap className="max-h-64">
          {text || "(no output)"}
        </CodeBlockContent>
      </CodeBlock>
      {open}
    </>
  )
}

export function ToolLine({
  part,
  streaming,
  actions,
}: {
  part: AnyToolPart
  streaming: boolean
  actions?: PartActions
}) {
  const name = getToolOrDynamicToolName(part)
  const meta = metaFor(name)
  const target = meta.target(inputOf(part))
  const Icon = meta.icon
  const status = lineStatus(part, streaming)
  const preparing =
    part.state === "input-streaming" && streaming && !target

  const verb = isDenied(part)
    ? "Denied"
    : status === "error"
      ? meta.verb[2]
      : status === "running"
        ? meta.verb[0]
        : meta.verb[1]

  const line = (
    <TraceLine status={status}>
      <TraceIcon>
        <Icon />
      </TraceIcon>
      <TraceTitle>
        {preparing && (meta.preparing ?? `Preparing ${name}`)}
        {!preparing && verb && `${verb} `}
        {!preparing &&
          target &&
          (["run_python", "run_command", "create_chart"].includes(name) ? (
            target
          ) : (
            <span className="font-mono text-xs">{target}</span>
          ))}
      </TraceTitle>
      {name === "run_command" &&
        part.state === "output-available" &&
        typeof part.output === "object" && (
          <TraceDescription>
            exit {String((part.output as Input).exit_code ?? "timeout")}
          </TraceDescription>
        )}
    </TraceLine>
  )

  if (!isDone(part)) {
    return line
  }

  // A thrown error, or a script that exited with a traceback, reads as a
  // stack trace: the error is the line, the frames are inside.
  const output = (part.output ?? {}) as Input
  const exitCode = output.exit_code
  const crashed =
    (name === "run_python" || name === "run_command") &&
    part.state === "output-available" &&
    typeof exitCode === "number" &&
    exitCode !== 0 &&
    parseStack(str(output.output)) !== null
  if (part.state === "output-error" || crashed) {
    const code = name === "run_python" ? str(inputOf(part).code) : ""
    return (
      <StackTrace
        text={part.state === "output-error" ? (part.errorText ?? "") : str(output.output)}
        label={target ? `${target} failed` : undefined}
        onOpenFile={actions?.onOpenFile}
      >
        {code && (
          <HighlightedCode
            code={code}
            language="python"
            title="Python"
            className="max-h-72 text-xs"
          />
        )}
      </StackTrace>
    )
  }

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2">
        <ToolDetails name={name} part={part} actions={actions} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

const TODO_ICON = {
  pending: CircleIcon,
  in_progress: CircleDotIcon,
  completed: CircleCheckIcon,
} as const

export function TodoList({
  todos,
  streaming,
}: {
  todos: Partial<Todo>[]
  streaming: boolean
}) {
  return (
    <Trace>
      {todos.map((todo, index) => {
        const Icon = TODO_ICON[todo.status as Todo["status"]] ?? CircleIcon
        return (
          <TraceLine
            key={index}
            status={
              todo.status === "in_progress" && streaming ? "running" : undefined
            }
          >
            <TraceIcon>
              <Icon />
            </TraceIcon>
            <TraceTitle
              className={
                todo.status === "completed"
                  ? "line-through decoration-muted-foreground/50"
                  : undefined
              }
            >
              {todo.content}
            </TraceTitle>
          </TraceLine>
        )
      })}
    </Trace>
  )
}

function TodoLine({ part, streaming }: { part: AnyToolPart; streaming: boolean }) {
  const todos = (inputOf(part).todos as Partial<Todo>[] | undefined) ?? []
  const done = todos.filter((t) => t.status === "completed").length
  const writing = part.state === "input-streaming" && streaming

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={writing ? "running" : undefined}>
          <TraceIcon>
            <ListTodoIcon />
          </TraceIcon>
          <TraceTitle>{writing ? "Planning" : "Updated the plan"}</TraceTitle>
          <TraceDescription>
            {done}/{todos.length}
          </TraceDescription>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <TodoList todos={todos} streaming={streaming} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

function SubagentLine({
  part,
  streaming,
  actions,
}: {
  part: AnyToolPart
  streaming: boolean
  actions: PartActions
}) {
  const description = str(inputOf(part).description) || "subagent task"
  const output = part.state === "output-available" ? part.output : undefined
  const nested = (
    Array.isArray(output) ? output : output ? [output] : []
  ) as UIMessage[]
  const nestedParts = nested.flatMap((m) => m.parts ?? [])
  const status = lineStatus(part, streaming)
  const running = status === "running"

  const line = (
    <TraceLine status={status}>
      <TraceIcon>
        <BotIcon />
      </TraceIcon>
      <TraceTitle>
        {running ? "Delegating" : status === "error" ? "Subagent failed" : "Delegated"}
        : {description}
      </TraceTitle>
    </TraceLine>
  )

  if (nestedParts.length === 0 && part.state !== "output-error") {
    return line
  }

  return (
    <TraceCollapsible defaultOpen={running}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-3">
        {part.state === "output-error" ? (
          <CodeBlock size="sm" variant="destructive">
            <CodeBlockContent wrap>{part.errorText ?? ""}</CodeBlockContent>
          </CodeBlock>
        ) : (
          <PartList
            parts={nestedParts}
            streaming={running}
            actions={actions}
            nested
          />
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

const ARTIFACT_ICON: Record<string, LucideIcon> = {
  markdown: FileTextIcon,
  html: GlobeIcon,
  code: CodeIcon,
  svg: ImageIcon,
  mermaid: FolderTreeIcon,
}

const KIND_LABEL: Record<string, string> = {
  markdown: "Document",
  html: "Web page",
  code: "Code",
  svg: "Image",
  mermaid: "Diagram",
  json: "JSON",
  csv: "Spreadsheet",
}

function ArtifactCard({
  part,
  streaming,
  actions,
}: {
  part: AnyToolPart
  streaming: boolean
  actions: PartActions
}) {
  const input = inputOf(part)
  const name = getToolOrDynamicToolName(part)
  const output =
    part.state === "output-available" ? (part.output as Input) : undefined
  const path = str(output?.path) || str(input.path)
  const title =
    str(input.title) || str(output?.title) || path.split("/").pop() || "Artifact"
  const kind = str(input.kind) || path.split(".").pop() || "file"
  const Icon = ARTIFACT_ICON[kind] ?? FileIcon
  const lines = str(input.content).split("\n").length
  const writing = !isDone(part) && streaming
  const failed = part.state === "output-error" || (!isDone(part) && !streaming)

  return (
    <Item variant="outline" size="xs" className="w-fit max-w-md" title={path || undefined}>
      <ItemMedia variant="icon">
        {writing ? <LoaderCircleIcon className="animate-spin" /> : <Icon />}
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className={cn("truncate", writing && "shimmer")}>{title}</ItemTitle>
        <ItemDescription className="truncate">
          {failed
            ? (part.state === "output-error" && part.errorText) ||
              "The artifact was not saved."
            : writing
              ? `${name === "update_artifact" ? "Updating" : "Writing"} · ${lines} lines`
              : name === "update_artifact"
                ? "Updated"
                : (KIND_LABEL[kind] ?? kind)}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {output && path && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Download ${title}`}
            render={<a href={fileUrl(actions.chatId, path, true)} />}
          >
            <DownloadIcon />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Open ${title}`}
          onClick={() => actions.onOpenArtifact(part.toolCallId)}
        >
          <PanelRightOpenIcon />
        </Button>
      </ItemActions>
    </Item>
  )
}

// A pending approval is a prompt, not activity, so it sits outside Trace.
// The title says what will happen in words; the code is shown under it.
function ApprovalItem({
  part,
  actions,
}: {
  part: AnyToolPart
  actions: PartActions
}) {
  const name = getToolOrDynamicToolName(part)
  const meta = metaFor(name)
  const Icon = meta.icon
  const input = inputOf(part)
  const approvalId = part.approval?.id
  const description = str(input.description)
  const code =
    name === "run_python"
      ? str(input.code)
      : name === "run_command"
        ? str(input.command)
        : JSON.stringify(input, null, 2)
  const title =
    name === "run_python"
      ? `Run Python: ${description || "script"}?`
      : name === "run_command"
        ? `Run ${description || "this command"}?`
        : `Allow ${name}?`

  return (
    <div className="flex flex-col gap-2">
      <Item variant="outline" size="sm">
        <ItemMedia variant="icon">
          <Icon />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{title}</ItemTitle>
          <ItemDescription>
            It runs on this machine, in the chat&apos;s workspace folder.
          </ItemDescription>
        </ItemContent>
        {approvalId && (
          <ItemActions>
            <Button
              size="sm"
              variant="outline"
              onClick={() => actions.onApproval(approvalId, false)}
            >
              Deny
            </Button>
            <Button size="sm" onClick={() => actions.onApproval(approvalId, true)}>
              Approve
            </Button>
          </ItemActions>
        )}
      </Item>
      {code &&
        (name === "run_python" ? (
          <HighlightedCode
            code={code}
            language="python"
            title="Python"
            className="max-h-64 text-xs"
          />
        ) : (
          <CodeBlock size="sm">
            <CodeBlockContent wrap className="max-h-64">
              {code}
            </CodeBlockContent>
          </CodeBlock>
        ))}
    </div>
  )
}

function SourcesLine({ sources }: { sources: { url: string; title?: string }[] }) {
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <GlobeIcon />
            </TraceIcon>
            <TraceTitle>Used {sources.length} sources</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Trace>
            {sources.map((source) => (
              <a
                key={source.url}
                href={source.url}
                target="_blank"
                rel="noreferrer"
              >
                <TraceLine>
                  <TraceIcon>
                    <GlobeIcon />
                  </TraceIcon>
                  <TraceTitle>
                    {source.title || hostOf(source.url)}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </TraceTitle>
                  <TraceIcon>
                    <ArrowUpRightIcon />
                  </TraceIcon>
                </TraceLine>
              </a>
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

const ARTIFACT_TOOLS = new Set(["create_artifact", "update_artifact"])
const OUTPUT_TOOLS = new Set([...ARTIFACT_TOOLS, "create_chart"])

function ChartPart({ part, streaming }: { part: AnyToolPart; streaming: boolean }) {
  if (part.state === "output-available") {
    return <ChartCard spec={part.output as ChartSpec} />
  }
  return (
    <Trace>
      <ToolLine part={part} streaming={streaming} />
    </Trace>
  )
}

const SHEET_EXT = /\.(csv|tsv|xlsx?|json)$/i

export function FileCard({ path, actions }: { path: string; actions: PartActions }) {
  const name = path.split("/").pop() ?? path
  const Icon = SHEET_EXT.test(name) ? FileSpreadsheetIcon : FileIcon
  return (
    <Item
      variant="outline"
      size="xs"
      className="w-fit max-w-md text-left"
      title={path}
      render={<button type="button" onClick={() => actions.onOpenFile(path)} />}
    >
      <ItemMedia variant="icon">
        <Icon />
      </ItemMedia>
      <ItemContent>
        <ItemTitle className="truncate">{name}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <ChevronRightIcon className="size-4 text-muted-foreground" />
      </ItemActions>
    </Item>
  )
}

export function madeInChat(messages: HarnessMessage[]) {
  const artifacts = new Map<string, { toolCallId: string; title: string; kind: string }>()
  const files = new Set<string>()
  for (const message of messages) {
    if (message.role !== "assistant") continue
    for (const part of message.parts) {
      if (!isToolUIPart(part) || part.state !== "output-available") continue
      const tool = part as AnyToolPart
      if (ARTIFACT_TOOLS.has(getToolOrDynamicToolName(tool))) {
        const output = tool.output as Input
        const path = str(output.path)
        artifacts.set(path, {
          toolCallId: tool.toolCallId,
          title: str(output.title) || str(inputOf(tool).title) || path,
          kind: str(output.kind) || str(inputOf(tool).kind),
        })
      }
    }
    for (const path of producedFiles(message.parts)) files.add(path)
  }
  return { artifacts: [...artifacts.values()].reverse(), files: [...files].reverse() }
}

export function MadeInChatCard({
  messages,
  actions,
}: {
  messages: HarnessMessage[]
  actions: PartActions
}) {
  const { artifacts, files } = madeInChat(messages)
  const items = [
    ...artifacts.map((a) => ({
      key: a.toolCallId,
      label: a.title,
      icon: ARTIFACT_ICON[a.kind] ?? FileIcon,
      open: () => actions.onOpenArtifact(a.toolCallId),
    })),
    ...files.map((path) => ({
      key: path,
      label: path.split("/").pop() ?? path,
      icon: SHEET_EXT.test(path) ? FileSpreadsheetIcon : FileIcon,
      open: () => actions.onOpenFile(path),
    })),
  ]
  if (items.length === 0) return null
  return (
    <Card size="sm" className="w-64 gap-1 py-2 shadow-xs">
      <CardHeader className="px-3">
        <CardTitle className="text-xs font-medium text-muted-foreground">
          Made in this chat
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col px-1.5">
        {items.slice(0, 8).map((item) => (
          <Button
            key={item.key}
            variant="ghost"
            size="sm"
            className="justify-start font-normal"
            title={item.label}
            onClick={item.open}
          >
            <item.icon data-icon="inline-start" />
            <span className="truncate">{item.label}</span>
          </Button>
        ))}
      </CardContent>
    </Card>
  )
}

function producedFiles(parts: AnyPart[]): string[] {
  const files = new Set<string>()
  for (const part of parts) {
    if (!isToolUIPart(part as HarnessMessage["parts"][number])) continue
    const tool = part as AnyToolPart
    if (tool.state !== "output-available") continue
    const name = getToolOrDynamicToolName(tool)
    const output = tool.output as Input
    if (name === "run_python") {
      for (const f of (output.files as string[] | undefined) ?? []) {
        if (!f.startsWith("artifacts/")) files.add(f)
      }
    } else if (name === "write_file") {
      files.add(str(output.path))
    }
  }
  return [...files].filter(Boolean)
}

function isActivity(part: AnyPart) {
  if (part.type === "reasoning") return true
  if (!isToolUIPart(part as HarnessMessage["parts"][number])) return false
  const tool = part as AnyToolPart
  return (
    tool.state !== "approval-requested" &&
    !OUTPUT_TOOLS.has(getToolOrDynamicToolName(tool))
  )
}

function isHoisted(part: AnyPart) {
  if (!isToolUIPart(part as HarnessMessage["parts"][number])) return false
  const tool = part as AnyToolPart
  return (
    tool.state === "approval-requested" ||
    OUTPUT_TOOLS.has(getToolOrDynamicToolName(tool))
  )
}

function StatusIcon({ status }: { status?: "running" | "error" }) {
  if (status === "running") {
    return <LoaderCircleIcon className="animate-spin" />
  }
  return status === "error" ? <CircleAlertIcon /> : <CircleCheckIcon />
}

// Shown before the first part of a reply arrives. It matches the summary
// line the turn opens with, so nothing jumps when the reply starts.
export function WorkingLine() {
  return (
    <Trace>
      <TraceLine status="running">
        <TraceIcon>
          <StatusIcon status="running" />
        </TraceIcon>
        <TraceTitle>Working</TraceTitle>
      </TraceLine>
    </Trace>
  )
}

function useNow(ticking: boolean) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}

function ThinkingLine() {
  return (
    <Trace>
      <TraceLine status="running">
        <TraceIcon>
          <LoaderCircleIcon className="animate-spin" />
        </TraceIcon>
        <TraceTitle>Thinking</TraceTitle>
      </TraceLine>
    </Trace>
  )
}

function formatDuration(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

// One assistant turn: the agent's activity folds into a "Worked for …"
// summary, and what it produced (text, charts, artifacts, files) follows.
export function AssistantTurn({
  message,
  streaming,
  startedAt,
  actions,
}: {
  message: HarnessMessage
  streaming: boolean
  startedAt?: number
  actions: PartActions
}) {
  const parts = message.parts
  let lastActivity = -1
  parts.forEach((part, index) => {
    if (isActivity(part)) lastActivity = index
  })
  const head = parts.slice(0, lastActivity + 1)
  const activity = head.filter((part) => !isHoisted(part))
  const results = [...head.filter(isHoisted), ...parts.slice(lastActivity + 1)]
  const answering = results.some((p) => p.type === "text" && p.text.trim())
  const working = streaming && !answering
  const [open, setOpen] = React.useState<boolean>()
  const steps = activity.filter(isActivity).length
  const failed = activity.filter(
    (part) => (part as AnyToolPart).state === "output-error"
  ).length
  const status = working ? ("running" as const) : failed > 0 ? ("error" as const) : undefined
  const awaitingApproval = parts.some(
    (part) => (part as AnyToolPart).state === "approval-requested"
  )
  const duration = message.metadata?.durationMs
  const files = producedFiles(parts)
  const now = useNow(working)
  // While it works, only the latest steps show, like a ticker; opening the
  // summary shows them all.
  const recent = working && open === undefined ? activity.slice(-6) : activity
  const clipped = recent.length < activity.length
  // Between steps nothing is streaming, so say the agent is still on it.
  const last = parts.at(-1) as { type: string; state?: string } | undefined
  const idle =
    working &&
    (last === undefined ||
      last.type === "step-start" ||
      (last.type === "reasoning"
        ? last.state !== "streaming"
        : last.state === "output-available" || last.state === "output-error"))

  return (
    <>
      {activity.length > 0 ? (
        <Trace>
          <TraceCollapsible open={open ?? (working || awaitingApproval)} onOpenChange={setOpen}>
            <TraceCollapsibleTrigger>
              <TraceLine status={status}>
                {working ? (
                  <TraceIcon>
                    <LoaderCircleIcon className="animate-spin" />
                  </TraceIcon>
                ) : (
                  awaitingApproval && (
                    <TraceIcon>
                      <CirclePauseIcon />
                    </TraceIcon>
                  )
                )}
                <TraceTitle>
                  {working
                    ? startedAt
                      ? `Working for ${formatDuration(now - startedAt)}`
                      : "Working"
                    : awaitingApproval
                      ? "Waiting for your approval"
                    : duration && !streaming
                      ? `Worked for ${formatDuration(duration)}`
                      : `Worked through ${steps} ${steps === 1 ? "step" : "steps"}`}
                </TraceTitle>
                {failed > 0 && <TraceDescription>{failed} failed</TraceDescription>}
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent
              keepMounted
              className={cn(
                "flex flex-col gap-3 [&_[data-streamdown]]:text-muted-foreground",
                clipped && "mask-t-from-75%"
              )}
            >
              <PartList parts={recent} streaming={streaming} actions={actions} nested />
              {idle && <ThinkingLine />}
            </TraceCollapsibleContent>
          </TraceCollapsible>
        </Trace>
      ) : (
        working && results.length === 0 && <WorkingLine />
      )}
      <PartList parts={results} streaming={streaming} actions={actions} />
      {activity.length === 0 && idle && results.length > 0 && <WorkingLine />}
      {files.length > 0 && (
        <div className="flex flex-col gap-2">
          {files.map((path) => (
            <FileCard key={path} path={path} actions={actions} />
          ))}
        </div>
      )}
    </>
  )
}

// Renders parts in order. Activity (reasoning, tools) is grouped into one
// Trace per run; text, artifacts and pending approvals end a run.
export function PartList({
  parts,
  streaming,
  actions,
  nested = false,
}: {
  parts: AnyPart[]
  streaming: boolean
  actions: PartActions
  nested?: boolean
}) {
  const blocks: React.ReactNode[] = []
  let run: React.ReactNode[] = []
  const sources = new Map<string, { url: string; title?: string }>()

  const flush = () => {
    if (run.length > 0) {
      blocks.push(<Trace key={`trace-${blocks.length}`}>{run}</Trace>)
      run = []
    }
  }

  parts.forEach((part, index) => {
    const key = `${part.type}-${index}`

    if (part.type === "text") {
      if (part.text.trim()) {
        flush()
        blocks.push(
          <Markdown
            key={key}
            streaming={streaming && part.state === "streaming"}
            className={nested ? "text-sm" : undefined}
          >
            {part.text}
          </Markdown>
        )
      }
      return
    }

    if (part.type === "reasoning") {
      run.push(
        <ReasoningLine
          key={key}
          text={part.text}
          running={streaming && part.state === "streaming"}
        />
      )
      return
    }

    if (part.type === "source-url") {
      sources.set(part.url, { url: part.url, title: part.title })
      return
    }

    if (part.type === "file") {
      flush()
      blocks.push(
        part.mediaType.startsWith("image/") ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={key}
            src={part.url}
            alt={part.filename ?? "Generated image"}
            className="max-h-96 w-fit rounded-lg border"
          />
        ) : null
      )
      return
    }

    if (!isToolUIPart(part as HarnessMessage["parts"][number])) {
      return
    }

    const tool = part as AnyToolPart
    const name = getToolOrDynamicToolName(tool)

    if (tool.state === "approval-requested") {
      flush()
      blocks.push(<ApprovalItem key={key} part={tool} actions={actions} />)
    } else if (name === "create_chart") {
      flush()
      blocks.push(<ChartPart key={key} part={tool} streaming={streaming} />)
    } else if (ARTIFACT_TOOLS.has(name) && !nested) {
      flush()
      blocks.push(
        <ArtifactCard
          key={key}
          part={tool}
          streaming={streaming}
          actions={actions}
        />
      )
    } else if (name === "write_todos") {
      run.push(<TodoLine key={key} part={tool} streaming={streaming} />)
    } else if (name === "delegate_task") {
      run.push(
        <SubagentLine
          key={key}
          part={tool}
          streaming={streaming}
          actions={actions}
        />
      )
    } else {
      run.push(
        <ToolLine key={key} part={tool} streaming={streaming} actions={actions} />
      )
    }
  })

  flush()
  if (sources.size > 0) {
    blocks.push(<SourcesLine key="sources" sources={[...sources.values()]} />)
  }
  return <>{blocks}</>
}
