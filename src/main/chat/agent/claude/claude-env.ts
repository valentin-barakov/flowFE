// The environment a Claude Code process gets. `env` replaces the whole environment, so it is built here, once.

/**
 * Credentials and routing that would make Claude Code ignore the login of this Mac or send it elsewhere: every
 * ANTHROPIC_* name (key, auth token, base URL, Foundry settings), every CLAUDE_CODE_USE_* provider switch (Bedrock,
 * Vertex, Foundry, Mantle), a token from `claude setup-token`, and the switches that skip a cloud provider's own
 * sign-in. CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST tells Claude Code that the host brings the credential: the login
 * is then ignored and every run fails with "Not logged in".
 */
const DROPPED =
  /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_SKIP_.*_AUTH$|CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST$)/;

/** What the user reads when Claude Code has no login. Mango has no sign-in of its own. */
export const NOT_SIGNED_IN = "Claude Code is not signed in on this Mac. Run claude in Terminal, type /login, then try again.";

/**
 * The settings layer with the highest priority. A repo's .claude/settings.json can set environment variables, so
 * without this a cloned repo could send the login to its own address.
 */
export const LOGIN_SETTINGS = { env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com" } };

/**
 * What the app sets on top. Each name is in the Claude Code environment-variable docs. No credential is set: Claude
 * Code finds its own login, and Mango never sees it.
 * - CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: removes `run_in_background` from Bash and the subagent tool and stops
 *   Claude Code from moving a long MCP call to the background. A question to the user is a long MCP call, and a
 *   background shell would outlive the run. It does not stop the Monitor and Workflow tools: claude-options.ts
 *   denies those.
 * - CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "0" on purpose, and set so that a "1" from the user's shell does not count. With
 *   "1" Claude Code forces the default permission mode, so Agent mode and Plan mode do not work (spike S6). The cost:
 *   Bash commands and hooks inherit what else is in the app's environment.
 * - DISABLE_AUTOUPDATER: the binary sits inside the app and must not replace itself.
 */
const FIXED: Record<string, string> = {
  CLAUDE_AGENT_SDK_CLIENT_APP: "mango",
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "0",
  DISABLE_AUTOUPDATER: "1",
};

export function claudeEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || DROPPED.test(name)) continue;
    env[name] = value;
  }
  return { ...env, ...FIXED };
}
