"use client"

import * as React from "react"
import { getToolOrDynamicToolName, isToolUIPart } from "ai"
import {
  ChevronRightIcon,
  DownloadIcon,
  FolderOpenIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"

import { buildFileTree, FileTree } from "@/components/ai-elements/file-tree"
import { HighlightedCode, Markdown } from "@/components/markdown"
import type { AnyToolPart } from "@/components/harness/parts"
import { api, fileUrl } from "@/lib/api"
import type { HarnessMessage, TreeEntry } from "@/lib/types"
import { Button } from "@workspace/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@workspace/ui/components/empty"
import { Spinner } from "@workspace/ui/components/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs"

export type PanelSelection =
  | { type: "artifact"; toolCallId: string }
  | { type: "file"; path: string }

type ArtifactVersion = {
  toolCallId: string
  title: string
  kind: string
  language: string
  path: string
  content: string
  streaming: boolean
}

const EXT_LANGUAGE: Record<string, string> = {
  md: "markdown",
  py: "python",
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  json: "json",
  html: "html",
  css: "css",
  sh: "bash",
  yml: "yaml",
  yaml: "yaml",
  sql: "sql",
  svg: "html",
}

function kindForPath(path: string) {
  const ext = path.split(".").pop()?.toLowerCase() ?? ""
  if (ext === "md") return "markdown"
  if (ext === "html" || ext === "htm") return "html"
  if (ext === "svg") return "svg"
  if (ext === "mmd") return "mermaid"
  if (ext === "csv" || ext === "tsv") return "csv"
  return "code"
}

export function collectArtifacts(
  messages: HarnessMessage[],
  busy: boolean
): ArtifactVersion[] {
  const out: ArtifactVersion[] = []
  const byPath = new Map<string, ArtifactVersion>()
  const last = messages.at(-1)

  for (const message of messages) {
    for (const raw of message.parts) {
      if (!isToolUIPart(raw)) continue
      const part = raw as AnyToolPart
      const name = getToolOrDynamicToolName(part)
      if (name !== "create_artifact" && name !== "update_artifact") continue
      const input = (part.input ?? {}) as Record<string, string | undefined>
      const output =
        part.state === "output-available"
          ? (part.output as Record<string, string>)
          : undefined
      const path = output?.path ?? input.path ?? ""
      const previous = byPath.get(path)
      const kind = input.kind ?? previous?.kind ?? kindForPath(path)
      const version: ArtifactVersion = {
        toolCallId: part.toolCallId,
        title: input.title ?? previous?.title ?? path.split("/").pop() ?? "Artifact",
        kind,
        language:
          input.language ??
          previous?.language ??
          (kind === "code"
            ? (EXT_LANGUAGE[path.split(".").pop() ?? ""] ?? "")
            : kind),
        path,
        content: input.content ?? "",
        streaming:
          busy && message === last && part.state === "input-streaming",
      }
      if (path) byPath.set(path, version)
      out.push(version)
    }
  }
  return out
}

function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        quoted = false
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ""
    } else if (ch === "\n") {
      row.push(cell.replace(/\r$/, ""))
      rows.push(row)
      row = []
      cell = ""
    } else {
      cell += ch
    }
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows
}

