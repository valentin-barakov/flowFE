// Turns the run's token meter into the glass: a live percent, and the count saved in the chat file.
import { meterTokens, remainingPercent } from "../../../shared/context.js";
import { keepChat } from "./chat-file.js";
import type { SessionCore } from "./session-core.js";

export function createContextMeter(core: SessionCore) {
  const { live, emit, readChat, writeChat, repoGone } = core;

  function publishContext(current: number, persist: boolean): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    const inputTokens = meterTokens(run.meter);
    const percent = remainingPercent(inputTokens, run.contextWindow);
    if (!persist || inputTokens === run.persisted) {
      if (percent === run.shownPercent) return;
      run.shownPercent = percent;
      if (repoGone()) return;
      emit({ type: "chat.context", runId: run.id, inputTokens, contextWindow: run.contextWindow });
      return;
    }
    run.persisted = inputTokens;
    run.shownPercent = percent;
    saveContext(current, inputTokens);
  }

  function saveContext(current: number, inputTokens: number | null): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    if (repoGone()) return;
    const chat = readChat();
    writeChat(keepChat(chat, { contextTokens: inputTokens }));
    emit({ type: "chat.context", runId: run.id, inputTokens, contextWindow: run.contextWindow });
  }

  /** The run reported the window of its model. Saved, and the glass is drawn again even when the count did not move. */
  function setWindow(current: number, tokens: number): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    if (!Number.isInteger(tokens) || tokens <= 0 || tokens === run.contextWindow) return;
    if (repoGone()) return;
    run.contextWindow = tokens;
    run.shownPercent = remainingPercent(meterTokens(run.meter), tokens);
    writeChat(keepChat(readChat(), { contextWindow: tokens }));
    emit({ type: "chat.context", runId: run.id, inputTokens: meterTokens(run.meter), contextWindow: tokens });
  }

  return { publishContext, setWindow };
}
