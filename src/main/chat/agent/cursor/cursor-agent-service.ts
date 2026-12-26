// Creates, resumes, sends, and cancels the local Cursor agent. cursor-stream.ts turns the run into events.
import { Agent, type Run, type SendOptions } from "@cursor/sdk";
import { PROVIDER_CAPABILITIES } from "../../../../shared/providers.js";
import { customTools } from "../../tools/custom-tools.js";
import { SONNET_MODEL } from "./cursor-options.js";
import { AgentCallError, Cancelled } from "../errors.js";
import { taskActivity } from "../tool-summary.js";
import type {
  AgentHooks,
  AgentService,
  EnsureInput,
  SendInput,
} from "../types.js";
import { createModelCatalog } from "./cursor-models.js";
import { agentOptions, sameDirs } from "./cursor-options.js";
import { resumeWithTimeout } from "./cursor-resume.js";
import { configureRipgrep } from "./cursor-ripgrep.js";
import { createSideAgent, type SideContext } from "./cursor-side-agent.js";
import { consume, contextUpdate, translate } from "./cursor-stream.js";

const RESUME_TIMEOUT_MS = 10_000;

export function createCursorAgentService(hooks: AgentHooks): AgentService {
  configureRipgrep();
  let holder: {
    agent: {
      agentId: string;
      send: (message: string, options?: SendOptions) => Promise<Run>;
      [Symbol.asyncDispose](): Promise<void>;
    };
    cwd: string;
    dirs: readonly string[];
  } | null = null;
  let activeRun: Run | null = null;
  let sideContext: SideContext | null = null;
  let cancelRequested = false;
  let epoch = 0;
  const { ask, ...delegates } = hooks;
  const catalog = createModelCatalog();
  const side = createSideAgent({
    isCancelRequested: () => cancelRequested,
    context: () => sideContext,
    selectionFor: catalog.selectionFor,
  });

  function prepare(): void {
    cancelRequested = false;
  }

  async function ensure(
    input: EnsureInput,
  ): Promise<{ agentId: string; restored: boolean }> {
    const seen = epoch;
    const dirs = input.dirs ?? [];
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, dirs, onSide: null };
    if (
      !input.fresh &&
      holder &&
      holder.cwd === input.cwd &&
      sameDirs(holder.dirs, dirs)
    ) {
      return { agentId: holder.agent.agentId, restored: false };
    }
    if (holder) await disposeHolder();
    if (cancelRequested || seen !== epoch) throw new Cancelled();

    const options = await agentOptions(
      input,
      ask,
      catalog.selectionFor,
      side.run,
      delegates,
    );
    if (!input.fresh && input.agentId !== null) {
      try {
        const agent = await resumeWithTimeout(
          input.agentId,
          options,
          RESUME_TIMEOUT_MS,
        );
        if (cancelRequested || seen !== epoch) {
          await agent[Symbol.asyncDispose]().catch(() => undefined);
          throw new Cancelled();
        }
        holder = { agent, cwd: input.cwd, dirs };
        return { agentId: agent.agentId, restored: false };
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        if (seen !== epoch) throw new Cancelled();
      }
    }

    if (cancelRequested || seen !== epoch) throw new Cancelled();
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create(options);
    } catch (error) {
      throw translate(error, input.apiKey);
    }
    if (cancelRequested || seen !== epoch) {
      await agent[Symbol.asyncDispose]().catch(() => undefined);
      throw new Cancelled();
    }
    holder = { agent, cwd: input.cwd, dirs };
    return {
      agentId: agent.agentId,
      restored: !input.fresh && input.agentId !== null,
    };
  }

  async function beginSend(input: SendInput): Promise<void> {
    const seen = epoch;
    const current = holder;
    if (current === null)
      throw new AgentCallError("agent_error", "The agent is not open", true);
    if (cancelRequested) throw new Cancelled();
    const activities = new Map<string, string>();
    const finished = new Set<string>();
    sideContext = {
      apiKey: input.apiKey,
      cwd: current.cwd,
      dirs: current.dirs,
      onSide: input.onSide,
    };
    let run: Run;
    try {
      run = await current.agent.send(input.prompt, {
        model: await catalog.selectionFor(input.apiKey, input.modelId),
        mode: input.mode,
        local: { customTools: customTools(ask, side.run, delegates, SONNET_MODEL, PROVIDER_CAPABILITIES.cursor) },
        // The run stream drops nested task updates. onDelta is how the card learns what the subagent is doing.
        onDelta: ({ update }) => {
          const usage = contextUpdate(update);
          if (usage) input.onEvent(usage);
          const next = taskActivity(update, current.cwd);
          if (next === null || finished.has(next.callId)) return;
          const previous = activities.get(next.callId);
          if (previous === next.line) return;
          if (previous !== undefined && !next.replace) return;
          activities.set(next.callId, next.line);
          input.onEvent({
            type: "tool",
            toolCallId: next.callId,
            name: "task",
            status: "running",
            summary: "",
            subagent: { activity: next.line },
          });
        },
      });
    } catch (error) {
      throw translate(error, input.apiKey);
    }
    if (cancelRequested || seen !== epoch || holder !== current) {
      if (run.supports("cancel")) await run.cancel().catch(() => undefined);
      throw new Cancelled();
    }
    activeRun = run;
    void consume(
      run,
      input.apiKey,
      current.cwd,
      input.onEvent,
      activities,
      finished,
    ).finally(() => {
      if (activeRun === run) activeRun = null;
    });
  }

  async function cancel(): Promise<void> {
    cancelRequested = true;
    const run = activeRun;
    if (run && run.supports("cancel"))
      await run.cancel().catch(() => undefined);
    await side.cancel();
  }

  async function dispose(): Promise<void> {
    epoch += 1;
    cancelRequested = true;
    const run = activeRun;
    activeRun = null;
    if (run && run.supports("cancel"))
      await run.cancel().catch(() => undefined);
    await side.cancel();
    await side.disposeIdle();
    await disposeHolder();
    sideContext = null;
    cancelRequested = false;
  }

  async function disposeHolder(): Promise<void> {
    const current = holder;
    holder = null;
    if (current)
      await current.agent[Symbol.asyncDispose]().catch(() => undefined);
  }

  return {
    prepare,
    listModels: catalog.listModels,
    ensure,
    beginSend,
    cancel,
    dispose,
  };
}
