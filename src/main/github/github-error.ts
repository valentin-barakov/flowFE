// Errors the GitHub service throws. Main process only.
import type { ErrorCode } from "../../shared/ipc.js";

export class GithubError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "GithubError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type GithubScope = "repo" | "read:project";

export function unreadable(): GithubError {
  return new GithubError("io_error", "GitHub sent an answer the app could not read.", true);
}

export function httpFailure(response: Response): GithubError {
  const status = response.status;
  if (status === 401) {
    return new GithubError("auth", "GitHub rejected the token. Check it in Setup.", false);
  }
  if (status === 403 || status === 429) {
    const limited =
      status === 429 ||
      response.headers.get("x-ratelimit-remaining") === "0" ||
      response.headers.get("retry-after") !== null;
    if (limited) {
      return new GithubError("io_error", "GitHub is limiting requests. Try again in a moment.", true);
    }
    return new GithubError(
      "auth",
      "GitHub refused this request for that token. Check its scope in Setup.",
      false,
    );
  }
  if (status === 404) {
    return new GithubError(
      "not_found",
      "GitHub could not find that. Check the token and the picks in Setup.",
      false,
    );
  }
  if (status >= 500) {
    return new GithubError("io_error", `GitHub had a problem (HTTP ${status}). Try again.`, true);
  }
  return new GithubError("io_error", `GitHub refused the request (HTTP ${status}).`, false);
}

export function graphqlFailure(
  errors: readonly { type?: string | null | undefined }[],
  scope: GithubScope,
): GithubError {
  const types = errors.map((error) => error.type ?? "");
  if (types.includes("INSUFFICIENT_SCOPES")) {
    return new GithubError(
      "auth",
      `The token needs the ${scope} scope. Use Get token to make a new one.`,
      false,
    );
  }
  if (types.includes("FORBIDDEN")) {
    return new GithubError(
      "auth",
      "GitHub refused this request for that token. Check its scope in Setup.",
      false,
    );
  }
  if (types.includes("NOT_FOUND")) {
    return new GithubError("not_found", "GitHub could not find that for this token.", false);
  }
  if (types.includes("RATE_LIMITED")) {
    return new GithubError("io_error", "GitHub is limiting requests. Try again in a moment.", true);
  }
  return new GithubError("io_error", "GitHub could not answer that request.", false);
}
