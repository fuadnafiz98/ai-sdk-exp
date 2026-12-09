import type {
  AppConfig,
  ChatSummary,
  HarnessMessage,
  TreeEntry,
  WorkspaceFile,
} from "@/lib/types"

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.detail ?? `${response.status} ${response.statusText}`)
  }
  return response.json() as Promise<T>
}

export const api = {
  config: () => request<AppConfig>("/api/config"),
  chats: () => request<ChatSummary[]>("/api/chats"),
  chat: (id: string) =>
    request<ChatSummary & { messages: HarnessMessage[] }>(`/api/chats/${id}`),
  saveChat: (id: string, messages: HarnessMessage[]) =>
    request(`/api/chats/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages }),
    }),
  deleteChat: (id: string) =>
    request(`/api/chats/${id}`, { method: "DELETE" }),
  files: (id: string) => request<WorkspaceFile[]>(`/api/chats/${id}/files`),
  tree: (id: string) => request<TreeEntry[]>(`/api/chats/${id}/tree`),
  fileText: async (id: string, path: string) => {
    const response = await fetch(fileUrl(id, path), { cache: "no-store" })
    if (!response.ok) {
      throw new Error(`Could not load ${path}`)
    }
    return response.text()
  },
}

export function fileUrl(chatId: string, path: string, download = false) {
  const encoded = path.split("/").map(encodeURIComponent).join("/")
  return `/api/chats/${chatId}/files/${encoded}${download ? "?download=1" : ""}`
}

export function newChatId() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 20)
}
