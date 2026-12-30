// Opens, sends, and cancels a Claude Code agent. claude-stream.ts turns the run into events.
import { getSessionInfo, query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";
import { AgentCallError, Cancelled } from "../errors.js";
import type { AgentHooks, AgentService, EnsureInput, SendInput, SideContext } from "../types.js";
import { PROVIDER_CAPABILITIES } from "../../../../shared/providers.js";
import { customTools } from "../../tools/custom-tools.js";
import { createClaudeCatalog } from "./claude-models.js";
import { claudeOptions, sameDirs } from "./claude-options.js";
import { createPermissionGate } from "./claude-permissions.js";
import { createClaudeSideAgent } from "./claude-side-agent.js";
import { consumeClaude, createStreamState, translateClaude } from "./claude-stream.js";

/** The reviewer and the architect run on this alias, and the tool descriptions name it. */
const SIDE_MODEL_LABEL = "Sonnet";

/** `start` is a parameter so a check can start a fake process. The registry passes nothing. */
export function createClaudeAgentService(hooks: AgentHooks, start: typeof query = query): AgentService {
  /** `used` is true once a run was started on the session id. */
  let holder: { sessionId: string; cwd: string; dirs: readonly string[]; used: boolean } | null = null;
  /** `ended` resolves when the Claude Code process of the run is gone. It never rejects. */
  let active: { abort: AbortController; ended: Promise<void> } | null = null;
  let sideContext: SideContext | null = null;
  let cancelRequested = false;
  let epoch = 0;
  const { ask, ...delegates } = hooks;
  const catalog = createClaudeCatalog();
  const side = createClaudeSideAgent({
    isCancelRequested: () => cancelRequested,
    context: () => sideContext,
  }, start);

  /** Stops what still runs and waits until its process is gone, because until then it can still change files. */
  async function endRuns(): Promise<void> {
    const run = active;
    run?.abort.abort();
    // No time limit: the SDK kills a process that does not stop, about 7 seconds after the abort.
    await Promise.all([run?.ended, side.cancel()]);
  }

  /** The run's messages. They end only after its side agent has ended too, so `done` means that nothing is running. */
  async function* untilSideEnded(stream: AsyncIterable<SDKMessage>): AsyncGenerator<SDKMessage> {
    try {
      yield* stream;
    } finally {
      await side.cancel();
    }
  }

  function prepare(): void {
    cancelRequested = false;
  }

  async function ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }> {
    const seen = epoch;
    const dirs = input.dirs ?? [];
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, dirs, onSide: null };
    const open = holder;
    if (!input.fresh && open !== null && open.cwd === input.cwd && sameDirs(open.dirs, dirs)) {
      // A first run that was stopped early may have saved no session. Then the code below makes a new id and
      // reports `restored`, so the chat seeds the history instead of losing it.
      if (!open.used || (await sessionExists(open.sessionId, open.cwd))) {
        if (cancelRequested || seen !== epoch) throw new Cancelled();
        return { agentId: open.sessionId, restored: false };
      }
    }
    if (cancelRequested || seen !== epoch) throw new Cancelled();
    const known = !input.fresh && input.agentId !== null && (await sessionExists(input.agentId, input.cwd));
    if (cancelRequested || seen !== epoch) throw new Cancelled();
    const sessionId = known && input.agentId !== null ? input.agentId : randomUUID();
    holder = { sessionId, cwd: input.cwd, dirs, used: false };
    // A session id the chat file holds but the disk does not: the context is gone, so the session seeds the history.
    return { agentId: sessionId, restored: !known && !input.fresh && input.agentId !== null };
  }

  async function beginSend(input: SendInput): Promise<void> {
    const seen = epoch;
    const current = holder;
    if (current === null) throw new AgentCallError("agent_error", "The agent is not open", true);
    if (cancelRequested) throw new Cancelled();
    sideContext = { apiKey: input.apiKey, cwd: current.cwd, dirs: current.dirs, onSide: input.onSide };
    // One process at a time: two on the same session would both write its file.
    await endRuns();
    const exists = await sessionExists(current.sessionId, current.cwd);
    if (cancelRequested || seen !== epoch || holder !== current) throw new Cancelled();

    const abort = new AbortController();
    const state = createStreamState();
    const gate = createPermissionGate({
      onEvent: input.onEvent,
      lastMessage: () => state.lastMessage,
      runText: () => state.text,
      folders: { cwd: current.cwd, dirs: current.dirs },
    });
    let stream: ReturnType<typeof query>;
    try {
      stream = start({
        prompt: input.prompt,
        options: claudeOptions({
          modelId: input.modelId,
          cwd: current.cwd,
          dirs: current.dirs,
          mode: input.mode,
          session: exists ? { kind: "resume", id: current.sessionId } : { kind: "new", id: current.sessionId },
          abort,
          tools: customTools(ask, side.run, delegates, SIDE_MODEL_LABEL, PROVIDER_CAPABILITIES.claude),
          builder: delegates.propose !== undefined,
          canUseTool: gate.canUseTool,
        }),
      });
    } catch (error) {
      throw translateClaude(error);
    }
    current.used = true;
    const consumed = consumeClaude(untilSideEnded(stream), state, {
      cwd: current.cwd,
      abort,
      isCancelRequested: () => cancelRequested,
      planShown: gate.planShown,
      onEvent: input.onEvent,
    });
    const run = { abort, ended: consumed.then(() => undefined, () => undefined) };
    active = run;
    void consumed.finally(() => {
      if (active === run) active = null;
    });
  }

  async function cancel(): Promise<void> {
    // A send that has not started its process yet must not start it later, also when a new send calls prepare first.
    epoch += 1;
    cancelRequested = true;
    await endRuns();
  }

  async function dispose(): Promise<void> {
    // Reset before the wait. After it, these values can belong to a newer send.
    epoch += 1;
    holder = null;
    sideContext = null;
    cancelRequested = false;
    await endRuns();
  }

  return { prepare, listModels: catalog.listModels, ensure, beginSend, cancel, dispose };
}

async function sessionExists(sessionId: string, cwd: string): Promise<boolean> {
  try {
    return (await getSessionInfo(sessionId, { dir: cwd })) !== undefined;
  } catch {
    return false;
  }
}
