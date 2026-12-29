// Which agent and which model answer a chat, as the window knows it, and what the user can pick. No React, no I/O.
import type { RepoListItem, Settings } from "../../shared/ipc.js";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "../../shared/providers.js";
import type { ModelChoice } from "../state.js";

export type ChatAgent = {
  provider: ProviderId;
  /** True when the user cannot move the chat from its header: it has an agent already. */
  fixed: boolean;
  /** The tooltip of the select when it is fixed. Empty when the user can still pick. */
  note: string;
};

export type AgentOption = { id: ProviderId; label: string; ready: boolean };

/**
 * `row` is the chat's row in the left menu, `choice` is what the user picked for it in this window (null
 * when nothing), `setup` is the Setup agent. This is Flow 5 of the plan as the window sees it.
 */
export function chatAgent(
  row: RepoListItem | undefined,
  choice: ProviderId | null,
  setup: Pick<Settings, "provider">,
): ChatAgent {
  if (row?.provider !== undefined) {
    return {
      provider: row.provider,
      fixed: true,
      note: `This chat uses ${PROVIDERS[row.provider].label}. Reset the chat to move it.`,
    };
  }
  // `agentProvider` is set only in a custom agent chat whose agent has its own agent.
  return { provider: choice ?? row?.agentProvider ?? setup.provider, fixed: false, note: "" };
}

/** The agent New chat's select shows, and the one a send from there asks for. */
export function homeAgent(picked: ProviderId | null, setup: Pick<Settings, "provider"> | null): ProviderId {
  return picked ?? setup?.provider ?? "cursor";
}

/**
 * Why New chat holds a send back: the user picked an agent there, and the chat it goes to has the other one.
 * Null lets it go. `picked` is null when the select was left alone, and its default is no choice against a pin.
 */
export function pinRefusal(row: RepoListItem | undefined, picked: ProviderId | null): string | null {
  if (row?.provider === undefined || picked === null || picked === row.provider) return null;
  const { label } = PROVIDERS[row.provider];
  return `The ${row.label} chat uses ${label}. Pick ${label} to send there, or reset the chat to move it.`;
}

/**
 * The agent and the model a send carries. `asked` is New chat's agent, and undefined for a send from the chat
 * itself. A chat that has an agent keeps it, so none is sent for one. A model picked in the header belongs to the
 * agent the header showed, so it stays behind when another agent answers.
 */
export function sendPicks(
  row: RepoListItem | undefined,
  header: { providerChoice: ProviderId | null; modelChoice: string | null },
  asked: ProviderId | undefined,
  setup: Pick<Settings, "provider">,
): { provider?: ProviderId; model?: string | null } {
  const wanted = asked ?? header.providerChoice;
  const sameAgent = chatAgent(row, wanted, setup).provider === chatAgent(row, header.providerChoice, setup).provider;
  const model = sameAgent ? header.modelChoice : null;
  return {
    ...(row?.provider !== undefined || wanted === null ? {} : { provider: wanted }),
    ...(model === null ? {} : { model: model === "" ? null : model }),
  };
}

export type ChatModel = {
  /** The model of this chat alone. "" means the default. */
  value: string;
  /** What the default is: the custom agent's model, else the Setup model of the chat's agent. */
  fallback: string;
  /** Set when a saved model is not in the list, so another one answers. */
  note: string;
};

/**
 * `choice` is a pick that was not sent yet: a model id, "" for the default, null for no pick. `models` is the list of
 * the chat's agent, empty until it loads. Main picks the model the same way (`resolveModel` in chat-session.ts).
 */
export function chatModel(
  row: RepoListItem | undefined,
  choice: string | null,
  provider: ProviderId,
  settings: Pick<Settings, "models">,
  models: readonly ModelChoice[],
): ChatModel {
  const listed = (id: string): boolean => models.some((model) => model.id === id);
  const own = row?.agentModel;
  const fallback = own !== undefined && listed(own) ? own : (settings.models[provider] ?? "");
  const value = choice ?? row?.model ?? "";
  const missing = value !== "" ? value : own;
  const gone = models.length > 0 && missing !== undefined && !listed(missing);
  return {
    value,
    fallback,
    note: gone ? `${missing} is not in the model list of ${PROVIDERS[provider].label}, so ${fallback} is used.` : "",
  };
}

/** The agents a select lists. `ready` is false until that agent has a model in Setup, and Cursor also a key. */
export function agentOptions(settings: Pick<Settings, "keys" | "models">): AgentOption[] {
  return PROVIDER_IDS.filter((id) => PROVIDERS[id].available).map((id) => ({
    id,
    label: PROVIDERS[id].label,
    ready: settings.keys[id] && settings.models[id] !== null,
  }));
}

export function agentOptionLabel(option: AgentOption): string {
  return option.ready ? option.label : `${option.label} (set up first)`;
}