function CsvTable({ content }: { content: string }) {
  const rows = React.useMemo(
    () => parseCsv(content, content.split("\n")[0]?.includes("\t") ? "\t" : ","),
    [content]
  )
  const [header = [], ...body] = rows
  return (
    <div className="overflow-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            {header.map((cell, i) => (
              <TableHead key={i}>{cell}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {body.slice(0, 500).map((row, r) => (
            <TableRow key={r}>
              {row.map((cell, i) => (
                <TableCell key={i} className="tabular-nums">
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {body.length > 500 && (
        <p className="p-2 text-xs text-muted-foreground">
          Showing 500 of {body.length} rows.
        </p>
      )}
    </div>
  )
}

function ArtifactView({
  kind,
  language,
  content,
  streaming,
  title,
}: {
  kind: string
  language: string
  content: string
  streaming: boolean
  title: string
}) {
  const previewable = ["markdown", "html", "svg", "csv"].includes(kind)
  const [tab, setTab] = React.useState<string | null>(null)
  const active = tab ?? (streaming && kind !== "markdown" ? "source" : "preview")
  // Re-rendering an iframe on every token flickers, so HTML previews only
  // refresh about once a second while streaming.
  const [htmlDoc, setHtmlDoc] = React.useState(content)
  React.useEffect(() => {
    if (!streaming) {
      setHtmlDoc(content)
      return
    }
    const timer = setTimeout(() => setHtmlDoc(content), 1000)
    return () => clearTimeout(timer)
  }, [content, streaming])
  // An iframe mounted while its tab is still hiding can skip the srcdoc
  // navigation, so set it once the frame is in place.
  const frameRef = React.useRef<HTMLIFrameElement>(null)
  React.useEffect(() => {
    if (frameRef.current) frameRef.current.srcdoc = htmlDoc
  }, [htmlDoc, active])

  const source = (
    <HighlightedCode
      code={content}
      language={
        kind === "code" ? language : kind === "svg" ? "html" : kind === "csv" ? "text" : kind
      }
      title={title}
      lineNumbers
      className="max-h-full"
    />
  )

  if (!previewable) {
    return <div className="flex min-h-0 flex-1 flex-col p-4">{source}</div>
  }

  return (
    <Tabs
      value={active}
      onValueChange={(value) => setTab(String(value))}
      className="min-h-0 flex-1 p-4"
    >
      <TabsList>
        <TabsTrigger value="preview">Preview</TabsTrigger>
        <TabsTrigger value="source">Source</TabsTrigger>
      </TabsList>
      <TabsContent value="preview" className="min-h-0 overflow-y-auto">
        {kind === "markdown" && (
          <article className="max-w-none px-1 pb-8 text-sm leading-relaxed">
            <Markdown streaming={streaming}>{content}</Markdown>
          </article>
        )}
        {kind === "html" && active === "preview" && (
          <iframe
            ref={frameRef}
            title={title}
            sandbox="allow-scripts allow-forms allow-popups"
            className="size-full min-h-[60vh] rounded-lg border bg-white"
          />
        )}
        {kind === "csv" && <CsvTable content={content} />}
        {kind === "svg" && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt={title}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`}
            className="mx-auto max-h-[70vh] max-w-full rounded-lg border bg-white p-4"
          />
        )}
      </TabsContent>
      <TabsContent value="source" className="flex min-h-0 flex-col">
        {source}
      </TabsContent>
    </Tabs>
  )
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function parentDirs(path: string) {
  const parts = path.split("/").slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"))
}

// The file list, kept fresh: polled while the agent works, so files and
// folders appear as it writes them.
function useWorkspaceTree(chatId: string, busy: boolean) {
  const [entries, setEntries] = React.useState<TreeEntry[]>([])
  const load = React.useCallback(() => {
    api.tree(chatId).then(setEntries).catch(() => {})
  }, [chatId])
  React.useEffect(() => {
    load()
    if (!busy) return
    const timer = setInterval(load, 1500)
    return () => clearInterval(timer)
  }, [load, busy])
  return entries
}

export function WorkspacePanel({
  chatId,
  messages,
  busy,
  turnStartedAt,
  selection,
  onSelect,
  onClose,
}: {
  chatId: string
  messages: HarnessMessage[]
  busy: boolean
  turnStartedAt: number | null
  selection: PanelSelection | null
  onSelect: (selection: PanelSelection) => void
  onClose: () => void
}) {
  const artifacts = React.useMemo(
    () => collectArtifacts(messages, busy),
    [messages, busy]
  )
  const entries = useWorkspaceTree(chatId, busy)
  const visible = React.useMemo(
    () => entries.filter((e) => !e.path.startsWith("artifacts/") && e.path !== "artifacts"),
    [entries]
  )
  const nodes = React.useMemo(() => buildFileTree(visible), [visible])
  const fileCount = visible.filter((e) => e.type === "file").length

  // Files changed since the current (or last) turn started get a dot, and
  // their folders open so you can watch the agent work.
  const highlighted = React.useMemo(() => {
    if (!turnStartedAt) return new Set<string>()
    return new Set(
      visible
        .filter((e) => e.type === "file" && e.modified * 1000 >= turnStartedAt)
        .map((e) => e.path)
    )
  }, [visible, turnStartedAt])
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set())
  // Each folder opens on its own once; after that the person decides.
  const autoOpened = React.useRef(new Set<string>())
  React.useEffect(() => {
    const dirs = [...highlighted]
      .flatMap(parentDirs)
      .filter((d) => !autoOpened.current.has(d))
    if (dirs.length === 0) return
    dirs.forEach((d) => autoOpened.current.add(d))
    setExpanded((current) => new Set([...current, ...dirs]))
  }, [highlighted])

  const filePath = selection?.type === "file" ? selection.path : null
  const selectedEntry = filePath ? entries.find((e) => e.path === filePath) : undefined
  const [fileText, setFileText] = React.useState<{
    path: string
    modified: number
    text: string
  } | null>(null)

  React.useEffect(() => {
    if (!filePath) return
    const modified = selectedEntry?.modified ?? 0
    if (fileText?.path === filePath && fileText.modified === modified) return
    let cancelled = false
    api
      .fileText(chatId, filePath)
      .then((text) => !cancelled && setFileText({ path: filePath, modified, text }))
      .catch(() => !cancelled && setFileText({ path: filePath, modified, text: "" }))
    return () => {
      cancelled = true
    }
  }, [chatId, filePath, selectedEntry?.modified, fileText])

  React.useEffect(() => {
    if (filePath) {
      setExpanded((current) => new Set([...current, ...parentDirs(filePath)]))
    }
  }, [filePath])

  const artifact =
    selection?.type === "artifact"
      ? artifacts.find((a) => a.toolCallId === selection.toolCallId)
      : undefined

  const latestByPath = [
    ...new Map(artifacts.map((a) => [a.path || a.toolCallId, a])).values(),
  ]

  let crumbs: string[] = []
  let downloadPath: string | null = null
  let body: React.ReactNode

  if (artifact) {
    crumbs = ["Artifacts", artifact.title]
    downloadPath = artifact.streaming ? null : artifact.path
    body = (
      <ArtifactView
        key={artifact.toolCallId}
        kind={artifact.kind}
        language={artifact.language}
        content={artifact.content}
        streaming={artifact.streaming}
        title={artifact.path || artifact.title}
      />
    )
  } else if (filePath) {
    crumbs = filePath.split("/")
    downloadPath = filePath
    const ext = filePath.split(".").pop()?.toLowerCase() ?? ""
    body = /^(png|jpe?g|gif|webp)$/.test(ext) ? (
      <div className="flex flex-1 items-center justify-center p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt={filePath}
          src={`${fileUrl(chatId, filePath)}?v=${selectedEntry?.modified ?? 0}`}
          className="max-h-full max-w-full rounded-lg border"
        />
      </div>
    ) : fileText?.path === filePath ? (
      <ArtifactView
        key={filePath}
        kind={kindForPath(filePath)}
        language={EXT_LANGUAGE[ext] ?? ""}
        content={fileText.text}
        streaming={false}
        title={filePath}
      />
    ) : (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    )
  } else {
    body = (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderOpenIcon />
          </EmptyMedia>
          <EmptyTitle>Nothing open</EmptyTitle>
          <EmptyDescription>
            Pick a file or artifact on the left. Files the agent writes show
            up there as it works.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <aside className="flex min-h-0 w-full bg-background">
      <nav
        aria-label="Workspace"
        className="flex w-56 shrink-0 flex-col border-r bg-muted/30"
      >
        <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
          <span className="text-sm font-medium">Workspace</span>
          {busy && <Spinner className="size-3.5 text-muted-foreground" />}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2">
          {latestByPath.length > 0 && (
            <section className="flex flex-col gap-px">
              <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                Artifacts
              </h3>
              {latestByPath.map((a) => (
                <Button
                  key={a.toolCallId}
                  variant={artifact?.path === a.path && a.path ? "secondary" : "ghost"}
                  size="sm"
                  className="justify-start font-normal"
                  aria-current={artifact?.path === a.path && a.path ? "true" : undefined}
                  onClick={() => onSelect({ type: "artifact", toolCallId: a.toolCallId })}
                >
                  {a.streaming ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <SparklesIcon data-icon="inline-start" />
                  )}
                  <span className="truncate">{a.title}</span>
                </Button>
              ))}
            </section>
          )}
          <section className="flex flex-col">
            <h3 className="flex items-center px-2 pb-1 text-xs font-medium text-muted-foreground">
              Files
              <span className="ml-auto tabular-nums">{fileCount || ""}</span>
            </h3>
            {nodes.length === 0 ? (
              <p className="px-2 text-xs text-muted-foreground">
                No files yet.
              </p>
            ) : (
              <FileTree
                nodes={nodes}
                expanded={expanded}
                onExpandedChange={setExpanded}
                selectedPath={filePath ?? undefined}
                onSelect={(path) => onSelect({ type: "file", path })}
                highlighted={highlighted}
              />
            )}
          </section>
        </div>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <ol className="flex min-w-0 items-center gap-1 text-sm">
            {crumbs.map((crumb, index) => (
              <li key={index} className="flex min-w-0 items-center gap-1">
                {index > 0 && (
                  <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span
                  className={
                    index === crumbs.length - 1
                      ? "truncate font-medium"
                      : "truncate text-muted-foreground"
                  }
                >
                  {crumb}
                </span>
              </li>
            ))}
          </ol>
          {selectedEntry && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {formatBytes(selectedEntry.size)}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1">
            {downloadPath && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Download"
                render={<a href={fileUrl(chatId, downloadPath, true)} />}
              >
                <DownloadIcon />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close panel"
              onClick={onClose}
            >
              <XIcon />
            </Button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      </div>
    </aside>
  )
}
