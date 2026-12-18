// Creates, resumes, sends, and cancels the local agent. stream.ts turns the run into events.
import {
  Agent,
  Cursor,
  type AgentOptions,
  type ModelListItem,
  type ModelSelection,
  type Run,
  type ToolName,
  type SendOptions,
} from "@cursor/sdk";
import type { AgentMode, SideRole } from "../../shared/ipc.js";
import type { AskUser } from "../../shared/questions.js";
import { AgentCallError, Cancelled } from "./agent-errors.js";
import { customTools, SONNET_MODEL, type Delegates } from "./custom-tools.js";
import { consume, contextUpdate, translate, type AgentStreamEvent } from "./stream.js";
import { taskActivity } from "./tool-summary.js";

export { AgentCallError, Cancelled };
export { contextUpdate, debugContext, emitMessage, modelCallCount, type AgentStreamEvent } from "./stream.js";

const RESUME_TIMEOUT_MS = 10_000;

type EnsureInput = {
  apiKey: string;
  modelId: string;
  cwd: string;
  /** Extra workspace folders for a group chat. `cwd` is their parent. Absent for every other chat. */
  dirs?: readonly string[];
  agentId: string | null;
  /** Skip the in-memory agent and Agent.resume so the next create reads the project files again. */
  fresh: boolean;
  mode: AgentMode;
};

type SendInput = {
  apiKey: string;
  modelId: string;
  prompt: string;
  mode: AgentMode;
  onEvent: (event: AgentStreamEvent) => void;
  onSide: (event: SideUpdate) => void;
};

export type AgentService = {
  prepare(): void;
  listModels(apiKey: string): Promise<{ id: string; label: string }[]>;
  ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }>;
  beginSend(input: SendInput): Promise<void>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
};

