// The one error type the window and the manager see. Provider errors are turned into it here.
import { AgentCallError } from "../agent/errors.js";

export class SessionError extends Error {
  readonly code:
    | "not_ready"
    | "conflict"
    | "auth"
    | "agent_error"
    | "io_error"
    | "not_found"
    | "invalid_input";
  readonly retryable: boolean;

  constructor(code: SessionError["code"], message: string, retryable: boolean) {
    super(message);
    this.name = "SessionError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function asSessionError(error: unknown): SessionError {
  if (error instanceof SessionError) return error;
  if (error instanceof AgentCallError)
    return new SessionError(error.code, error.message, error.retryable);
  return new SessionError("agent_error", errorText(error), false);
}

export function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "")
    return error.message.slice(0, 400);
  return "Something went wrong";
}
