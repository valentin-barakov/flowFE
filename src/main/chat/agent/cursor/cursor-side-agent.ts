// The reviewer and the architect: a second Cursor agent that runs one prompt and returns its text.
import {
  Agent,
  type ModelSelection,
  type Run,
  type ToolName,
} from "@cursor/sdk";
import type { SideRole } from "../../../../shared/ipc.js";
import { AgentCallError, Cancelled } from "../errors.js";
import type { SideUpdate } from "../types.js";
import { dirsOption, SONNET_MODEL } from "./cursor-options.js";
import { consume, translate } from "./cursor-stream.js";

const REVIEW_TOOLS: ToolName[] = ["read", "grep", "glob", "ls", "shell"];
const NO_TASK: ToolName[] = ["task"];

export type SideContext = {
  apiKey: string;
  cwd: string;
  dirs: readonly string[];
  onSide: ((event: SideUpdate) => void) | null;
};

export type SideHost = {
  isCancelRequested(): boolean;
  context(): SideContext | null;
  selectionFor(apiKey: string, modelId: string): Promise<ModelSelection>;
};

export function createSideAgent(host: SideHost) {
  let sideAgent: { [Symbol.asyncDispose](): Promise<void> } | null = null;
  let sideRun: Run | null = null;

  async function cancel(): Promise<void> {
    const run = sideRun;
    if (run && run.supports("cancel"))
      await run.cancel().catch(() => undefined);
  }

  /** Disposes an agent that was created but has not started a run yet. Called by the service's dispose. */
  async function disposeIdle(): Promise<void> {
    const extra = sideRun === null ? sideAgent : null;
    if (extra) sideAgent = null;
    if (extra) await extra[Symbol.asyncDispose]().catch(() => undefined);
  }

  async function run(role: SideRole, prompt: string): Promise<string> {
    if (sideAgent !== null)
      throw new AgentCallError(
        "agent_error",
        "A Sonnet agent is already running",
        false,
      );
    const ctx = host.context();
    if (ctx === null)
      throw new AgentCallError(
        "agent_error",
        "The chat agent is not open",
        true,
      );
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create({
        apiKey: ctx.apiKey,
        model: await host.selectionFor(ctx.apiKey, SONNET_MODEL),
        mode: "agent",
        local: {
          cwd: ctx.cwd,
          ...dirsOption(ctx.dirs),
          settingSources: ["project", "user"],
        },
        ...(role === "review"
          ? { tools: REVIEW_TOOLS }
          : { disallowedTools: NO_TASK }),
      });
    } catch (error) {
      throw translate(error, ctx.apiKey);
    }
    sideAgent = agent;
    let started = false;
    let ended = false;
    const sink = ctx.onSide;
    const finish = (
      reason: "end" | "stopped" | "error",
      message?: string,
    ): void => {
      if (ended) return;
      ended = true;
      sink?.({
        type: "ended",
        reason,
        ...(message !== undefined ? { message } : {}),
      });
    };
    try {
      if (host.isCancelRequested()) throw new Cancelled();
      const sent = await agent.send(prompt, { mode: "agent" });
      sideRun = sent;
      if (host.isCancelRequested() && sent.supports("cancel"))
        await sent.cancel().catch(() => undefined);
      started = true;
      sink?.({ type: "started", role });
      const outcome = await consume(
        sent,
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
      if (outcome.status === "stopped" || host.isCancelRequested()) {
        finish("stopped");
        throw new Cancelled();
      }
      if (outcome.status === "error") {
        finish("error", outcome.message);
        throw new AgentCallError(
          "agent_error",
          outcome.message,
          outcome.retryable,
        );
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
        else if (error instanceof AgentCallError)
          finish("error", error.message);
        else finish("error", "The agent failed");
      }
      if (error instanceof Cancelled || error instanceof AgentCallError)
        throw error;
      throw translate(error, ctx.apiKey);
    } finally {
      sideRun = null;
      sideAgent = null;
      await agent[Symbol.asyncDispose]().catch(() => undefined);
    }
  }

  return { run, cancel, disposeIdle };
}