export function createAgentService(hooks: { ask: AskUser } & Delegates): AgentService {
  let holder: {
    agent: { agentId: string; send: SendFn; [Symbol.asyncDispose](): Promise<void> };
    cwd: string;
    dirs: readonly string[];
  } | null = null;
  let activeRun: Run | null = null;
  let sideContext: { apiKey: string; cwd: string; dirs: readonly string[]; onSide: ((event: SideUpdate) => void) | null } | null = null;
  let sideAgent: { [Symbol.asyncDispose](): Promise<void> } | null = null;
  let sideRun: Run | null = null;
  let cancelRequested = false;
  let epoch = 0;
  const { ask, ...delegates } = hooks;

  function prepare(): void {
    cancelRequested = false;
  }

  let catalogKey = "";
  let catalogModels: ModelListItem[] = [];

  async function loadCatalog(apiKey: string): Promise<readonly ModelListItem[]> {
    if (catalogKey === apiKey && catalogModels.length > 0) return catalogModels;
    const models = await Cursor.models.list({ apiKey });
    catalogKey = apiKey;
    catalogModels = models;
    return models;
  }

  async function selectionFor(apiKey: string, modelId: string): Promise<ModelSelection> {
    try {
      return modelSelection(modelId, await loadCatalog(apiKey));
    } catch (error) {
      throw translate(error, apiKey);
    }
  }

  async function listModels(apiKey: string): Promise<{ id: string; label: string }[]> {
    try {
      return listedModels(await loadCatalog(apiKey));
    } catch (error) {
      throw translate(error, apiKey);
    }
  }

  async function ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }> {
    const seen = epoch;
    const dirs = input.dirs ?? [];
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, dirs, onSide: null };
    if (!input.fresh && holder && holder.cwd === input.cwd && sameDirs(holder.dirs, dirs)) {
      return { agentId: holder.agent.agentId, restored: false };
    }
    if (holder) await disposeHolder();
    if (cancelRequested || seen !== epoch) throw new Cancelled();

    const options = await agentOptions(input, ask, selectionFor, runSideAgent, delegates);
    if (!input.fresh && input.agentId !== null) {
      try {
        const agent = await resumeWithTimeout(input.agentId, options, RESUME_TIMEOUT_MS);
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
    return { agentId: agent.agentId, restored: !input.fresh && input.agentId !== null };
  }

  async function beginSend(input: SendInput): Promise<void> {
    const seen = epoch;
    const current = holder;
    if (current === null) throw new AgentCallError("agent_error", "The agent is not open", true);
    if (cancelRequested) throw new Cancelled();
    const activities = new Map<string, string>();
    const finished = new Set<string>();
    sideContext = { apiKey: input.apiKey, cwd: current.cwd, dirs: current.dirs, onSide: input.onSide };
    let run: Run;
    try {
      run = await current.agent.send(input.prompt, {
        model: await selectionFor(input.apiKey, input.modelId),
        mode: input.mode,
        local: { customTools: customTools(ask, runSideAgent, delegates) },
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
    void consume(run, input.apiKey, current.cwd, input.onEvent, activities, finished).finally(() => {
      if (activeRun === run) activeRun = null;
    });
  }

  async function cancel(): Promise<void> {
    cancelRequested = true;
    const run = activeRun;
    if (run && run.supports("cancel")) await run.cancel().catch(() => undefined);
    await cancelSide();
  }

  async function cancelSide(): Promise<void> {
    const run = sideRun;
    if (run && run.supports("cancel")) await run.cancel().catch(() => undefined);
  }

  async function dispose(): Promise<void> {
    epoch += 1;
    cancelRequested = true;
    const run = activeRun;
    activeRun = null;
    if (run && run.supports("cancel")) await run.cancel().catch(() => undefined);
    await cancelSide();
    const extra = sideRun === null ? sideAgent : null;
    if (extra) sideAgent = null;
    if (extra) await extra[Symbol.asyncDispose]().catch(() => undefined);
    await disposeHolder();
    sideContext = null;
    cancelRequested = false;
  }

  async function runSideAgent(role: SideRole, prompt: string): Promise<string> {
    if (sideAgent !== null) throw new AgentCallError("agent_error", "A Sonnet agent is already running", false);
    const ctx = sideContext;
    if (ctx === null) throw new AgentCallError("agent_error", "The chat agent is not open", true);
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create({
        apiKey: ctx.apiKey,
        model: await selectionFor(ctx.apiKey, SONNET_MODEL),
        mode: "agent",
        local: { cwd: ctx.cwd, ...dirsOption(ctx.dirs), settingSources: ["project", "user"] },
        ...(role === "review" ? { tools: REVIEW_TOOLS } : { disallowedTools: NO_TASK }),
      });
    } catch (error) {
      throw translate(error, ctx.apiKey);
    }
    sideAgent = agent;
    let started = false;
    let ended = false;
    const sink = ctx.onSide;
    const finish = (reason: "end" | "stopped" | "error", message?: string): void => {
      if (ended) return;
      ended = true;
      sink?.({ type: "ended", reason, ...(message !== undefined ? { message } : {}) });
    };
    try {
      if (cancelRequested) throw new Cancelled();
      const run = await agent.send(prompt, { mode: "agent" });
      sideRun = run;
      if (cancelRequested && run.supports("cancel")) await run.cancel().catch(() => undefined);
      started = true;
      sink?.({ type: "started", role });
      const outcome = await consume(
        run,
        ctx.apiKey,
        ctx.cwd,
        (event) => {
          if (sink === null) return;
          if (event.type === "delta") {
            sink({ type: "delta", text: event.text });
            return;
          }
          if (event.type !== "tool") return;
          sink(event);
        },
        new Map(),
        new Set(),
      );
      if (outcome.status === "stopped" || cancelRequested) {
        finish("stopped");
        throw new Cancelled();
      }
      if (outcome.status === "error") {
        finish("error", outcome.message);
        throw new AgentCallError("agent_error", outcome.message, outcome.retryable);
      }
      if (outcome.text === "") {
        const message = "The agent returned no text";
        finish("error", message);
        throw new AgentCallError("agent_error", message, false);
      }
      finish("end");
      return outcome.text;
    } catch (error) {
      if (started) {
        if (error instanceof Cancelled) finish("stopped");
        else if (error instanceof AgentCallError) finish("error", error.message);
        else finish("error", "The agent failed");
      }
      if (error instanceof Cancelled || error instanceof AgentCallError) throw error;
      throw translate(error, ctx.apiKey);
    } finally {
      sideRun = null;
      sideAgent = null;
      await agent[Symbol.asyncDispose]().catch(() => undefined);
    }
  }

  async function disposeHolder(): Promise<void> {
    const current = holder;
    holder = null;
    if (current) await current.agent[Symbol.asyncDispose]().catch(() => undefined);
  }

  return { prepare, listModels, ensure, beginSend, cancel, dispose };
}

type SendFn = (message: string, options?: SendOptions) => Promise<Run>;

export type SideUpdate =
  | { type: "started"; role: SideRole }
  | { type: "delta"; text: string }
  | Extract<AgentStreamEvent, { type: "tool" }>
  | { type: "ended"; reason: "end" | "stopped" | "error"; message?: string };

const REVIEW_TOOLS: ToolName[] = ["read", "grep", "glob", "ls", "shell"];
const NO_TASK: ToolName[] = ["task"];

/** A catalog id stays `{ id }`. `<id>-<value>` is that model's variant, sent as the catalog id plus its parameters. */
export function modelSelection(modelId: string, models: readonly ModelListItem[]): ModelSelection {
  if (models.some((model) => model.id === modelId)) return { id: modelId };
  for (const model of models) {
    const variant = model.variants?.find((item) => variantChoiceId(model.id, item.params) === modelId);
    if (variant) return { id: model.id, params: variant.params };
    if (model.aliases?.includes(modelId)) return { id: model.id };
  }
  return { id: modelId };
}

/** Catalog ids, plus one row per single-parameter variant (`<id>-<value>`), plus any other alias. */
export function listedModels(models: readonly ModelListItem[]): { id: string; label: string }[] {
  const seen = new Set<string>();
  const listed: { id: string; label: string }[] = [];
  const add = (id: string, label: string) => {
    if (id === "" || seen.has(id)) return;
    seen.add(id);
    listed.push({ id, label: label.trim() === "" ? id : label.trim() });
  };
  for (const model of models) {
    const name = model.displayName.trim() === "" ? model.id : model.displayName.trim();
    add(model.id, name);
    for (const variant of model.variants ?? []) {
      if (variant.isDefault) continue;
      const choiceId = variantChoiceId(model.id, variant.params);
      if (choiceId === null) continue;
      const variantName = variant.displayName.trim();
      add(choiceId, variantName === "" || name.includes(variantName) ? name : `${name} (${variantName})`);
    }
    for (const alias of model.aliases ?? []) add(alias, alias);
  }
  listed.sort((a, b) => a.label.localeCompare(b.label));
  return listed;
}

function variantChoiceId(modelId: string, params: readonly { value: string }[]): string | null {
  if (params.length !== 1) return null;
  const value = params[0]?.value ?? "";
  if (!/^[A-Za-z0-9._-]+$/.test(value)) return null;
  const choice = `${modelId}-${value}`;
  return choice === modelId ? null : choice;
}

/** A builder chat only reads. The list leaves "mcp" out, so its custom tools still work. */
const BUILDER_DENIED: ToolName[] = ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"];

export async function agentOptions(
  input: EnsureInput,
  ask: AskUser,
  selectionFor: (apiKey: string, modelId: string) => Promise<ModelSelection>,
  runSide: (role: SideRole, prompt: string) => Promise<string>,
  delegates: Delegates,
): Promise<AgentOptions> {
  const settingSources: Array<"project" | "user"> = ["project", "user"];
  return {
    apiKey: input.apiKey,
    model: await selectionFor(input.apiKey, input.modelId),
    mode: input.mode,
    ...(delegates.propose === undefined ? {} : { disallowedTools: BUILDER_DENIED }),
    local: { cwd: input.cwd, ...dirsOption(input.dirs), settingSources, customTools: customTools(ask, runSide, delegates) },
  };
}

export function sameDirs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((dir, index) => dir === b[index]);
}

function dirsOption(dirs: readonly string[] | undefined): { dirs?: string[] } {
  return dirs === undefined || dirs.length === 0 ? {} : { dirs: [...dirs] };
}

async function resumeWithTimeout(agentId: string, options: AgentOptions, ms: number) {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return await new Promise<Awaited<ReturnType<typeof Agent.resume>>>((resolve, reject) => {
    timer = setTimeout(() => {
      settled = true;
      reject(new Error("resume timed out"));
    }, ms);
    Agent.resume(agentId, options).then(
      (agent) => {
        if (settled) {
          void agent[Symbol.asyncDispose]().catch(() => undefined);
          return;
        }
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(agent);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(error);
      },
    );
  });
}
