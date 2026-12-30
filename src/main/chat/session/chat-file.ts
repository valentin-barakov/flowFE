// Small pure helpers on the chat file. The only place that decides which ChatFile fields survive an update.
import type { Message } from "../../../shared/ipc.js";
import type { ProviderId } from "../../../shared/providers.js";
import type { ChatFile } from "../../store/settings-store.js";

export function keepChat(
  chat: ChatFile,
  patch: {
    agentId?: string | null;
    messages?: Message[];
    contextTokens?: number | null;
    contextWindow?: number;
    /** Null removes the chat's own model. */
    model?: string | null;
    provider?: ProviderId | null;
  },
): ChatFile {
  const contextWindow = patch.contextWindow ?? chat.contextWindow;
  const model = patch.model === undefined ? chat.model : (patch.model ?? undefined);
  return {
    agentId: patch.agentId !== undefined ? patch.agentId : chat.agentId,
    messages: patch.messages !== undefined ? patch.messages : chat.messages,
    contextTokens:
      patch.contextTokens !== undefined
        ? patch.contextTokens
        : chat.contextTokens,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(model === undefined ? {} : { model }),
    provider: patch.provider !== undefined ? patch.provider : chat.provider,
  };
}

export function insertBefore(
  messages: Message[],
  agentMessageId: string,
  message: Message,
): Message[] {
  const next = [...messages];
  const index = next.findIndex((item) => item.id === agentMessageId);
  if (index === -1) next.push(message);
  else next.splice(index, 0, message);
  return next;
}

export function insertTool(
  messages: Message[],
  agentMessageId: string,
  tool: Message,
): Message[] {
  return insertBefore(messages, agentMessageId, tool);
}
