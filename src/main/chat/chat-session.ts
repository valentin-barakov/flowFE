// One chat state, one run. The renderer mirrors this; it does not decide it.
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import {
  applyPrompt,
  applyTokenDelta,
  meterFrom,
  meterTokens,
  remainingPercent,
  type ContextMeter,
} from "../../shared/context.js";
import { busyRepoMessage, type AgentMode, type Answers, type ChatStateName, type FlowEvent, type Message, type PendingQuestion, type SideRole } from "../../shared/ipc.js";
import { mergeSubagent } from "../../shared/task.js";
import {
  QUESTION_BUSY,
  QUESTION_CANCELLED,
  QuestionRejected,
  answerJson,
  checkAnswers,
  skipJson,
  type AskRequest,
  type Question,
} from "../../shared/questions.js";
import { AgentCallError, Cancelled, debugContext, type AgentService, type AgentStreamEvent, type SideUpdate } from "./agent-service.js";
import { buildPrompt, selectSeed, type SeedMessage } from "./prompt.js";
import type { RulesSkills } from "../instructions/rules-skills-service.js";
import type { AuditLog } from "../store/audit-log.js";
import type { ChatFile, SettingsStore } from "../store/settings-store.js";

export class SessionError extends Error {
  readonly code: "not_ready" | "conflict" | "auth" | "agent_error" | "io_error" | "not_found" | "invalid_input";
  readonly retryable: boolean;

  constructor(code: SessionError["code"], message: string, retryable: boolean) {
    super(message);
    this.name = "SessionError";
    this.code = code;
    this.retryable = retryable;
  }
}

type Pending = {
  questionId: string;
  title?: string;
  questions: Question[];
  /** SDK tool call id, kept with the question for logs. */
  toolCallId?: string;
  resolve: (result: string) => void;
  reject: (error: QuestionRejected) => void;
};

export type RunSettlement = {
  status: "done" | "stopped" | "error";
  text: string;
  /** Set when status is "error": the message settle already reported. */
  message?: string;
};

type RunRecord = {
  id: string;
  agentMessageId: string;
  generation: number;
  settled: boolean;
  abandoned: boolean;
  text: string;
  /** Length of `text` when each tool call first appeared, keyed by tool call id. */
  toolOffsets: Map<string, number>;
  /** One entry per call and phase already written to the audit log. */
  audited: Set<string>;
  /** Prompt size plus tokens streamed since that prompt. */
  meter: ContextMeter;
  /** Last count written to the chat file. */
  persisted: number | null;
  /** Last percent sent to the glass, so token chunks only repaint when it changes. */
  shownPercent: number;
  outcome?: RunSettlement;
};

export type AgentBinding = {
  /** The `agc_` or `bld_` id. It names the chat file. */
  chatId: string;
  /** Forces the agent mode for this chat. Absent means the app's mode. */
  mode?: AgentMode;
  /** Builds the full prompt. Throws SessionError("not_found") when the agent was deleted. */
  prompt(text: string, seed: readonly SeedMessage[] | null): string;
  /** The agent's own model id, or null for "use the global model". Throws SessionError("not_found") when the agent was deleted. */
  model(): string | null;
};

export type RepoSessionOptions = {
  repoName: string;
  repoPath: string;
  store: SettingsStore;
  agents: AgentService;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  agent?: AgentBinding;
  /** Extra prompt lines for a repo chat: the workspace folder's skills and rules. Called on every send. */
  shared?: () => readonly string[];
  /** Where every tool call is recorded. Absent in checks that do not need it. */
  audit?: Pick<AuditLog, "record">;
  /** Called when a run stops, ends, or is disposed. It kills the commands this chat started. */
  halt?: () => void;
};

/** `FlowEvent` already requires `repo`. Call sites build the rest; the session wrapper sets it. */
type OmitKey<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type EventWithoutRepo = OmitKey<FlowEvent, "repo">;

