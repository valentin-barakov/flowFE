// The two ways a tool reports a problem to the model: as text, never as a thrown error.
import type { ZodError } from "zod";
import { Cancelled } from "../agent/errors.js";
import type { ToolError } from "./types.js";

export function toolError(text: string): ToolError {
  return { content: [{ type: "text", text }], isError: true };
}

export function toolFailure(
  error: unknown,
  stopped: string,
  failed: string,
): ToolError {
  if (error instanceof Cancelled) return toolError(stopped);
  const message =
    error instanceof Error && error.message.trim() !== ""
      ? error.message
      : failed;
  return toolError(message.slice(0, 400));
}

export function issueText(error: ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "draft"}: ${issue.message}`)
    .join("; ")
    .slice(0, 400);
}
