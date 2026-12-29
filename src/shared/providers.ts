// The agent providers Mango can talk to, and the facts the window needs about each. No I/O.
import { z } from "zod";

export const ProviderIdSchema = z.enum(["cursor", "claude"]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/** The provider every chat used before Claude existed. A chat file with history and no provider belongs to it. */
export const DEFAULT_PROVIDER: ProviderId = "cursor";

export type ProviderFacts = {
  label: string;
  /** "key": the user saves an API key in Setup. "login": the agent has its own sign-in on this Mac and Mango stores nothing. */
  signIn: "key" | "login";
  /** False while the adapter is not in this build. The settings never pick such a provider and a chat on it gets a plain message. */
  available: boolean;
};

export const PROVIDERS: Record<ProviderId, ProviderFacts> = {
  cursor: {
    label: "Cursor",
    signIn: "key",
    available: true,
  },
  claude: {
    label: "Claude Code",
    signIn: "login",
    available: true,
  },
};

/** Every provider, in the order a switch shows them. */
export const PROVIDER_IDS: readonly ProviderId[] = ProviderIdSchema.options;

export function otherProvider(provider: ProviderId): ProviderId {
  return provider === "cursor" ? "claude" : "cursor";
}

/** The message a chat or the settings show when a provider's adapter is not in this build. */
export function unavailableProviderMessage(provider: ProviderId): string {
  return `${PROVIDERS[provider].label} is not available in this build yet`;
}

/** What the chat code may rely on from a provider. A provider that lacks one says so here and the chat code adapts. */
export type ProviderCapabilities = {
  /** A read-only Plan mode that ends with a plan. When false, a send in Plan mode is refused. */
  planMode: boolean;
  /** A review or architect side agent that runs while the main run waits. When false, the two tools are not offered. */
  sideAgent: boolean;
};

export const PROVIDER_CAPABILITIES: Record<ProviderId, ProviderCapabilities> = {
  cursor: { planMode: true, sideAgent: true },
  claude: { planMode: true, sideAgent: true },
};
