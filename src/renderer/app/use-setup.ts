// The key, the folder, the model list, and the saved Jira, ClickUp, and GitHub accounts.
import { useEffect, useState, type Dispatch } from "react";
import type { AgentMode, ClickupStatus, GithubStatus, JiraStatus, Result, Theme } from "../../shared/ipc.js";
import { otherProvider, type ProviderId } from "../../shared/providers.js";
import { workspaceRepos, type Action, type AppState, type ModelChoice, type Screen } from "../state.js";
import { bannerFrom } from "./banner.js";
import type { SessionApi } from "./use-session.js";

type ModelList = { models: ModelChoice[]; error: string | null };
const NO_MODELS: ModelList = { models: [], error: null };

export function useSetup(options: {
  dispatch: Dispatch<Action>;
  stateRef: { current: AppState };
  setPending: (pending: boolean) => void;
  modelsScreen: Screen;
  /** Which agents can sign in, and the default one. Null until the settings load. */
  keys: { cursor: boolean; claude: boolean } | null;
  provider: ProviderId;
  /** The screen shows the agent that is not the Setup agent: Setup itself, or a chat on that agent. */
  otherNeeded: boolean;
  theme: Theme | undefined;
  session: SessionApi;
}) {
  const { dispatch, stateRef, setPending, modelsScreen, keys, provider, otherNeeded, theme, session } = options;
  const other = otherProvider(provider);
  const keySet = keys?.[provider] === true;
  const otherKeySet = keys?.[other] === true;
  const [otherModels, setOtherModels] = useState<ModelList>(NO_MODELS);
  const [modelEpoch, setModelEpoch] = useState(0);
  const [jira, setJira] = useState<JiraStatus | null>(null);
  const [jiraMessage, setJiraMessage] = useState<string | null>(null);
  const [clickup, setClickup] = useState<ClickupStatus | null>(null);
  const [clickupMessage, setClickupMessage] = useState<string | null>(null);
  const [github, setGithub] = useState<GithubStatus | null>(null);
  const [githubMessage, setGithubMessage] = useState<string | null>(null);

  useEffect(() => {
    const chosen = theme ?? "system";
    document.documentElement.style.colorScheme = chosen === "system" ? "light dark" : chosen;
    document.documentElement.dataset.theme = chosen;
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:jira.status", {}).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setJira(result.value);
        return;
      }
      setJiraMessage(result.error.message);
      setJira({ email: null, site: null, tokenSet: false });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:github.status", {}).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setGithub(result.value);
        return;
      }
      setGithubMessage(result.error.message);
      setGithub({
        repos: { tokenSet: false, login: null, selected: [] },
        projects: { tokenSet: false, login: null, selected: [] },
        reviewsDir: null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:clickup.status", {}).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setClickup(result.value);
        return;
      }
      setClickupMessage(result.error.message);
      setClickup({ tokenSet: false, userName: null, workspaces: [], workspaceId: null });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!keySet || (modelsScreen !== "setup" && modelsScreen !== "chat" && modelsScreen !== "instructions")) return;
    let cancelled = false;
    void window.flow.invoke("flow:models.list", {}).then((result) => {
      if (cancelled) return;
      if (result.ok) dispatch({ type: "models", models: result.value.models });
      else dispatch({ type: "models-error", message: result.error.message, code: result.error.code });
    });
    return () => {
      cancelled = true;
    };
  }, [keySet, provider, modelsScreen, modelEpoch]);

  useEffect(() => {
    setOtherModels(NO_MODELS);
    if (!otherKeySet || !otherNeeded) return;
    let cancelled = false;
    void window.flow.invoke("flow:models.list", { provider: other }).then((result) => {
      if (cancelled) return;
      setOtherModels(result.ok ? { models: result.value.models, error: null } : { models: [], error: result.error.message });
    });
    return () => {
      cancelled = true;
    };
  }, [other, otherKeySet, otherNeeded, modelEpoch]);

  function reportBanner(banner: ReturnType<typeof bannerFrom>): void {
    const repo = stateRef.current.view.kind === "repo" ? stateRef.current.view.repo : null;
    if (repo === null) return;
    dispatch({ type: "banner", repo, banner });
  }

  async function saveSettings(partial: {
    folder?: string;
    model?: string;
    modelProvider?: ProviderId;
    mode?: AgentMode;
    theme?: Theme;
    provider?: ProviderId;
  }): Promise<boolean> {
    setPending(true);
    const result = await window.flow.invoke("flow:settings.save", partial);
    setPending(false);
    if (!result.ok) {
      dispatch({ type: "models-error", message: result.error.message, code: result.error.code });
      reportBanner(bannerFrom(result.error));
      return false;
    }
    // The list on screen belongs to the agent that was just left.
    if (partial.provider !== undefined) dispatch({ type: "models", models: [] });
    dispatch({ type: "settings", settings: result.value, repos: stateRef.current.repos });
    return true;
  }

  function reloadModels(): void {
    setModelEpoch((epoch) => epoch + 1);
  }

  async function saveKey(key: string): Promise<boolean> {
    setPending(true);
    const result = await window.flow.invoke("flow:key.set", { key, provider: "cursor" });
    setPending(false);
    if (!result.ok) {
      dispatch({ type: "models-error", message: result.error.message, code: result.error.code });
      reportBanner(bannerFrom(result.error));
      return false;
    }
    const settings = await window.flow.invoke("flow:settings.get", {});
    if (settings.ok) dispatch({ type: "settings", settings: settings.value, repos: stateRef.current.repos });
    setModelEpoch((epoch) => epoch + 1);
    return true;
  }

  async function clearKey(): Promise<void> {
    setPending(true);
    const result = await window.flow.invoke("flow:key.clear", { provider: "cursor" });
    setPending(false);
    if (!result.ok) {
      dispatch({ type: "models-error", message: result.error.message, code: result.error.code });
      reportBanner(bannerFrom(result.error));
      return;
    }
    if (provider === "cursor") dispatch({ type: "models", models: [] });
    const settings = await window.flow.invoke("flow:settings.get", {});
    if (settings.ok) dispatch({ type: "settings", settings: settings.value, repos: stateRef.current.repos });
  }

  async function jiraUpdate(run: () => Promise<Result<JiraStatus>>): Promise<boolean> {
    setJiraMessage(null);
    const result = await run();
    if (!result.ok) {
      setJiraMessage(result.error.message);
      return false;
    }
    setJira(result.value);
    return true;
  }

  async function clickupUpdate(run: () => Promise<Result<ClickupStatus>>): Promise<boolean> {
    setClickupMessage(null);
    const result = await run();
    if (!result.ok) {
      setClickupMessage(result.error.message);
      return false;
    }
    setClickup(result.value);
    return true;
  }

  async function githubUpdate(run: () => Promise<Result<GithubStatus>>): Promise<boolean> {
    setGithubMessage(null);
    const result = await run();
    if (!result.ok) {
      setGithubMessage(result.error.message);
      return false;
    }
    setGithub(result.value);
    return true;
  }

  async function pickFolder(): Promise<void> {
    session.holdBoot();
    setPending(true);
    const picked = await window.flow.invoke("flow:folder.pick", {});
    if (!picked.ok) {
      setPending(false);
      session.releaseHold(false);
      dispatch({ type: "models-error", message: picked.error.message, code: picked.error.code });
      reportBanner(bannerFrom(picked.error));
      return;
    }
    if (picked.value.folder === null) {
      setPending(false);
      session.releaseHold(false);
      return;
    }
    const saved = await window.flow.invoke("flow:settings.save", { folder: picked.value.folder });
    if (!saved.ok) {
      setPending(false);
      session.releaseHold(false);
      dispatch({ type: "models-error", message: saved.error.message, code: saved.error.code });
      reportBanner(bannerFrom(saved.error));
      return;
    }
    const listed = await window.flow.invoke("flow:repos.list", {});
    const repos = listed.ok ? listed.value.repos : [];
    session.invalidateRepoLoads();
    dispatch({ type: "settings", settings: saved.value, repos });
    setPending(false);
    session.releaseHold(true);
    const opened = workspaceRepos(repos);
    const only = opened.length === 1 ? opened[0] : undefined;
    if (only !== undefined) await session.loadRepo(only.name);
  }

  return {
    jira,
    jiraMessage,
    setJiraMessage,
    clickup,
    clickupMessage,
    setClickupMessage,
    github,
    setGithub,
    githubMessage,
    setGithubMessage,
    otherModels,
    reloadModels,
    saveSettings,
    saveKey,
    clearKey,
    pickFolder,
    jiraUpdate,
    clickupUpdate,
    githubUpdate,
  };
}

export type SetupApi = ReturnType<typeof useSetup>;
