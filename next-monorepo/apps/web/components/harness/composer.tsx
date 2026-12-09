"use client"

import * as React from "react"
import type { ChatStatus, FileUIPart } from "ai"
import {
  ArrowUpIcon,
  BrainIcon,
  ChevronDownIcon,
  CornerUpLeftIcon,
  FileIcon,
  GlobeIcon,
  GripVerticalIcon,
  PaperclipIcon,
  PlusIcon,
  SquareIcon,
  XIcon,
  ZapIcon,
} from "lucide-react"

import type {
  AppConfig,
  Effort,
  HarnessMetadata,
  ProviderId,
  QueuedMessage,
  Settings,
} from "@/lib/types"
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@workspace/ui/components/attachment"
import { Button } from "@workspace/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@workspace/ui/components/hover-card"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@workspace/ui/components/input-group"
import { Kbd, KbdGroup } from "@workspace/ui/components/kbd"
import { Separator } from "@workspace/ui/components/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip"

const EFFORTS: Record<Effort, { label: string; hint: string }> = {
  off: { label: "No thinking", hint: "Answers straight away" },
  low: { label: "Low", hint: "Quick, light thinking" },
  medium: { label: "Medium", hint: "Balanced" },
  high: { label: "High", hint: "Thinks harder on tricky steps" },
  xhigh: { label: "Extra high", hint: "Long thinking for hard problems" },
  max: { label: "Max", hint: "No limit on thinking" },
}

function formatTokens(value: number) {
  if (value < 1000) return String(value)
  if (value < 1_000_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`
  return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`
}

function readFile(file: File) {
  return new Promise<FileUIPart>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({
        type: "file",
        mediaType: file.type || "application/octet-stream",
        filename: file.name,
        url: String(reader.result),
      })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function useModKey() {
  const [mod, setMod] = React.useState("Ctrl")
  React.useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setMod("⌘")
  }, [])
  return mod
}

// A ring that fills as the context window does.
function ContextRing({ percent }: { percent: number }) {
  const r = 7
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden="true">
      <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(percent, 2) / 100)}
        className={percent >= 80 ? "stroke-destructive" : "stroke-foreground/70"}
      />
    </svg>
  )
}

const SEGMENTS = [
  { key: "system", label: "System prompt", className: "bg-chart-1" },
  { key: "tools", label: "Tool definitions", className: "bg-chart-2" },
  { key: "messages", label: "Messages", className: "bg-chart-3" },
  { key: "output", label: "Last reply", className: "bg-chart-4" },
] as const

function Row({ label, value, swatch }: { label: string; value: string; swatch?: string }) {
  return (
    <div className="flex items-center gap-2">
      {swatch && <span className={`size-2 shrink-0 rounded-xs ${swatch}`} />}
      <span className="text-muted-foreground">{label}</span>
      <span className="ml-auto tabular-nums">{value}</span>
    </div>
  )
}

