// Settings, the key, and the model list. A change that can break a running agent waits until none is busy.
import { SessionError, errorText } from "../session/session-error.js";
import { AgentCallError } from "../agent/errors.js";
import type { Settings } from "../../../shared/ipc.js";
import { PROVIDERS, unavailableProviderMessage, type ProviderId } from "../../../shared/providers.js";
import type { SettingsPatch } from "../../store/settings-store.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";

export type SettingsApi = {
  view(): Settings;
  save(partial: SettingsPatch): Promise<Settings>;
  setKey(key: string, provider?: ProviderId): Promise<void>;
  clearKey(provider?: ProviderId): Promise<void>;
  listModels(provider?: ProviderId): Promise<{ id: string; label: string }[]>;
};

export function createSettingsOps(
  state: ManagerState,
  deps: { locks: LocksApi; live: LiveSessionsApi },
): SettingsApi {
  const { store, options } = state;
  const { locks, live } = deps;

  function view(): Settings {
    return store.view();
  }

  async function save(partial: SettingsPatch): Promise<Settings> {
    if (
      partial.provider !== undefined &&
      !PROVIDERS[partial.provider].available
    ) {
      throw new SessionError(
        "not_ready",
        unavailableProviderMessage(partial.provider),
        false,
      );
    }
    const touchesAgents =
      partial.folder !== undefined ||
      partial.model !== undefined ||
      partial.mode !== undefined ||
      partial.provider !== undefined;
    if (touchesAgents && locks.anyBusy()) {
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    }
    const previous = store.view().folder;
    let next: Settings;
    try {
      next = store.save(partial);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    // A provider switch needs no dispose: a pinned chat keeps its session, and an unpinned one is rebuilt by sessionFor.
    if (next.folder !== previous) await live.disposeAll();
    return next;
  }

  async function setKey(key: string, provider?: ProviderId): Promise<void> {
    if (locks.anyBusy())
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    try {
      store.setKey(key, provider ?? store.view().provider);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    await live.disposeAll();
  }

  async function clearKey(provider?: ProviderId): Promise<void> {
    if (locks.anyBusy())
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    store.clearKey(provider ?? store.view().provider);
    await live.disposeAll();
  }

  async function listModels(
    provider?: ProviderId,
  ): Promise<{ id: string; label: string }[]> {
    const chosen = provider ?? store.view().provider;
    const key = store.readKey(chosen);
    if (key === null)
      throw new SessionError(
        "auth",
        `Save a ${PROVIDERS[chosen].label} key first`,
        false,
      );
    try {
      return await options.listModels(chosen, key);
    } catch (error) {
      if (error instanceof SessionError) throw error;
      if (error instanceof AgentCallError)
        throw new SessionError(error.code, error.message, error.retryable);
      throw new SessionError("agent_error", errorText(error), false);
    }
  }

  return { view, save, setKey, clearKey, listModels };
}
