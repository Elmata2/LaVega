import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { forgetThreads } from "./portfolioAgents.js";

/* One Chat per thread for the page's lifetime, so a reply keeps streaming when
 * the reader navigates away and back.
 *
 * These live here rather than in `portfolioAgents` so the entry chunk never
 * imports the AI SDK: only the lazily loaded agent view does. `portfolioAgents`
 * keeps the thread ids because those are plain strings the Overview also uses. */
const portfolioChats = new Map<string, Chat<UIMessage>>();

export function forgetThread(threadId: string) {
  portfolioChats.delete(threadId);
}

export function portfolioChat(
  agentId: string,
  threadId: string,
  messages?: UIMessage[],
): Chat<UIMessage> {
  let chat = portfolioChats.get(threadId);
  if (!chat) {
    chat = new Chat({
      id: threadId,
      messages,
      transport: new DefaultChatTransport({
        api: "/api/agents/portfolio/conversation",
        body: { agentId },
      }),
    });
    portfolioChats.set(threadId, chat);
  }
  return chat;
}

export function forgetPortfolioChats() {
  portfolioChats.clear();
  forgetThreads();
}
