// One chat state, one run. The renderer mirrors this; it does not decide it.
import { randomUUID } from "node:crypto";
import {
  CONTEXT_WINDOW_TOKENS,
  meterFrom,
  meterTokens,
  remainingPercent,
} from "../../../shared/context.js";
import { busyRepoMessage, type Message } from "../../../shared/ipc.js";
import { PROVIDER_CAPABILITIES, PROVIDERS, unavailableProviderMessage } from "../../../shared/providers.js";
import { EMPTY_CHAT } from "../../store/settings-store.js";
import { Cancelled } from "../agent/errors.js";
import { buildPrompt, selectSeed } from "../prompts/prompt.js";
import { keepChat } from "./chat-file.js";
import { createContextMeter } from "./context-meter.js";
import { createQuestionBroker } from "./question-broker.js";
import { createRunEvents } from "./run-events.js";
import { createSessionCore } from "./session-core.js";
import { SessionError, asSessionError, errorText } from "./session-error.js";
import type {
  RepoSession,
  RepoSessionOptions,
  RunRecord,
  RunSettlement,
} from "./session-types.js";

export function createRepoSession(options: RepoSessionOptions): RepoSession {
  const core = createSessionCore(options);
  const {
    live,
    repoName,
    repoPath,
    emit,
    emitState,
    refreshIdle,
    readChat,
    writeChat,
    repoGone,
    setupDone,
  } = core;
  const { store, agents, files } = options;
  const waiters = new Map<string, (result: RunSettlement) => void>();
  const broker = createQuestionBroker(core);
  const meter = createContextMeter(core);
  const events = createRunEvents(core, {
    settle,
    closePending: broker.closePending,
    meter,
  });

  async function reset(): Promise<void> {
    if (live.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    if (repoGone())
      throw new SessionError("not_ready", "That folder is missing.", false);
    broker.closePending();
    await agents.dispose();
    try {
      writeChat(EMPTY_CHAT);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    refreshIdle();
    emitState();
  }

  function history(): { messages: Message[]; contextTokens: number | null; contextWindow: number | null } {
    const chat = readChat();
    return { messages: chat.messages, contextTokens: chat.contextTokens, contextWindow: chat.contextWindow ?? null };
  }

  function stateValue() {
    refreshIdle();
    const instructions = files.seenDirty(repoPath) !== 0;
    const question = broker.pendingQuestion();
    const body =
      question === null
        ? { state: live.state, instructionsPending: instructions }
        : {
            state: live.state,
            instructionsPending: instructions,
            pendingQuestion: question,
          };
    if (
      live.run &&
      (live.state === "streaming" ||
        live.state === "stopping" ||
        live.state === "awaitingAnswer")
    )
      return { ...body, runId: live.run.id };
    return body;
  }

  async function send(text: string, chosen?: string | null): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
  }> {
    const provider = options.provider;
    if (!PROVIDERS[provider].available) {
      throw new SessionError("agent_error", unavailableProviderMessage(provider), false);
    }
    refreshIdle();
    if (isBusy()) {
      throw new SessionError("conflict", busyRepoMessage(repoName), false);
    }
    const current = store.view();
    const key = store.readKey(provider);
    const model = current.models[provider];
    if (current.folderMissing) {
      live.state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "That folder is missing.", false);
    }
    if (current.folder === null || model === null || key === null) {
      live.state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "Finish setup first", false);
    }
    if (current.mode === "plan" && !PROVIDER_CAPABILITIES[provider].planMode) {
      throw new SessionError(
        "conflict",
        `${PROVIDERS[provider].label} has no Plan mode. Switch to Agent mode.`,
        false,
      );
    }
    if (repoGone()) {
      live.state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "That folder is missing.", false);
    }

    agents.prepare();
    const prior = readChat();
    if (prior.provider !== null && prior.provider !== provider) {
      throw new SessionError(
        "conflict",
        `This chat belongs to ${PROVIDERS[prior.provider].label}. Start a new chat to use ${PROVIDERS[provider].label}.`,
        false,
      );
    }
    const seed = selectSeed(prior.messages);
    const seenInstructions = files.seenDirty(repoPath);
    const fresh = seenInstructions !== 0;
    const now = new Date().toISOString();
    const userMessage: Message = {
      id: randomUUID(),
      role: "user",
      text,
      at: now,
    };
    const agentMessage: Message = {
      id: randomUUID(),
      role: "agent",
      text: "",
      at: now,
      status: "interrupted",
    };
    // prompt() throws when the agent was deleted. Call it before the chat file is written so a failed send leaves the file as it was.
    // The text sent below is built again after ensure, because the seed depends on `restored`.
    if (options.agent) options.agent.prompt(text, fresh ? seed : null);
    writeChat(
      keepChat(prior, {
        messages: [...prior.messages, userMessage, agentMessage],
        provider,
        ...(chosen === undefined ? {} : { model: chosen }),
      }),
    );

    const nextGeneration = ++live.generation;
    const run: RunRecord = {
      id: randomUUID(),
      agentMessageId: agentMessage.id,
      generation: nextGeneration,
      settled: false,
      abandoned: false,
      text: "",
      toolOffsets: new Map(),
      meter: meterFrom(prior.contextTokens),
      contextWindow: prior.contextWindow ?? CONTEXT_WINDOW_TOKENS,
      persisted: prior.contextTokens,
      shownPercent: remainingPercent(prior.contextTokens, prior.contextWindow),
    };
    live.run = run;
    live.state = "streaming";
    emitState();

    const ids = {
      runId: run.id,
      userMessageId: userMessage.id,
      agentMessageId: agentMessage.id,
    };
    try {
      const own = chosen === undefined ? (prior.model ?? null) : chosen;
      const modelId = await resolveModel(key, model, own);
      // Stopped while the models were listed. A newer send may have opened the agent, and ensure would replace it.
      if (isStale(nextGeneration)) return { ...ids, restored: false };
      const mode = options.agent?.mode ?? current.mode;
      const ensured = await agents.ensure({
        apiKey: key,
        modelId,
        cwd: repoPath,
        ...(options.dirs === undefined ? {} : { dirs: options.dirs }),
        agentId: fresh ? null : prior.agentId,
        fresh,
        mode,
      });
      if (isStale(nextGeneration)) return { ...ids, restored: false };
      if (ensured.agentId !== prior.agentId) {
        const latest = readChat();
        writeChat(keepChat(latest, { agentId: ensured.agentId }));
      }
      if (fresh) files.clearDirty(repoPath, seenInstructions);
      const seedMessages = fresh || ensured.restored ? seed : null;
      const prompt = options.agent
        ? options.agent.prompt(text, seedMessages)
        : buildPrompt(text, seedMessages, options.shared?.(text) ?? [], provider);
      await agents.beginSend({
        apiKey: key,
        modelId,
        mode,
        prompt,
        onEvent: (event) => events.handleStream(nextGeneration, event),
        onSide: (event) => events.handleSide(nextGeneration, event),
      });
      if (isStale(nextGeneration)) return { ...ids, restored: false };
      return { ...ids, restored: ensured.restored };
    } catch (error) {
      if (error instanceof Cancelled || isStale(nextGeneration)) {
        settle(nextGeneration, "stopped");
        return { ...ids, restored: false };
      }
      const failure = asSessionError(error);
      settle(nextGeneration, "error", failure);
      throw failure;
    }
  }

  /** The chat's own model, then the custom agent's, then the Setup model. An id the agent does not list is skipped. */
  async function resolveModel(
    apiKey: string,
    globalModel: string,
    own: string | null,
  ): Promise<string> {
    const wanted = [own, options.agent?.model() ?? null].filter(
      (id): id is string => id !== null,
    );
    if (wanted.length === 0 || wanted[0] === globalModel) return globalModel;
    // listModels caches the catalog on this chat's agent service, so only the first send lists models.
    try {
      const listed = await agents.listModels(apiKey);
      return (
        wanted.find((id) => id === globalModel || listed.some((item) => item.id === id)) ??
        globalModel
      );
    } catch {
      // The lookup failed (offline, bad key). The send itself reports a real auth error.
      return globalModel;
    }
  }

  async function stop(): Promise<void> {
    if (live.state === "stopping") return;
    const run = live.run;
    if (
      (live.state !== "streaming" && live.state !== "awaitingAnswer") ||
      run === null
    ) {
      throw new SessionError("not_ready", "Nothing is running", false);
    }
    const current = run.generation;
    live.state = "stopping";
    run.abandoned = true;
    emitState();
    broker.closePending();
    await agents.cancel();
    settle(current, "stopped");
  }

  function settle(
    current: number,
    kind: "end" | "stopped" | "error",
    failure?: SessionError,
  ): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    run.settled = true;
    if (!repoGone()) {
      const chat = readChat();
      const messages = chat.messages.map((message): Message => {
        if (message.id !== run.agentMessageId || message.role !== "agent")
          return message;
        const status =
          kind === "end" ? "done" : kind === "stopped" ? "stopped" : "error";
        return {
          id: message.id,
          role: "agent",
          text: run.text,
          at: message.at,
          status,
        };
      });
      // A stopped or failed reply never gets a usage report. Keep the live estimate so the history reload does not refill the glass.
      const estimate = meterTokens(run.meter);
      const keepEstimate = estimate !== null && estimate !== run.persisted;
      writeChat(
        keepChat(
          chat,
          keepEstimate ? { messages, contextTokens: estimate } : { messages },
        ),
      );
      if (keepEstimate) run.persisted = estimate;
    }
    if (kind === "error" && failure) {
      emit({
        type: "chat.error",
        runId: run.id,
        code: failure.code,
        message: failure.message,
        retryable: failure.retryable,
      });
      if (failure.code === "auth") void agents.dispose();
    } else {
      emit({
        type: "chat.done",
        runId: run.id,
        messageId: run.agentMessageId,
        stopReason: kind === "stopped" ? "stopped" : "end",
      });
    }
    const outcome: RunSettlement = {
      status: kind === "end" ? "done" : kind,
      text: run.text,
      ...(failure !== undefined ? { message: failure.message } : {}),
    };
    run.outcome = outcome;
    finishWait(run.id, outcome);
    live.state = setupDone() ? "ready" : "needsSetup";
    emitState();
  }

  function isStale(current: number): boolean {
    const run = live.run;
    return (
      run === null || run.generation !== current || run.settled || run.abandoned
    );
  }

  function isBusy(): boolean {
    return (
      live.state === "streaming" ||
      live.state === "stopping" ||
      live.state === "awaitingAnswer"
    );
  }

  function finishWait(runId: string, result: RunSettlement): void {
    const waiter = waiters.get(runId);
    if (waiter === undefined) return;
    waiters.delete(runId);
    waiter(result);
  }

  function whenSettled(runId: string): Promise<RunSettlement> {
    const run = live.run;
    if (run !== null && run.id === runId && run.outcome !== undefined)
      return Promise.resolve(run.outcome);
    return new Promise((resolve) => {
      waiters.set(runId, resolve);
    });
  }

  async function dispose(): Promise<void> {
    const run = live.run;
    if (run && !run.settled) {
      run.abandoned = true;
      run.settled = true;
      const outcome: RunSettlement = { status: "stopped", text: run.text };
      run.outcome = outcome;
      finishWait(run.id, outcome);
    }
    broker.closePending();
    await agents.dispose();
  }

  async function shutdown(): Promise<void> {
    if (live.shuttingDown) return;
    live.shuttingDown = true;
    await dispose();
  }

  return {
    path: () => repoPath,
    provider: () => options.provider,
    isBusy,
    reset,
    send,
    stop,
    ask: broker.ask,
    answer: broker.answer,
    skip: broker.skip,
    history,
    state: stateValue,
    dispose,
    shutdown,
    whenSettled,
    lastTool: () => live.lastRunningTool,
  };
}
