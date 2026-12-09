"use client"

import * as React from "react"
import { useChat } from "@ai-sdk/react"
import {
  DefaultChatTransport,
  getToolOrDynamicToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type FileUIPart,
} from "ai"
import {
  CheckIcon,
  CircleAlertIcon,
  CopyIcon,
  FileCodeIcon,
  FileTextIcon,
  GlobeIcon,
  ListTodoIcon,
  PaperclipIcon,
  PanelRightIcon,
  RefreshCcwIcon,
  TelescopeIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react"

import { Composer } from "@/components/harness/composer"
import {
  AssistantTurn,
  MadeInChatCard,
  TodoList,
  WorkingLine,
  type AnyToolPart,
} from "@/components/harness/parts"
import {
  WorkspacePanel,
  type PanelSelection,
} from "@/components/harness/workspace-panel"
import { api } from "@/lib/api"
import type {
  AppConfig,
  HarnessMessage,
  QueuedMessage,
  Settings,
  Todo,
} from "@/lib/types"
import {
  Attachment,
  AttachmentContent,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@workspace/ui/components/attachment"
import { Bubble, BubbleContent } from "@workspace/ui/components/bubble"
import { Button } from "@workspace/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@workspace/ui/components/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@workspace/ui/components/item"
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@workspace/ui/components/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@workspace/ui/components/message-scroller"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@workspace/ui/components/resizable"
import { SidebarTrigger, useSidebar } from "@workspace/ui/components/sidebar"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip"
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

const SUGGESTIONS = [
  {
    icon: FileTextIcon,
    text: "Write a technical design doc for a URL shortener service, with an architecture diagram.",
  },
  {
    icon: GlobeIcon,
    text: "Build a polished single-page HTML landing page for a coffee subscription startup.",
  },
  {
    icon: FileCodeIcon,
    text: "Generate a sample dataset of 30 rubber recipes with tensile strength, hardness and density, find the Pareto-optimal ones and chart the trade-offs.",
  },
  {
    icon: TelescopeIcon,
    text: "Research the trade-offs between SQLite and Postgres for a small SaaS and write a short report.",
  },
]

function messageText(message: HarnessMessage) {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim()
}

function errorMessage(error: Error) {
  try {
    const parsed = JSON.parse(error.message) as { detail?: string }
    return parsed.detail ?? error.message
  } catch {
    return error.message
  }
}

function latestTodos(messages: HarnessMessage[]): Partial<Todo>[] | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i]!.parts
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j]!
      if (
        isToolUIPart(part) &&
        getToolOrDynamicToolName(part) === "write_todos" &&
        part.state !== "input-streaming"
      ) {
        return ((part.input as { todos?: Partial<Todo>[] })?.todos ?? []) as Partial<Todo>[]
      }
    }
  }
  return null
}

function MessageAction({
  label,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "children"> & {
  label: string
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={label} {...props} />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>
        <p>{label}</p>
      </TooltipContent>
    </Tooltip>
  )
}

function CopyAction({ text }: { text: string }) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timeout = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timeout)
  }, [copied])
  return (
    <MessageAction
      label={copied ? "Copied" : "Copy"}
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setCopied(true)
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </MessageAction>
  )
}

function FeedbackActions() {
  const [feedback, setFeedback] = React.useState<"like" | "dislike" | null>(null)
  return (
    <>
      <MessageAction
        label="Good response"
        aria-pressed={feedback === "like"}
        onClick={() => setFeedback(feedback === "like" ? null : "like")}
      >
        <ThumbsUpIcon className={feedback === "like" ? "fill-current" : undefined} />
      </MessageAction>
      <MessageAction
        label="Bad response"
        aria-pressed={feedback === "dislike"}
        onClick={() => setFeedback(feedback === "dislike" ? null : "dislike")}
      >
        <ThumbsDownIcon
          className={feedback === "dislike" ? "fill-current" : undefined}
        />
      </MessageAction>
    </>
  )
}

function PlanBar({
  todos,
  streaming,
}: {
  todos: Partial<Todo>[]
  streaming: boolean
}) {
  const done = todos.filter((t) => t.status === "completed").length
  const current = todos.find((t) => t.status === "in_progress")
  return (
    <Item variant="muted" size="sm" className="block py-2">
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={current && streaming ? "running" : undefined}>
            <TraceIcon>
              <ListTodoIcon />
            </TraceIcon>
            <TraceTitle>{current?.content ?? "Plan"}</TraceTitle>
            <TraceDescription>
              {done}/{todos.length}
            </TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <TodoList todos={todos} streaming={streaming} />
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Item>
  )
}

