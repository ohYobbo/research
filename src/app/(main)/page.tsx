import { ChatView } from "@/components/layout/chat-view";

/** 首页 = 新会话（Hero 空态）。会话产生后由 ChatView 把 URL 升级为 /c/{id}。 */
export default function NewChatPage() {
  return <ChatView />;
}
