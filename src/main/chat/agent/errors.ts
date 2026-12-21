// Thrown by an agent service. The tools and the session catch these. This file imports no SDK.

export class Cancelled extends Error {
  constructor() {
    super("Cancelled");
    this.name = "Cancelled";
  }
}

export class AgentCallError extends Error {
  readonly code: "auth" | "agent_error";
  readonly retryable: boolean;

  constructor(code: "auth" | "agent_error", message: string, retryable: boolean) {
    super(message);
    this.name = "AgentCallError";
    this.code = code;
    this.retryable = retryable;
  }
}
