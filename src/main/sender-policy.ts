// Which window may call which command. No Electron import, so a check can run it.
import type { CommandChannel } from "../shared/ipc.js";

/** The only commands the markdown preview window may call. */
export const PREVIEW_CHANNELS: ReadonlySet<CommandChannel> = new Set<CommandChannel>([
  "flow:markdown.read",
  "flow:settings.get",
]);

export type SenderIds = {
  /** The main window exists. */
  window: boolean;
  mainId: number;
  /** -1 when no preview window is open. */
  previewId: number;
};

export function senderAllowed(channel: CommandChannel, senderId: number, ids: SenderIds): boolean {
  if (!ids.window) return false;
  if (senderId === ids.mainId) return true;
  return ids.previewId !== -1 && senderId === ids.previewId && PREVIEW_CHANNELS.has(channel);
}
