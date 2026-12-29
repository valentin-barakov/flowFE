// The Claude model list and the sign-in state, as Claude Code reports them. No prompt is sent, so nothing is used up.
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { tmpdir } from "node:os";
import { AgentCallError } from "../errors.js";
import { claudeBinaryPath } from "./claude-binary.js";
import { claudeEnv, NOT_SIGNED_IN } from "./claude-env.js";

const TIMEOUT_MS = 20_000;

export type ClaudeAccount = {
  signedIn: boolean;
  models: readonly { value: string; displayName: string }[];
};

/** `read` is a parameter so a check can pass a fake account. The list is cached once it was read. */
export function createClaudeCatalog(read: () => Promise<ClaudeAccount> = readAccount) {
  let cached: { id: string; label: string }[] = [];

  async function listModels(): Promise<{ id: string; label: string }[]> {
    if (cached.length > 0) return cached;
    const account = await read();
    if (!account.signedIn) throw new AgentCallError("auth", NOT_SIGNED_IN, false);
    cached = listed(account.models);
    return cached;
  }

  return { listModels };
}

/** "default" is left out: its meaning changes with the plan, and the user picks a named model in Setup. */
function listed(models: ClaudeAccount["models"]): { id: string; label: string }[] {
  const seen = new Set<string>(["", "default"]);
  const result: { id: string; label: string }[] = [];
  for (const model of models) {
    if (seen.has(model.value)) continue;
    seen.add(model.value);
    const label = model.displayName.trim();
    result.push({ id: model.value, label: label === "" ? model.value : label });
  }
  return result;
}

export async function readAccount(env: Record<string, string> = claudeEnv()): Promise<ClaudeAccount> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  const binary = claudeBinaryPath();
  const stream = query({
    prompt: silence(abort.signal),
    options: {
      cwd: tmpdir(),
      env,
      abortController: abort,
      settingSources: [],
      tools: [],
      persistSession: false,
      ...(binary === undefined ? {} : { pathToClaudeCodeExecutable: binary }),
    },
  });
  try {
    const [models, account] = await Promise.all([stream.supportedModels(), stream.accountInfo()]);
    // The account's name, email and plan stay here. Only "is there a login" leaves this file.
    return { signedIn: account.subscriptionType !== undefined || account.email !== undefined, models };
  } catch (error) {
    const text = error instanceof Error ? error.message : "no answer";
    throw new AgentCallError("agent_error", `Claude Code did not start: ${text.slice(0, 300)}`, true);
  } finally {
    clearTimeout(timer);
    stream.close();
    abort.abort();
  }
}

/** A prompt stream that stays open and empty: Claude Code starts and answers questions about itself, and no turn runs. */
async function* silence(signal: AbortSignal): AsyncGenerator<SDKUserMessage> {
  await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}
