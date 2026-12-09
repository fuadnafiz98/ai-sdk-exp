"use client"

import * as React from "react"
import { CircleXIcon, ChevronRightIcon } from "lucide-react"

import { CodeBlock, CodeBlockContent } from "@workspace/ui/components/code-block"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible"
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@workspace/ui/components/trace"

export type StackFrame = {
  raw: string
  // Workspace-relative path when the frame points into the chat's folder.
  path?: string
  line?: number
  code?: string
  // Library and runtime frames, shown muted and folded away.
  library: boolean
  // The script run_python wrote for this call.
  script: boolean
}

export type ParsedStack = { error: string; frames: StackFrame[] }

const PY_FRAME = /^File "(.+?)", line (\d+)(?:, in (.+))?$/
const JS_FRAME = /^at (?:.+? \()?(.+?):(\d+)(?::\d+)?\)?$/
const LIBRARY = /(site-packages|dist-packages|\/lib\/python\d|node_modules|node:internal|<frozen )/

function workspacePath(file: string) {
  const match = file.match(/\/workspaces\/[^/]+\/(.+)$/)
  return match?.[1]
}

/** Splits a Python or JavaScript traceback into its error and frames. */
export function parseStack(text: string): ParsedStack | null {
  const lines = text.split("\n").map((line) => line.trimEnd())
  const frames: StackFrame[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    const py = line.match(PY_FRAME)
    const js = !py && line.match(JS_FRAME)
    const match = py || js
    if (!match) continue
    const file = match[1]!
    const rel = workspacePath(file)
    const next = py ? lines[i + 1]?.trim() : undefined
    const code = next && !PY_FRAME.test(next) && !/^\^+$/.test(next) ? next : undefined
    frames.push({
      raw: py ? `${rel ?? file}:${match[2]}${py[3] ? ` in ${py[3]}` : ""}` : line,
      path: rel && !rel.startsWith(".harness/") ? rel : undefined,
      line: Number(match[2]),
      code,
      library: LIBRARY.test(file),
      script: Boolean(rel?.startsWith(".harness/")),
    })
  }
  if (frames.length === 0) return null
  // Python puts the error last; JavaScript puts it first.
  const error = text.includes("Traceback (most recent call last)")
    ? (lines.filter((l) => l.trim() && !l.startsWith(" ")).at(-1) ?? "Error")
    : (lines.find((l) => l.trim()) ?? "Error")
  return { error: error.trim(), frames }
}

function FrameItem({
  frame,
  onOpenFile,
}: {
  frame: StackFrame
  onOpenFile?: (path: string) => void
}) {
  const label = frame.script ? `script line ${frame.line}` : frame.raw
  return (
    <li className={frame.library ? undefined : "text-foreground"}>
      {frame.path && onOpenFile ? (
        <button
          type="button"
          className="cursor-pointer underline decoration-muted-foreground/40 underline-offset-2 hover:decoration-foreground"
          onClick={() => onOpenFile(frame.path!)}
        >
          {label}
        </button>
      ) : (
        <span>{label}</span>
      )}
      {frame.code && (
        <div className="pl-4 text-muted-foreground">{frame.code}</div>
      )}
    </li>
  )
}

/**
 * A failed tool call: "Failed: ValueError: …" as the line, and the stack
 * frames when opened. Frames in the chat's workspace open the file; library
 * frames fold into their own line so the frames you can fix come first.
 */
export function StackTrace({
  text,
  label,
  onOpenFile,
  children,
}: {
  text: string
  label?: string
  onOpenFile?: (path: string) => void
  children?: React.ReactNode
}) {
  const parsed = parseStack(text)
  const error = parsed?.error ?? text.split("\n").find((l) => l.trim())?.trim() ?? "Error"
  const own = parsed?.frames.filter((f) => !f.library) ?? []
  const library = parsed?.frames.filter((f) => f.library) ?? []

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status="error">
          <TraceIcon>
            <CircleXIcon />
          </TraceIcon>
          <TraceTitle>
            {label ? `${label}: ` : "Failed: "}
            {error}
          </TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 rounded-md bg-muted p-3 font-mono text-xs">
          <p className="text-destructive">{error}</p>
          {parsed ? (
            <>
              {own.length > 0 && (
                <ol className="flex flex-col gap-1">
                  {own.map((frame, index) => (
                    <FrameItem key={index} frame={frame} onOpenFile={onOpenFile} />
                  ))}
                </ol>
              )}
              {library.length > 0 && (
                <Collapsible>
                  <CollapsibleTrigger className="group/frames flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground">
                    <ChevronRightIcon className="size-3 transition-transform group-aria-expanded/frames:rotate-90" />
                    {library.length} library {library.length === 1 ? "frame" : "frames"}
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <ol className="mt-1 flex flex-col gap-1 pl-4">
                      {library.map((frame, index) => (
                        <FrameItem key={index} frame={frame} />
                      ))}
                    </ol>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </>
          ) : (
            text.trim() !== error && (
              <CodeBlock size="sm" variant="destructive">
                <CodeBlockContent wrap className="max-h-64">
                  {text}
                </CodeBlockContent>
              </CodeBlock>
            )
          )}
        </div>
        {children}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}
