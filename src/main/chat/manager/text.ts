// Small pure helpers for what a delegated chat says back. No state.
import { DELEGATE_PROMPT_MAX } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import type { RunSettlement } from "../session/session-types.js";

export function delegatedText(prompt: string, what: string): string {
  const text = prompt.trim();
  if (text === "")
    throw new SessionError(
      "invalid_input",
      `Write a message for the ${what}.`,
      false,
    );
  if (text.length > DELEGATE_PROMPT_MAX) {
    throw new SessionError(
      "invalid_input",
      `Use at most ${DELEGATE_PROMPT_MAX} characters.`,
      false,
    );
  }
  return text;
}

export function settledReply(
  settled: RunSettlement,
  what: "repo" | "agent",
): string {
  const rest =
    what === "repo"
      ? "The repo chat has the rest."
      : "The agent's chat has the rest.";
  const failed = what === "repo" ? "The repo chat failed" : "The agent failed";
  const stopped =
    what === "repo" ? "The repo chat was stopped." : "The agent was stopped.";
  const body =
    settled.text.length > 20_000
      ? `${settled.text.slice(0, 20_000)}\n… ${rest}`
      : settled.text;
  if (settled.status === "error")
    throw new SessionError("agent_error", settled.message ?? failed, false);
  if (settled.status === "stopped")
    return body === "" ? stopped : `${body}\n\n${stopped}`;
  return body;
}
