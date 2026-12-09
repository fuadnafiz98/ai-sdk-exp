import type { UIDataTypes, UIMessage } from "ai"

export type ProviderId = "gateway" | "anthropic" | "openrouter"
export type Effort = "off" | "low" | "medium" | "high" | "xhigh" | "max"

export type AppConfig = {
  providers: { id: ProviderId; name: string; configured: boolean }[]
  defaultProvider: ProviderId
  defaultModel: string
  autoApproveAllowed: boolean
  efforts: Record<ProviderId, Effort[]>
  models: {
    id: string
    name: string
    vendor: string
    contextWindow: number
    providers: ProviderId[]
  }[]
}

export type Settings = {
  model: string
  provider: ProviderId
  effort: Effort
  webSearch: boolean
  autoApprove: boolean
}

export type ChatSummary = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
}

export type WorkspaceFile = { path: string; size: number; modified: number }
export type TreeEntry = WorkspaceFile & { type: "file" | "dir" }

export type QueuedMessage = {
  id: string
  text: string
  files: import("ai").FileUIPart[]
}

export type Todo = {
  content: string
  status: "pending" | "in_progress" | "completed"
}

export type ArtifactKind =
  | "markdown"
  | "html"
  | "code"
  | "svg"
  | "mermaid"
  | "json"
  | "csv"

export type HarnessMetadata = {
  model?: string
  modelName?: string
  provider?: ProviderId
  contextWindow?: number
  contextTokens?: number
  contextBreakdown?: {
    system: number
    tools: number
    messages: number
    output: number
  }
  effort?: Effort
  durationMs?: number
  usage?: {
    inputTokens: number
    outputTokens: number
    reasoningTokens: number | null
    cachedInputTokens: number | null
    cacheWriteTokens?: number | null
    totalTokens: number
  }
}

export type HarnessTools = {
  write_todos: { input: { todos: Todo[] }; output: string }
  create_artifact: {
    input: {
      title: string
      kind: ArtifactKind
      content: string
      language?: string | null
      filename?: string | null
    }
    output: {
      path: string
      title: string
      kind: ArtifactKind
      language: string | null
      bytes: number
    }
  }
  update_artifact: {
    input: { path: string; content: string; title?: string | null }
    output: { path: string; title: string | null; bytes: number }
  }
  list_files: { input: { path?: string }; output: WorkspaceFile[] }
  read_file: { input: { path: string }; output: string }
  write_file: {
    input: { path: string; content: string }
    output: { path: string; bytes: number }
  }
  edit_file: {
    input: {
      path: string
      old_string: string
      new_string: string
      replace_all?: boolean
    }
    output: { path: string; replacements: number }
  }
  search_files: {
    input: { pattern: string; path?: string }
    output: { path: string; line: number; text: string }[]
  }
  run_python: {
    input: { description: string; code: string; timeout_seconds?: number }
    output: { exit_code: number | null; output: string; files?: string[] }
  }
  create_chart: {
    input: Record<string, unknown>
    output: Record<string, unknown>
  }
  run_command: {
    input: { description: string; command: string; timeout_seconds?: number }
    output: { command: string; exit_code: number | null; output: string }
  }
  fetch_url: {
    input: { url: string }
    output: { url: string; title: string; content: string }
  }
  delegate_task: {
    input: { description: string; prompt: string }
    output: UIMessage | UIMessage[]
  }
}

export type HarnessMessage = UIMessage<
  HarnessMetadata,
  UIDataTypes,
  HarnessTools
>
export type HarnessPart = HarnessMessage["parts"][number]
