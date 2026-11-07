// One request to api.github.com. The token is never sent to another host. Main process only.
import { z } from "zod";
import { GITHUB_API_ORIGIN } from "../../shared/github.js";
import { GithubError, graphqlFailure, httpFailure, unreadable, type GithubScope } from "./github-error.js";
import { GRAPHQL_URL, REQUEST_TIMEOUT_MS } from "./github-queries.js";

const GraphqlEnvelopeSchema = z.object({
  data: z.unknown().nullish(),
  errors: z
    .array(z.object({ type: z.string().nullish(), message: z.string().nullish() }))
    .nullish(),
});

export type GithubClient = {
  send(token: string, url: string, body?: string): Promise<Response>;
  readJson(response: Response): Promise<unknown>;
  graphql(
    token: string,
    scope: GithubScope,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<unknown>;
};

export function createGithubClient(doFetch: typeof globalThis.fetch): GithubClient {
  async function send(token: string, url: string, body?: string): Promise<Response> {
    if (!url.startsWith(`${GITHUB_API_ORIGIN}/`)) {
      throw new GithubError("invalid_input", "Refused a request to another host.", false);
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Mango",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      return await doFetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new GithubError(
        "io_error",
        "Could not reach GitHub. Check the connection and try again.",
        true,
      );
    }
  }

  async function readJson(response: Response): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch {
      throw unreadable();
    }
  }

  async function graphql(
    token: string,
    scope: GithubScope,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<unknown> {
    const response = await send(token, GRAPHQL_URL, JSON.stringify({ query, variables }));
    if (!response.ok) throw httpFailure(response);
    const envelope = GraphqlEnvelopeSchema.safeParse(await readJson(response));
    if (!envelope.success) throw unreadable();
    const errors = envelope.data.errors ?? [];
    if (errors.length > 0) throw graphqlFailure(errors, scope);
    if (envelope.data.data === undefined || envelope.data.data === null) throw unreadable();
    return envelope.data.data;
  }

  return { send, readJson, graphql };
}