export type RepoSession = {
  path(): string;
  isBusy(): boolean;
  reset(): Promise<void>;
  send(text: string): Promise<{ runId: string; userMessageId: string; agentMessageId: string; restored: boolean }>;
  stop(): Promise<void>;
  ask(request: AskRequest): Promise<string>;
  answer(questionId: string, answers: Answers): void;
  skip(questionId: string): void;
  history(): { messages: Message[]; contextTokens: number | null };
  state(): { state: ChatStateName; runId?: string; instructionsPending: boolean; pendingQuestion?: PendingQuestion };
  dispose(): Promise<void>;
  shutdown(): Promise<void>;
  whenSettled(runId: string): Promise<RunSettlement>;
};

export function createRepoSession(options: RepoSessionOptions): RepoSession {
  const { repoName, repoPath, store, agents, files } = options;
  const chatId = options.agent?.chatId;
  const readChat = (): ChatFile => store.readChat(repoPath, chatId);
  const writeChat = (chat: ChatFile): void => {
    store.writeChat(repoPath, chat, chatId);
  };
  const emit = (event: EventWithoutRepo): void => {
    options.emit({ ...event, repo: repoName } as FlowEvent);
  };
  let state: ChatStateName = store.view().setupComplete ? "ready" : "needsSetup";
  let run: RunRecord | null = null;
  let sideText = "";
  let sideOffsets = new Map<string, number>();
  let sideRunId: string | null = null;
  let sideRole: SideRole | null = null;
  let pending: Pending | null = null;
  const waiters = new Map<string, (result: RunSettlement) => void>();
  let generation = 0;
  let shuttingDown = false;

  function emitState(): void {
    emit({ type: "chat.state", runId: run?.id ?? "session", state });
  }

  function refreshIdle(): void {
    if (state === "streaming" || state === "stopping" || state === "awaitingAnswer") return;
    state = store.view().setupComplete ? "ready" : "needsSetup";
  }

  async function reset(): Promise<void> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
    if (repoGone()) throw new SessionError("not_ready", "That folder is missing.", false);
    closePending();
    await agents.dispose();
    try {
      writeChat({ agentId: null, messages: [], contextTokens: null });
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    refreshIdle();
    emitState();
  }

  function history(): { messages: Message[]; contextTokens: number | null } {
    const chat = readChat();
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function instructionsPending(): boolean {
    return files.seenDirty(repoPath) !== 0;
  }

  function stateValue(): { state: ChatStateName; runId?: string; instructionsPending: boolean; pendingQuestion?: PendingQuestion } {
    refreshIdle();
    const instructions = instructionsPending();
    const question = pending === null ? null : publicQuestion(pending);
    const body = question === null ? { state, instructionsPending: instructions } : { state, instructionsPending: instructions, pendingQuestion: question };
    if (run && (state === "streaming" || state === "stopping" || state === "awaitingAnswer")) return { ...body, runId: run.id };
    return body;
  }

  async function send(text: string): Promise<{ runId: string; userMessageId: string; agentMessageId: string; restored: boolean }> {
    refreshIdle();
    if (isBusy()) {
      throw new SessionError("conflict", busyRepoMessage(repoName), false);
    }
    const current = store.view();
    const key = store.readKey();
    if (current.folderMissing) {
      state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "That folder is missing.", false);
    }
    if (!current.setupComplete || current.folder === null || current.model === null || key === null) {
      state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "Finish setup first", false);
    }
    if (repoGone()) {
      state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "That folder is missing.", false);
    }

    agents.prepare();
    const prior = readChat();
    const seed = selectSeed(prior.messages);
    const seenInstructions = files.seenDirty(repoPath);
    const fresh = seenInstructions !== 0;
    const now = new Date().toISOString();
    const userMessage: Message = { id: randomUUID(), role: "user", text, at: now };
    const agentMessage: Message = { id: randomUUID(), role: "agent", text: "", at: now, status: "interrupted" };
    // prompt() throws when the agent was deleted. Call it before the chat file is written so a failed send leaves the file as it was.
    // The text sent below is built again after ensure, because the seed depends on `restored`.
    if (options.agent) options.agent.prompt(text, fresh ? seed : null);
    writeChat(keepChat(prior, { messages: [...prior.messages, userMessage, agentMessage] }));

    const nextGeneration = ++generation;
    run = {
      id: randomUUID(),
      agentMessageId: agentMessage.id,
      generation: nextGeneration,
      settled: false,
      abandoned: false,
      text: "",
      toolOffsets: new Map(),
      audited: new Set(),
      meter: meterFrom(prior.contextTokens),
      persisted: prior.contextTokens,
      shownPercent: remainingPercent(prior.contextTokens),
    };
    state = "streaming";
    emitState();

    const ids = { runId: run.id, userMessageId: userMessage.id, agentMessageId: agentMessage.id };
    try {
      const modelId = await resolveModel(key, current.model);
      const mode = options.agent?.mode ?? current.mode;
      const ensured = await agents.ensure({
        apiKey: key,
        modelId,
        cwd: repoPath,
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
        : buildPrompt(text, seedMessages, options.shared?.() ?? []);
      await agents.beginSend({
        apiKey: key,
        modelId,
        mode,
        prompt,
        onEvent: (event) => handleStream(nextGeneration, event),
        onSide: (event) => handleSide(nextGeneration, event),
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

  async function resolveModel(apiKey: string, globalModel: string): Promise<string> {
    const wanted = options.agent?.model() ?? null;
    if (wanted === null || wanted === globalModel) return globalModel;
    // listModels caches the catalog on this chat's agent service, so only the first send lists models.
    try {
      const listed = await agents.listModels(apiKey);
      return listed.some((item) => item.id === wanted) ? wanted : globalModel;
    } catch {
      // The lookup failed (offline, bad key). The send itself reports a real auth error.
      return globalModel;
    }
  }

  async function stop(): Promise<void> {
    if (state === "stopping") return;
    if ((state !== "streaming" && state !== "awaitingAnswer") || run === null) {
      throw new SessionError("not_ready", "Nothing is running", false);
    }
    const current = run.generation;
    state = "stopping";
    run.abandoned = true;
    emitState();
    closePending();
    halt();
    await agents.cancel();
    settle(current, "stopped");
  }

  function ask(request: AskRequest): Promise<string> {
    if (pending) return Promise.reject(new QuestionRejected("busy", QUESTION_BUSY));
    if (shuttingDown || state !== "streaming" || run === null || run.settled || run.abandoned) {
      return Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
    }
    const currentRun = run;
    const questionId = randomUUID();
    const offset = currentRun.text.length;
    const message: Message = {
      id: questionId,
      role: "question",
      questionId,
      ...(request.title ? { title: request.title } : {}),
      questions: request.questions,
      answers: null,
      skipped: false,
      at: new Date().toISOString(),
      offset,
    };
    try {
      const chat = readChat();
      writeChat(keepChat(chat, { messages: insertBefore(chat.messages, currentRun.agentMessageId, message) }));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error("The question could not be saved"));
    }
    state = "awaitingAnswer";
    return new Promise((resolve, reject) => {
      pending = {
        questionId,
        questions: request.questions,
        resolve,
        reject,
        ...(request.title ? { title: request.title } : {}),
        ...(request.toolCallId ? { toolCallId: request.toolCallId } : {}),
      };
      emitState();
      emit({
        type: "question.asked",
        runId: currentRun.id,
        questionId,
        questions: request.questions,
        offset,
        ...(request.title ? { title: request.title } : {}),
      });
    });
  }

  function answer(questionId: string, answers: Answers): void {
    const current = pending;
    if (current === null || current.questionId !== questionId) throw new SessionError("not_found", "That question is closed", false);
    const checked = checkAnswers(current.questions, answers);
    if (!checked.ok) throw new SessionError("invalid_input", checked.message, false);
    finish(current, "answered", answerJson(checked.value), (message) => ({ ...message, answers: checked.value, skipped: false }));
  }

  function skip(questionId: string): void {
    const current = pending;
    if (current === null || current.questionId !== questionId) throw new SessionError("not_found", "That question is closed", false);
    finish(current, "skipped", skipJson(), (message) => ({ ...message, answers: null, skipped: true }));
  }

  function finish(
    current: Pending,
    reason: "answered" | "skipped",
    result: string,
    patch: (message: Extract<Message, { role: "question" }>) => Message,
  ): void {
    if (run === null) throw new SessionError("not_found", "That question is closed", false);
    if (!repoGone()) {
      const chat = readChat();
      const messages = chat.messages.map((message): Message => {
        if (message.role !== "question" || message.questionId !== current.questionId) return message;
        return patch(message);
      });
      try {
        writeChat(keepChat(chat, { messages }));
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    if (pending !== current) throw new SessionError("not_found", "That question is closed", false);
    pending = null;
    if (state === "awaitingAnswer") state = "streaming";
    emit({ type: "question.closed", runId: run.id, questionId: current.questionId, reason });
    emitState();
    current.resolve(result);
  }

  function closePending(): void {
    const current = pending;
    if (current === null) return;
    pending = null;
    emit({ type: "question.closed", runId: run?.id ?? "session", questionId: current.questionId, reason: "cancelled" });
    current.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
  }

  function halt(): void {
    options.halt?.();
  }

  /** One line when a tool call starts and one when it ends. A repeated update (a subagent's activity) adds none. */
  function audit(event: Extract<AgentStreamEvent, { type: "tool" }>, side: SideRole | null): void {
    if (options.audit === undefined || run === null || event.command === true) return;
    const key = `${side ?? "chat"}:${event.toolCallId}:${event.status === "running" ? "running" : "end"}`;
    if (run.audited.has(key)) return;
    run.audited.add(key);
    options.audit.record({
      chat: repoName,
      tool: event.name,
      summary: event.summary,
      status: event.status,
      ...(side === null ? {} : { side }),
    });
  }

  function handleStream(current: number, event: AgentStreamEvent): void {
    if (run === null || run.generation !== current || run.settled) return;
    if (event.type === "delta") {
      run.text += event.text;
      emit({ type: "chat.delta", runId: run.id, messageId: run.agentMessageId, text: event.text });
      return;
    }
    if (event.type === "tool") {
      audit(event, null);
      let offset = run.toolOffsets.get(event.toolCallId);
      if (offset === undefined) {
        offset = run.text.length;
        run.toolOffsets.set(event.toolCallId, offset);
      }
      emit({
        type: "chat.tool",
        runId: run.id,
        toolCallId: event.toolCallId,
        name: event.name,
        status: event.status,
        summary: event.summary,
        offset,
        ...(event.plan !== undefined ? { plan: event.plan } : {}),
        ...(event.truncated === true ? { truncated: true } : {}),
        ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
      });
      if (event.status !== "running") persistTool(current, event, offset);
      return;
    }
    if (event.type === "usage") {
      if (run === null || run.generation !== current || run.settled) return;
      const before = run.meter;
      run.meter = applyPrompt(run.meter, event.inputTokens, event.calls ?? 1);
      debugContext("usage", { inputTokens: event.inputTokens, calls: event.calls ?? 1, before, after: run.meter });
      publishContext(current, true);
      return;
    }
    if (event.type === "usage-delta") {
      if (run === null || run.generation !== current || run.settled) return;
      const next = applyTokenDelta(run.meter, event.tokens);
      debugContext("usage-delta", { tokens: event.tokens, before: run.meter, after: next });
      if (next === run.meter) return;
      run.meter = next;
      publishContext(current, false);
      return;
    }
    if (event.type === "contextReset") {
      if (run === null || run.generation !== current || run.settled) return;
      run.meter = meterFrom(null);
      publishContext(current, true);
      return;
    }
    if (event.type === "error" || event.type === "done") {
      closePending();
      halt();
      const stopped = run.abandoned || (event.type === "done" && event.stopReason === "stopped");
      if (run.abandoned) {
        settle(current, "stopped");
        return;
      }
      if (event.type === "done") {
        settle(current, stopped ? "stopped" : "end");
        return;
      }
      settle(current, "error", new SessionError(event.code, event.message, event.retryable));
    }
  }

  function handleSide(current: number, event: SideUpdate): void {
    // Ended keeps the runId from started. Stop settles the parent, and a new send can move the generation, before this arrives.
    if (event.type === "ended") {
      const runId = sideRunId;
      sideText = "";
      sideOffsets = new Map();
      sideRunId = null;
      sideRole = null;
      if (runId === null) return;
      emit({
        type: "side.ended",
        runId,
        reason: event.reason,
        ...(event.message !== undefined ? { message: event.message } : {}),
      });
      return;
    }
    if (run === null || run.generation !== current || run.settled) return;
    if (event.type === "started") {
      sideText = "";
      sideOffsets = new Map();
      sideRunId = run.id;
      sideRole = event.role;
      emit({ type: "side.started", runId: run.id, role: event.role });
      return;
    }
    if (event.type === "delta") {
      sideText += event.text;
      emit({ type: "side.delta", runId: run.id, text: event.text });
      return;
    }
    audit(event, sideRole);
    let offset = sideOffsets.get(event.toolCallId);
    if (offset === undefined) {
      offset = sideText.length;
      sideOffsets.set(event.toolCallId, offset);
    }
    emit({
      type: "side.tool",
      runId: run.id,
      toolCallId: event.toolCallId,
      name: event.name,
      status: event.status,
      summary: event.summary,
      offset,
      ...(event.plan !== undefined ? { plan: event.plan } : {}),
      ...(event.truncated === true ? { truncated: true } : {}),
      ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
    });
  }

  function persistTool(current: number, event: Extract<AgentStreamEvent, { type: "tool" }>, offset: number): void {
    if (run === null || run.generation !== current) return;
    const agentMessageId = run.agentMessageId;
    const chat = readChat();
    const status: "ok" | "error" = event.status === "error" ? "error" : "ok";
    const saved = {
      name: event.name,
      summary: event.summary,
      status,
      offset,
      ...(event.plan !== undefined ? { plan: event.plan } : {}),
      ...(event.truncated === true ? { truncated: true } : {}),
      ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
    };
    const existing = chat.messages.some((message) => message.id === event.toolCallId);
    const messages: Message[] = existing
      ? chat.messages.map((message): Message => {
          if (message.id !== event.toolCallId || message.role !== "tool") return message;
          const subagent = mergeSubagent(message.subagent, event.subagent);
          return {
            id: message.id,
            role: "tool",
            at: message.at,
            ...saved,
            summary: event.summary !== "" ? event.summary : message.summary,
            ...(subagent !== undefined ? { subagent } : {}),
          };
        })
      : insertTool(chat.messages, agentMessageId, {
          id: event.toolCallId,
          role: "tool",
          at: new Date().toISOString(),
          ...saved,
        });
    writeChat(keepChat(chat, { messages }));
  }

  function publishContext(current: number, persist: boolean): void {
    if (run === null || run.generation !== current || run.settled) return;
    const inputTokens = meterTokens(run.meter);
    const percent = remainingPercent(inputTokens);
    if (!persist || inputTokens === run.persisted) {
      if (percent === run.shownPercent) return;
      run.shownPercent = percent;
      if (repoGone()) return;
      emit({ type: "chat.context", runId: run.id, inputTokens });
      return;
    }
    run.persisted = inputTokens;
    run.shownPercent = percent;
    saveContext(current, inputTokens);
  }

  function saveContext(current: number, inputTokens: number | null): void {
    if (run === null || run.generation !== current || run.settled) return;
    if (repoGone()) return;
    const chat = readChat();
    writeChat(keepChat(chat, { contextTokens: inputTokens }));
    emit({ type: "chat.context", runId: run.id, inputTokens });
  }

  function settle(current: number, kind: "end" | "stopped" | "error", failure?: SessionError): void {
    if (run === null || run.generation !== current || run.settled) return;
    run.settled = true;
    const currentRun = run;
    if (!repoGone()) {
      const chat = readChat();
      const messages = chat.messages.map((message): Message => {
        if (message.id !== currentRun.agentMessageId || message.role !== "agent") return message;
        const status = kind === "end" ? "done" : kind === "stopped" ? "stopped" : "error";
        return { id: message.id, role: "agent", text: currentRun.text, at: message.at, status };
      });
      // A stopped or failed reply never gets a usage report. Keep the live estimate so the history reload does not refill the glass.
      const estimate = meterTokens(currentRun.meter);
      const keepEstimate = estimate !== null && estimate !== currentRun.persisted;
      writeChat(keepChat(chat, keepEstimate ? { messages, contextTokens: estimate } : { messages }));
      if (keepEstimate) currentRun.persisted = estimate;
    }
    if (kind === "error" && failure) {
      emit({
        type: "chat.error",
        runId: currentRun.id,
        code: failure.code,
        message: failure.message,
        retryable: failure.retryable,
      });
      if (failure.code === "auth") void agents.dispose();
    } else {
      emit({
        type: "chat.done",
        runId: currentRun.id,
        messageId: currentRun.agentMessageId,
        stopReason: kind === "stopped" ? "stopped" : "end",
      });
    }
    const outcome: RunSettlement = {
      status: kind === "end" ? "done" : kind,
      text: currentRun.text,
      ...(failure !== undefined ? { message: failure.message } : {}),
    };
    currentRun.outcome = outcome;
    finishWait(currentRun.id, outcome);
    state = store.view().setupComplete ? "ready" : "needsSetup";
    emitState();
  }

  function isStale(current: number): boolean {
    return run === null || run.generation !== current || run.settled || run.abandoned;
  }

  function isBusy(): boolean {
    return state === "streaming" || state === "stopping" || state === "awaitingAnswer";
  }

  function repoGone(): boolean {
    try {
      return !statSync(repoPath).isDirectory();
    } catch {
      return true;
    }
  }

  function finishWait(runId: string, result: RunSettlement): void {
    const waiter = waiters.get(runId);
    if (waiter === undefined) return;
    waiters.delete(runId);
    waiter(result);
  }

  function whenSettled(runId: string): Promise<RunSettlement> {
    if (run !== null && run.id === runId && run.outcome !== undefined) return Promise.resolve(run.outcome);
    return new Promise((resolve) => {
      waiters.set(runId, resolve);
    });
  }

  async function dispose(): Promise<void> {
    if (run && !run.settled) {
      run.abandoned = true;
      run.settled = true;
      const outcome: RunSettlement = { status: "stopped", text: run.text };
      run.outcome = outcome;
      finishWait(run.id, outcome);
    }
    closePending();
    halt();
    await agents.dispose();
  }

  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    await dispose();
  }

  return {
    path: () => repoPath,
    isBusy,
    reset,
    send,
    stop,
    ask,
    answer,
    skip,
    history,
    state: stateValue,
    dispose,
    shutdown,
    whenSettled,
  };
}

function insertTool(messages: Message[], agentMessageId: string, tool: Message): Message[] {
  return insertBefore(messages, agentMessageId, tool);
}

function insertBefore(messages: Message[], agentMessageId: string, message: Message): Message[] {
  const next = [...messages];
  const index = next.findIndex((item) => item.id === agentMessageId);
  if (index === -1) next.push(message);
  else next.splice(index, 0, message);
  return next;
}

function publicQuestion(current: Pending): PendingQuestion {
  return {
    questionId: current.questionId,
    questions: current.questions,
    ...(current.title ? { title: current.title } : {}),
  };
}

function asSessionError(error: unknown): SessionError {
  if (error instanceof SessionError) return error;
  if (error instanceof AgentCallError) return new SessionError(error.code, error.message, error.retryable);
  return new SessionError("agent_error", errorText(error), false);
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message.slice(0, 400);
  return "Something went wrong";
}

function keepChat(
  chat: ChatFile,
  patch: { agentId?: string | null; messages?: Message[]; contextTokens?: number | null },
): ChatFile {
  return {
    agentId: patch.agentId !== undefined ? patch.agentId : chat.agentId,
    messages: patch.messages !== undefined ? patch.messages : chat.messages,
    contextTokens: patch.contextTokens !== undefined ? patch.contextTokens : chat.contextTokens,
  };
}
