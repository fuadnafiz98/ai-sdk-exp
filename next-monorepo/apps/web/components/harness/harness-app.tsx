"use client"

import * as React from "react"
import {
  MessageSquareIcon,
  ServerCrashIcon,
  SquarePenIcon,
  SquareTerminalIcon,
  Trash2Icon,
} from "lucide-react"

import { ChatSession } from "@/components/harness/chat-session"
import { api, newChatId } from "@/lib/api"
import type {
  AppConfig,
  ChatSummary,
  HarnessMessage,
  Settings,
} from "@/lib/types"
import { Button } from "@workspace/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@workspace/ui/components/empty"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@workspace/ui/components/sidebar"
import { Spinner } from "@workspace/ui/components/spinner"

const SETTINGS_KEY = "harness-settings"

function initialSettings(config: AppConfig): Settings {
  const fallback: Settings = {
    model: config.defaultModel,
    provider: config.defaultProvider,
    effort: "medium",
    webSearch: false,
    autoApprove: false,
  }
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null")
    return saved ? { ...fallback, ...saved } : fallback
  } catch {
    return fallback
  }
}

type Active = { id: string; messages: HarnessMessage[] }

export function HarnessApp({ initialChatId }: { initialChatId?: string }) {
  const [config, setConfig] = React.useState<AppConfig | null>(null)
  const [settings, setSettings] = React.useState<Settings | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [chats, setChats] = React.useState<ChatSummary[]>([])
  const [active, setActive] = React.useState<Active | null>(null)
  const [query, setQuery] = React.useState("")
  const [busyChat, setBusyChat] = React.useState<string | null>(null)
  const shown = chats.filter((chat) =>
    chat.title.toLowerCase().includes(query.trim().toLowerCase())
  )

  const refreshChats = React.useCallback(() => {
    api.chats().then(setChats).catch(() => {})
  }, [])

  const openChat = React.useCallback(async (id: string) => {
    try {
      const chat = await api.chat(id)
      setActive({ id, messages: chat.messages })
    } catch {
      setActive({ id, messages: [] })
    }
  }, [])

  React.useEffect(() => {
    api
      .config()
      .then((loaded) => {
        setConfig(loaded)
        setSettings(initialSettings(loaded))
      })
      .catch((error: Error) => setLoadError(error.message))
    refreshChats()
    if (initialChatId) {
      void openChat(initialChatId)
    } else {
      setActive({ id: newChatId(), messages: [] })
    }
  }, [initialChatId, openChat, refreshChats])

  const updateSettings = (next: Settings) => {
    setSettings(next)
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
  }

  const selectChat = (id: string) => {
    window.history.pushState(null, "", `/chat/${id}`)
    void openChat(id)
  }

  const startChat = () => {
    window.history.pushState(null, "", "/")
    setActive({ id: newChatId(), messages: [] })
  }

  const removeChat = async (id: string) => {
    await api.deleteChat(id).catch(() => {})
    refreshChats()
    if (active?.id === id) startChat()
  }

  const onSaved = (id: string) => {
    if (window.location.pathname !== `/chat/${id}`) {
      window.history.replaceState(null, "", `/chat/${id}`)
    }
    refreshChats()
  }

  if (loadError) {
    return (
      <Empty className="h-svh">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ServerCrashIcon />
          </EmptyMedia>
          <EmptyTitle>Can&apos;t reach the agent backend</EmptyTitle>
          <EmptyDescription>
            {loadError}. Run <code>npm run dev</code> from the monorepo root
            to start both apps.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  if (!config || !settings || !active) {
    return (
      <div className="flex h-svh items-center justify-center">
        <Spinner />
      </div>
    )
  }

  return (
    <SidebarProvider className="h-svh">
      <Sidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={startChat}>
                <SquareTerminalIcon />
                <span className="font-semibold">Harness</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          <SidebarInput
            type="search"
            placeholder="Search chats"
            aria-label="Search chats"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={startChat}>
                <SquarePenIcon />
                <span>New chat</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Chats</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {shown.length === 0 && (
                  <SidebarMenuItem>
                    <SidebarMenuButton disabled>
                      <span>{query ? "No matching chats" : "Your chats will appear here."}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {shown.map((chat) => (
                  <SidebarMenuItem key={chat.id}>
                    <SidebarMenuButton
                      isActive={chat.id === active.id}
                      aria-current={chat.id === active.id ? "page" : undefined}
                      onClick={() => selectChat(chat.id)}
                    >
                      {chat.id === busyChat ? <Spinner /> : <MessageSquareIcon />}
                      <span>{chat.title}</span>
                    </SidebarMenuButton>
                    <SidebarMenuAction
                      showOnHover
                      aria-label={`Delete ${chat.title}`}
                      onClick={() => void removeChat(chat.id)}
                    >
                      <Trash2Icon />
                    </SidebarMenuAction>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <SidebarInset className="min-h-0 min-w-0">
        <ChatSession
          key={active.id}
          chatId={active.id}
          initialMessages={active.messages}
          config={config}
          settings={settings}
          onSettingsChange={updateSettings}
          onSaved={onSaved}
          onBusyChange={(busy) => setBusyChat(busy ? active.id : null)}
        />
      </SidebarInset>
    </SidebarProvider>
  )
}
