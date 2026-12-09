import { HarnessApp } from "@/components/harness/harness-app"

export default async function ChatPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  return <HarnessApp initialChatId={id} />
}