export function ChatSession({
  chatId,
  initialMessages,
  config,
  settings,
  onSettingsChange,
  onSaved,
  onBusyChange,
}: {
  chatId: string
  initialMessages: HarnessMessage[]
  config: AppConfig
  settings: Settings
  onSettingsChange: (settings: Settings) => void
  onSaved: (chatId: string) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const settingsRef = React.useRef(settings)
  React.useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  // Settings are read when each request is sent, so automatic resubmits
  // after an approval use the model the person picked.
  const [transport] = React.useState(
    () =>
      new DefaultChatTransport<HarnessMessage>({
        api: "/api/chat",
        prepareSendMessagesRequest: ({ id, messages, body }) => ({
          body: { ...body, id, messages, ...settingsRef.current },
        }),
      })
  )

  const {
    messages,
    sendMessage,
    status,
    stop,
    error,
    regenerate,
    clearError,
    addToolApprovalResponse,
  } = useChat<HarnessMessage>({
    id: chatId,
    messages: initialMessages,
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ messages: finished, isAbort, isError }) => {
      // A run that ended on its own lets the next queued message go out.
      // A stop pauses the queue, unless the stop was a steer.
      if (!isAbort && !isError) setDrainReady(true)
      api
        .saveChat(chatId, finished)
        .then(() => onSaved(chatId))
        .catch(() => {})
    },
  })

  const busy = status === "submitted" || status === "streaming"
  const reportBusy = React.useEffectEvent((value: boolean) => onBusyChange?.(value))
  React.useEffect(() => {
    reportBusy(busy)
  }, [busy])
  const [panelOpen, setPanelOpen] = React.useState(false)

  // The workspace needs the room, so opening it folds the chat list away.
  const sidebar = useSidebar()
  const foldSidebar = React.useEffectEvent(() => sidebar.setOpen(false))
  React.useEffect(() => {
    if (panelOpen) foldSidebar()
  }, [panelOpen])

  // Follow-ups typed while the agent works wait here, in order.
  const [queue, setQueue] = React.useState<QueuedMessage[]>([])
  const [drainReady, setDrainReady] = React.useState(false)
  const steerRef = React.useRef<Omit<QueuedMessage, "id"> | null>(null)
  const [turnStartedAt, setTurnStartedAt] = React.useState<number | null>(null)
  React.useEffect(() => {
    if (busy) setTurnStartedAt((t) => t ?? Date.now())
  }, [busy])
  const [selection, setSelection] = React.useState<PanelSelection | null>(null)
  const autoOpened = React.useRef(new Set<string>())

  const openArtifact = React.useCallback((toolCallId: string) => {
    setSelection({ type: "artifact", toolCallId })
    setPanelOpen(true)
  }, [])

  const last = messages.at(-1)
  const streamingArtifact =
    status === "streaming" && last?.role === "assistant"
      ? (last.parts.find(
          (part) =>
            isToolUIPart(part) &&
            ["create_artifact", "update_artifact"].includes(
              getToolOrDynamicToolName(part)
            ) &&
            part.state === "input-streaming" &&
            !autoOpened.current.has(part.toolCallId)
        ) as AnyToolPart | undefined)
      : undefined

  React.useEffect(() => {
    if (!streamingArtifact) return
    autoOpened.current.add(streamingArtifact.toolCallId)
    openArtifact(streamingArtifact.toolCallId)
  }, [streamingArtifact, openArtifact])

  const actions = React.useMemo(
    () => ({
      chatId,
      onOpenArtifact: openArtifact,
      onOpenFile: (path: string) => {
        setSelection({ type: "file", path })
        setPanelOpen(true)
      },
      onApproval: (id: string, approved: boolean) =>
        void addToolApprovalResponse({ id, approved }),
    }),
    [chatId, openArtifact, addToolApprovalResponse]
  )

  const send = React.useCallback(
    (text: string, files: FileUIPart[]) => {
      if (error) clearError()
      setTurnStartedAt(Date.now())
      void sendMessage(files.length > 0 ? { text, files } : { text })
    },
    [error, clearError, sendMessage]
  )

  const awaitingApproval =
    messages.at(-1)?.role === "assistant" &&
    messages
      .at(-1)!
      .parts.some(
        (part) => isToolUIPart(part) && part.state === "approval-requested"
      )

  // Send a steer once the stopped run has settled, else the next queued
  // message once a run finishes on its own.
  React.useEffect(() => {
    if (status !== "ready") return
    if (steerRef.current) {
      const next = steerRef.current
      steerRef.current = null
      send(next.text, next.files)
      return
    }
    if (!drainReady || error || awaitingApproval || queue.length === 0) return
    const [next, ...rest] = queue
    setDrainReady(false)
    setQueue(rest)
    send(next!.text, next!.files)
  }, [status, drainReady, error, awaitingApproval, queue, send])

  const steer = (text: string, files: FileUIPart[]) => {
    if (!busy) {
      send(text, files)
      return
    }
    steerRef.current = { text, files }
    void stop()
  }

  const queueActions = {
    queue,
    onQueue: (text: string, files: FileUIPart[]) =>
      setQueue((q) => [...q, { id: crypto.randomUUID(), text, files }]),
    onSteer: steer,
    onSteerQueued: (id: string) => {
      const item = queue.find((q) => q.id === id)
      if (!item) return
      setQueue((q) => q.filter((x) => x.id !== id))
      steer(item.text, item.files)
    },
    onRemoveQueued: (id: string) => {
      const item = queue.find((q) => q.id === id)
      setQueue((q) => q.filter((x) => x.id !== id))
      return item
    },
    onReorderQueued: (from: number, to: number) =>
      setQueue((q) => {
        const next = [...q]
        const [moved] = next.splice(from, 1)
        next.splice(to, 0, moved!)
        return next
      }),
  }

  // Open the workspace the first time the agent writes a file, so the
  // person can watch the folder fill up.
  const wroteFile =
    busy && last?.role === "assistant"
      ? (last.parts.find(
          (part) =>
            isToolUIPart(part) &&
            ["write_file", "edit_file"].includes(getToolOrDynamicToolName(part)) &&
            part.state === "output-available"
        ) as AnyToolPart | undefined)
      : undefined
  const wrotePath = (wroteFile?.input as { path?: string } | undefined)?.path
  const autoOpenedFiles = React.useRef(false)
  React.useEffect(() => {
    if (!wrotePath || autoOpenedFiles.current) return
    autoOpenedFiles.current = true
    setSelection((current) => current ?? { type: "file", path: wrotePath })
    setPanelOpen(true)
  }, [wrotePath])

  const todos = latestTodos(messages)
  const showPlan =
    busy &&
    todos !== null &&
    todos.length > 0 &&
    todos.some((t) => t.status !== "completed")
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant")
  const noProvider = !config.providers.some((p) => p.configured)

  return (
    <ResizablePanelGroup className="min-h-0">
      <ResizablePanel defaultSize={panelOpen ? 45 : 100} minSize={30} className="flex min-w-0">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <h1 className="truncate text-sm font-medium">
            {messages.length > 0
              ? messageText(messages[0]!).slice(0, 80) || "Chat"
              : "New chat"}
          </h1>
          <div className="ml-auto">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant={panelOpen ? "secondary" : "ghost"}
                    size="icon-sm"
                    aria-label="Toggle workspace panel"
                    aria-pressed={panelOpen}
                    onClick={() => setPanelOpen((open) => !open)}
                  />
                }
              >
                <PanelRightIcon />
              </TooltipTrigger>
              <TooltipContent>Artifacts and files</TooltipContent>
            </Tooltip>
          </div>
        </header>

        <div className="relative min-h-0 flex-1">
          {!panelOpen && (
            <div className="absolute top-4 right-4 z-10 hidden 2xl:block">
              <MadeInChatCard messages={messages} actions={actions} />
            </div>
          )}
          {messages.length === 0 ? (
            <Empty className="h-full">
              <EmptyHeader>
                <EmptyTitle className="text-xl">What should we make?</EmptyTitle>
                <EmptyDescription>
                  The agent plans its work, writes documents and pages as
                  artifacts, edits files in a private workspace, and runs
                  commands after you approve them.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="grid max-w-2xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <Button
                    key={s.text}
                    variant="outline"
                    className="h-full justify-start gap-3 py-3 text-left whitespace-normal"
                    disabled={noProvider}
                    onClick={() => send(s.text, [])}
                  >
                    <s.icon className="text-muted-foreground" />
                    <span className="text-sm font-normal">{s.text}</span>
                  </Button>
                ))}
              </EmptyContent>
            </Empty>
          ) : (
            <MessageScrollerProvider autoScroll>
              <MessageScroller>
                <MessageScrollerViewport>
                  <MessageScrollerContent
                    aria-busy={busy}
                    className="mx-auto w-full max-w-3xl gap-8 px-4 py-8"
                  >
                    {messages.map((message) => {
                      if (message.role === "user") {
                        const files = message.parts.filter(
                          (part) => part.type === "file"
                        )
                        return (
                          <MessageScrollerItem
                            key={message.id}
                            messageId={message.id}
                            scrollAnchor
                            className="animate-in duration-300 fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none"
                          >
                            <Message align="end">
                              <MessageContent className="gap-2">
                                {files.length > 0 && (
                                  <AttachmentGroup className="justify-end">
                                    {files.map((file, index) => (
                                      <Attachment key={index} size="sm" state="done">
                                        <AttachmentMedia
                                          variant={
                                            file.mediaType.startsWith("image/")
                                              ? "image"
                                              : "icon"
                                          }
                                        >
                                          {file.mediaType.startsWith("image/") ? (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img
                                              src={file.url}
                                              alt={file.filename ?? "Attachment"}
                                            />
                                          ) : (
                                            <PaperclipIcon />
                                          )}
                                        </AttachmentMedia>
                                        <AttachmentContent>
                                          <AttachmentTitle>
                                            {file.filename ?? "Attachment"}
                                          </AttachmentTitle>
                                        </AttachmentContent>
                                      </Attachment>
                                    ))}
                                  </AttachmentGroup>
                                )}
                                {messageText(message) && (
                                  <Bubble align="end" variant="muted">
                                    <BubbleContent className="whitespace-pre-wrap">
                                      {messageText(message)}
                                    </BubbleContent>
                                  </Bubble>
                                )}
                              </MessageContent>
                            </Message>
                          </MessageScrollerItem>
                        )
                      }

                      const streaming = busy && message === last
                      const text = messageText(message)
                      const meta = message.metadata
                      return (
                        <MessageScrollerItem
                          key={message.id}
                          messageId={message.id}
                        >
                          <Message>
                            <MessageContent className="gap-4">
                              <AssistantTurn
                                message={message}
                                streaming={streaming}
                                startedAt={streaming ? (turnStartedAt ?? undefined) : undefined}
                                actions={actions}
                              />
                              {!streaming && (
                                <MessageFooter className="px-0">
                                  {text && <CopyAction text={text} />}
                                  <FeedbackActions />
                                  {message === lastAssistant && (
                                    <MessageAction
                                      label="Retry"
                                      onClick={() =>
                                        void regenerate({ messageId: message.id })
                                      }
                                    >
                                      <RefreshCcwIcon />
                                    </MessageAction>
                                  )}
                                  {meta?.modelName && (
                                    <span className="ml-1 text-xs text-muted-foreground opacity-0 transition-opacity group-hover/message:opacity-100">
                                      {meta.modelName}
                                      {meta.usage?.totalTokens
                                        ? ` · ${meta.usage.totalTokens.toLocaleString()} tokens`
                                        : ""}
                                    </span>
                                  )}
                                </MessageFooter>
                              )}
                            </MessageContent>
                          </Message>
                        </MessageScrollerItem>
                      )
                    })}
                    {status === "submitted" && last?.role === "user" && (
                      <MessageScrollerItem
                        messageId="pending"
                        className="animate-in duration-300 fade-in-0"
                      >
                        <Message>
                          <MessageContent>
                            <WorkingLine />
                          </MessageContent>
                        </Message>
                      </MessageScrollerItem>
                    )}
                    {error && (
                      <MessageScrollerItem messageId="error">
                        <Item variant="outline" size="sm" className="border-destructive/30">
                          <ItemMedia variant="icon" className="text-destructive">
                            <CircleAlertIcon />
                          </ItemMedia>
                          <ItemContent>
                            <ItemTitle>Something went wrong</ItemTitle>
                            <ItemDescription>{errorMessage(error)}</ItemDescription>
                          </ItemContent>
                          <ItemActions>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                clearError()
                                void regenerate()
                              }}
                            >
                              Retry
                            </Button>
                          </ItemActions>
                        </Item>
                      </MessageScrollerItem>
                    )}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
                <MessageScrollerButton />
              </MessageScroller>
            </MessageScrollerProvider>
          )}
        </div>

        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 pb-4">
          {noProvider && (
            <Item variant="outline" size="sm">
              <ItemMedia variant="icon">
                <CircleAlertIcon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>No API key configured</ItemTitle>
                <ItemDescription>
                  Add AI_GATEWAY_API_KEY, ANTHROPIC_API_KEY or OPENROUTER_API_KEY to
                  apps/agent/.env and restart the backend.
                </ItemDescription>
              </ItemContent>
            </Item>
          )}
          {showPlan && <PlanBar todos={todos} streaming={busy} />}
          <Composer
            config={config}
            settings={settings}
            onSettingsChange={onSettingsChange}
            status={status}
            metadata={lastAssistant?.metadata}
            onSend={send}
            {...queueActions}
            onStop={() => void stop()}
            disabled={noProvider}
          />
        </div>
      </section>
      </ResizablePanel>

      {panelOpen && <ResizableHandle aria-label="Resize workspace" />}
      {panelOpen && (
        <ResizablePanel minSize={35} className="flex min-w-0">
        <WorkspacePanel
          chatId={chatId}
          messages={messages}
          busy={busy}
          turnStartedAt={turnStartedAt}
          selection={selection}
          onSelect={setSelection}
          onClose={() => setPanelOpen(false)}
        />
        </ResizablePanel>
      )}
    </ResizablePanelGroup>
  )
}
