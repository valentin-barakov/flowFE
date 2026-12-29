// The reviewer and the architect on Claude: a second Claude Code run that takes one prompt and returns its text.
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { SideRole } from "../../../../shared/ipc.js";
import { AgentCallError, Cancelled } from "../errors.js";
import type { SideContext } from "../types.js";
import { claudeBinaryPath } from "./claude-binary.js";
import { claudeEnv, LOGIN_SETTINGS } from "./claude-env.js";
import { ALWAYS_DENIED, SEARCH_TOOLS } from "./claude-options.js";
import { consumeClaude, createStreamState, translateClaude } from "./claude-stream.js";

const REVIEW_TOOLS = ["Read", "Grep", "Glob", "Bash"];
const NO_SUBAGENT = [...ALWAYS_DENIED, "Agent", "Task"];

export type SideHost = {
  isCancelRequested(): boolean;
  context(): SideContext | null;
};

export function createClaudeSideAgent(host: SideHost, start: typeof query = query) {
  let active: { abort: AbortController; ended: Promise<void> } | null = null;

  /** Resolves when the process of the side run is gone. It never rejects: `run` reports the failure. */
  async function cancel(): Promise<void> {
    const running = active;
    running?.abort.abort();
    await running?.ended;
  }

  async function run(role: SideRole, prompt: string): Promise<string> {
    if (active !== null) throw new AgentCallError("agent_error", "A Sonnet agent is already running", false);
    const ctx = host.context();
    if (ctx === null) throw new AgentCallError("agent_error", "The chat agent is not open", true);
    if (host.isCancelRequested()) throw new Cancelled();
    const abort = new AbortController();
    let markEnded = (): void => undefined;
    const hasEnded = new Promise<void>((resolve) => {
      markEnded = resolve;
    });
    active = { abort, ended: hasEnded };
    const sink = ctx.onSide;
    let started = false;
    let ended = false;
    const finish = (reason: "end" | "stopped" | "error", message?: string): void => {
      if (ended) return;
      ended = true;
      sink?.({ type: "ended", reason, ...(message !== undefined ? { message } : {}) });
    };
    try {
      const binary = claudeBinaryPath();
      const stream = start({
        prompt,
        options: {
          model: "sonnet",
          cwd: ctx.cwd,
          ...(ctx.dirs.length === 0 ? {} : { additionalDirectories: [...ctx.dirs] }),
          abortController: abort,
          env: claudeEnv(),
          settingSources: ["project", "user"],
          settings: LOGIN_SETTINGS,
          settingsDelivery: "initialize",
          systemPrompt: { type: "preset", preset: "claude_code" },
          includePartialMessages: true,
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
          persistSession: false,
          // Grep and Glob are off on a Mac unless they are named. The Cursor architect has them too.
          ...(role === "review" ? { tools: REVIEW_TOOLS } : { allowedTools: SEARCH_TOOLS, disallowedTools: NO_SUBAGENT }),
          ...(binary === undefined ? {} : { pathToClaudeCodeExecutable: binary }),
        },
      });
      started = true;
      sink?.({ type: "started", role });
      const outcome = await consumeClaude(stream, createStreamState(), {
        cwd: ctx.cwd,
        abort,
        isCancelRequested: host.isCancelRequested,
        planShown: () => false,
        onEvent: (event) => {
          if (sink === null) return;
          if (event.type === "delta") sink({ type: "delta", text: event.text });
          else if (event.type === "tool") sink(event);
        },
      });
      if (outcome.status === "stopped" || host.isCancelRequested()) {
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
      throw translateClaude(error);
    } finally {
      active = null;
      markEnded();
    }
  }

  return { run, cancel };
}