export function ContextUsage({
  metadata,
  modelName,
}: {
  metadata?: HarnessMetadata
  modelName?: string
}) {
  const limit = metadata?.contextWindow ?? 0
  const used = metadata?.contextTokens ?? 0
  if (!metadata?.usage || !limit) return null
  const percent = Math.min(100, (used / limit) * 100)
  const breakdown = metadata.contextBreakdown
  const usage = metadata.usage

  return (
    <HoverCard delay={10} closeDelay={100}>
      <HoverCardTrigger
        render={<InputGroupButton size="xs" variant="ghost" aria-label="Context usage" />}
      >
        <ContextRing percent={percent} />
        <span className="tabular-nums">{percent < 1 ? "<1" : Math.round(percent)}%</span>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" className="flex w-72 flex-col gap-3 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium">Context window</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatTokens(used)} / {formatTokens(limit)}
          </span>
        </div>
        <div
          className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`${Math.round(percent)}% of the context window used`}
        >
          {breakdown
            ? SEGMENTS.map((s) => (
                <span
                  key={s.key}
                  className={s.className}
                  style={{ width: `${(breakdown[s.key] / limit) * 100}%` }}
                />
              ))
            : <span className="bg-primary" style={{ width: `${percent}%` }} />}
        </div>
        {breakdown && (
          <div className="flex flex-col gap-1">
            {SEGMENTS.map((s) => (
              <Row
                key={s.key}
                label={s.label}
                value={formatTokens(breakdown[s.key])}
                swatch={s.className}
              />
            ))}
            <Row
              label="Free"
              value={formatTokens(Math.max(0, limit - used))}
              swatch="bg-muted"
            />
          </div>
        )}
        <Separator />
        <div className="flex flex-col gap-1">
          <div className="text-xs font-medium text-muted-foreground">
            Last turn, all steps
          </div>
          <Row label="Input" value={formatTokens(usage.inputTokens)} />
          <Row label="Read from cache" value={formatTokens(usage.cachedInputTokens ?? 0)} />
          <Row label="Written to cache" value={formatTokens(usage.cacheWriteTokens ?? 0)} />
          <Row label="Output" value={formatTokens(usage.outputTokens)} />
          {Boolean(usage.reasoningTokens) && (
            <Row label="Thinking" value={formatTokens(usage.reasoningTokens ?? 0)} />
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {modelName ?? metadata.modelName}
          {metadata.effort && ` · ${EFFORTS[metadata.effort]?.label ?? metadata.effort} effort`}
          {breakdown && " · system and tool sizes are estimates"}
        </p>
      </HoverCardContent>
    </HoverCard>
  )
}

function QueuePanel({
  queue,
  onSteer,
  onEdit,
  onRemove,
  onReorder,
}: {
  queue: QueuedMessage[]
  onSteer: (id: string) => void
  onEdit: (id: string) => void
  onRemove: (id: string) => void
  onReorder: (from: number, to: number) => void
}) {
  const [dragging, setDragging] = React.useState<number | null>(null)
  const [over, setOver] = React.useState<number | null>(null)

  return (
    <section
      aria-label="Queued messages"
      className="-mb-4 rounded-t-2xl border border-b-0 bg-muted/40 px-2 pt-2 pb-6 animate-in fade-in-0 slide-in-from-bottom-1 duration-200"
    >
      <h2 className="px-2 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {queue.length} queued
      </h2>
      <ol className="flex max-h-40 flex-col overflow-y-auto [mask-image:linear-gradient(to_bottom,black_80%,transparent)] [&:not(:has(>li:nth-child(4)))]:[mask-image:none]">
        {queue.map((item, index) => (
          <li
            key={item.id}
            draggable
            onDragStart={(event) => {
              setDragging(index)
              event.dataTransfer.effectAllowed = "move"
            }}
            onDragOver={(event) => {
              event.preventDefault()
              setOver(index)
            }}
            onDragEnd={() => {
              setDragging(null)
              setOver(null)
            }}
            onDrop={(event) => {
              event.preventDefault()
              if (dragging !== null && dragging !== index) onReorder(dragging, index)
              setDragging(null)
              setOver(null)
            }}
            data-dragging={dragging === index}
            data-over={over === index && dragging !== index}
            className="group/queue flex min-h-9 items-center gap-2 rounded-lg px-1 text-sm hover:bg-background/70 data-[dragging=true]:opacity-40 data-[over=true]:bg-background"
          >
            <GripVerticalIcon
              aria-hidden="true"
              className="size-4 shrink-0 cursor-grab text-muted-foreground/50 active:cursor-grabbing"
            />
            <span className="min-w-0 truncate">{item.text || "(attachments only)"}</span>
            {item.files.length > 0 && (
              <span className="shrink-0 text-muted-foreground">
                {item.files.length} {item.files.length === 1 ? "attachment" : "attachments"}
              </span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/queue:opacity-100 group-focus-within/queue:opacity-100">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button variant="ghost" size="xs" onClick={() => onSteer(item.id)} />
                  }
                >
                  <ArrowUpIcon data-icon="inline-start" />
                  Steer
                </TooltipTrigger>
                <TooltipContent>Stop the current run and send this now</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Edit"
                      onClick={() => onEdit(item.id)}
                    />
                  }
                >
                  <CornerUpLeftIcon />
                </TooltipTrigger>
                <TooltipContent>Move back to the composer</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Remove from queue"
                      onClick={() => onRemove(item.id)}
                    />
                  }
                >
                  <XIcon />
                </TooltipTrigger>
                <TooltipContent>Remove</TooltipContent>
              </Tooltip>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Composer({
  config,
  settings,
  onSettingsChange,
  status,
  metadata,
  queue,
  onSend,
  onQueue,
  onSteer,
  onSteerQueued,
  onRemoveQueued,
  onReorderQueued,
  onStop,
  disabled,
}: {
  config: AppConfig
  settings: Settings
  onSettingsChange: (settings: Settings) => void
  status: ChatStatus
  metadata?: HarnessMetadata
  queue: QueuedMessage[]
  onSend: (text: string, files: FileUIPart[]) => void
  onQueue: (text: string, files: FileUIPart[]) => void
  onSteer: (text: string, files: FileUIPart[]) => void
  onSteerQueued: (id: string) => void
  onRemoveQueued: (id: string) => QueuedMessage | undefined
  onReorderQueued: (from: number, to: number) => void
  onStop: () => void
  disabled?: boolean
}) {
  const [text, setText] = React.useState("")
  const [files, setFiles] = React.useState<FileUIPart[]>([])
  const formRef = React.useRef<HTMLFormElement>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const mod = useModKey()
  const busy = status === "submitted" || status === "streaming"
  const hasDraft = text.trim().length > 0 || files.length > 0
  const canSend = hasDraft && !disabled

  const model = config.models.find((m) => m.id === settings.model)
  const provider = config.providers.find((p) => p.id === settings.provider)
  const efforts = config.efforts?.[settings.provider] ?? ["off", "low", "medium", "high"]
  const effort = efforts.includes(settings.effort) ? settings.effort : "high"
  const autoApprove = config.autoApproveAllowed && settings.autoApprove
  const update = (patch: Partial<Settings>) =>
    onSettingsChange({ ...settings, ...patch })

  const clear = () => {
    setText("")
    setFiles([])
  }

  // Enter sends, or queues while the agent works. Mod+Enter steers: it
  // stops the current run and sends right away.
  function submit(mode: "default" | "steer") {
    if (!canSend) return
    const draft = text.trim()
    if (!busy) onSend(draft, files)
    else if (mode === "steer") onSteer(draft, files)
    else onQueue(draft, files)
    clear()
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy && !hasDraft) {
      onStop()
      return
    }
    submit("default")
  }

  async function onPickFiles(list: FileList | null) {
    if (!list) return
    const picked = await Promise.all([...list].map(readFile))
    setFiles((current) => [...current, ...picked])
  }

  function editQueued(id: string) {
    const item = onRemoveQueued(id)
    if (!item) return
    setText((current) => (current.trim() ? `${item.text}\n${current}` : item.text))
    setFiles((current) => [...item.files, ...current])
    textareaRef.current?.focus()
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="@container w-full">
      {queue.length > 0 && (
        <QueuePanel
          queue={queue}
          onSteer={onSteerQueued}
          onEdit={editQueued}
          onRemove={(id) => void onRemoveQueued(id)}
          onReorder={onReorderQueued}
        />
      )}
      <InputGroup className="relative rounded-2xl bg-background shadow-xs">
        {files.length > 0 && (
          <InputGroupAddon align="block-start">
            <AttachmentGroup>
              {files.map((file, index) => (
                <Attachment key={`${file.filename}-${index}`} size="sm">
                  <AttachmentMedia
                    variant={file.mediaType.startsWith("image/") ? "image" : "icon"}
                  >
                    {file.mediaType.startsWith("image/") ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={file.url} alt="" />
                    ) : (
                      <FileIcon />
                    )}
                  </AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle>{file.filename}</AttachmentTitle>
                    <AttachmentDescription>{file.mediaType}</AttachmentDescription>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction
                      aria-label={`Remove ${file.filename}`}
                      onClick={() =>
                        setFiles((current) => current.filter((_, i) => i !== index))
                      }
                    >
                      <XIcon />
                    </AttachmentAction>
                  </AttachmentActions>
                </Attachment>
              ))}
            </AttachmentGroup>
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={textareaRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={
            busy
              ? "Add a follow-up. It runs when the agent finishes…"
              : "Ask the agent to build, write, research or analyse…"
          }
          aria-label="Message"
          className="max-h-60 min-h-14"
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
              return
            }
            event.preventDefault()
            submit(event.metaKey || event.ctrlKey ? "steer" : "default")
          }}
          onPaste={(event) => {
            if (event.clipboardData.files.length > 0) {
              event.preventDefault()
              void onPickFiles(event.clipboardData.files)
            }
          }}
        />
        <InputGroupAddon align="block-end" className="gap-1 pt-1">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,application/pdf,text/*,.md,.csv,.tsv,.json,.xlsx,.xls"
            className="hidden"
            onChange={(event) => {
              void onPickFiles(event.target.files)
              event.target.value = ""
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton size="icon-sm" variant="ghost" aria-label="More options" />
              }
            >
              <PlusIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
                  <PaperclipIcon />
                  Add photos &amp; files
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuCheckboxItem
                  checked={settings.webSearch}
                  onCheckedChange={(checked) => update({ webSearch: Boolean(checked) })}
                >
                  <GlobeIcon />
                  Web search
                </DropdownMenuCheckboxItem>
                {config.autoApproveAllowed && (
                  <DropdownMenuCheckboxItem
                    checked={settings.autoApprove}
                    onCheckedChange={(checked) => update({ autoApprove: Boolean(checked) })}
                  >
                    <ZapIcon />
                    Run code without asking
                  </DropdownMenuCheckboxItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={<InputGroupButton size="xs" variant="ghost" className="min-w-0" />}
            >
              <span className="hidden text-muted-foreground @xl:inline">{provider?.name}</span>
              <span className="hidden text-muted-foreground/50 @xl:inline">/</span>
              <span className="max-w-36 truncate">{model?.name ?? settings.model}</span>
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Provider</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={settings.provider}
                  onValueChange={(value) => update({ provider: value as ProviderId })}
                >
                  {config.providers.map((p) => (
                    <DropdownMenuRadioItem key={p.id} value={p.id} disabled={!p.configured}>
                      <span>{p.name}</span>
                      {!p.configured && (
                        <span className="ml-auto text-xs text-muted-foreground">no key</span>
                      )}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Model</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={settings.model}
                  onValueChange={(value) => update({ model: String(value) })}
                >
                  {config.models.map((m) => (
                    <DropdownMenuRadioItem
                      key={m.id}
                      value={m.id}
                      disabled={!m.providers.includes(settings.provider)}
                    >
                      <span className="truncate">{m.name}</span>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {formatTokens(m.contextWindow)}
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={<InputGroupButton size="xs" variant="ghost" aria-label="Thinking effort" />}
            >
              <BrainIcon className={effort === "off" ? "text-muted-foreground/60" : undefined} />
              <span className="hidden @md:inline">{EFFORTS[effort].label}</span>
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Thinking effort</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={effort}
                  onValueChange={(value) => update({ effort: value as Effort })}
                >
                  {efforts.map((id) => (
                    <DropdownMenuRadioItem key={id} value={id}>
                      <span className="flex flex-col">
                        <span>{EFFORTS[id].label}</span>
                        <span className="text-xs text-muted-foreground">{EFFORTS[id].hint}</span>
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          {settings.webSearch && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <InputGroupButton
                    size="icon-sm"
                    variant="secondary"
                    aria-label="Turn off web search"
                    onClick={() => update({ webSearch: false })}
                  />
                }
              >
                <GlobeIcon />
              </TooltipTrigger>
              <TooltipContent>Web search on. Click to turn off</TooltipContent>
            </Tooltip>
          )}
          {autoApprove && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <InputGroupButton
                    size="icon-sm"
                    variant="secondary"
                    aria-label="Ask before running code"
                    onClick={() => update({ autoApprove: false })}
                  />
                }
              >
                <ZapIcon />
              </TooltipTrigger>
              <TooltipContent>Code runs without asking. Click to ask first</TooltipContent>
            </Tooltip>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {busy && hasDraft ? (
              <span className="hidden items-center gap-2 pr-1 text-xs text-muted-foreground @xl:flex">
                <span className="flex items-center gap-1">
                  Queue <Kbd>↵</Kbd>
                </span>
                <span className="flex items-center gap-1">
                  Steer
                  <KbdGroup>
                    <Kbd>{mod}</Kbd>
                    <Kbd>↵</Kbd>
                  </KbdGroup>
                </span>
              </span>
            ) : (
              <ContextUsage metadata={metadata} modelName={model?.name} />
            )}
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-sm"
              className="rounded-full aria-disabled:pointer-events-none aria-disabled:opacity-50"
              // aria-disabled, not disabled: InputGroup fades the whole
              // field when any control in it is disabled. onSubmit ignores
              // the click when there is nothing to send.
              aria-disabled={!busy && !canSend}
              aria-label={busy ? (hasDraft ? "Queue" : "Stop") : "Send"}
            >
              {busy && !hasDraft ? <SquareIcon className="fill-current" /> : <ArrowUpIcon />}
            </InputGroupButton>
          </div>
        </InputGroupAddon>
      </InputGroup>
    </form>
  )
}
