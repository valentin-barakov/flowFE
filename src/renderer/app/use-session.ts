// Boot, the per-repo event queue, and loading a chat from main.
import { useEffect, useRef, type Dispatch } from "react";
import {
  isWorktreeId,
  type ChatStateName,
  type FlowEvent,
} from "../../shared/ipc.js";
import {
  isBusyState,
  shouldLeaveAfterReset,
  workspaceRepos,
  type Action,
  type AppState,
  type Screen,
} from "../state.js";
import { bucket, drainHold, type HeldEvents } from "./holds.js";

export type SessionApi = {
  loadRepo(repo: string): Promise<ChatStateName | null>;
  refreshRepos(cancelled?: () => boolean): Promise<void>;
  openChat(repo: string): Promise<void>;
  openSide(repo: string): Promise<void>;
  watchRepo(repo: string): void;
  invalidateRepoLoads(): void;
  holdBoot(): void;
  releaseHold(drop: boolean): void;
  bucket(repo: string): HeldEvents;
  drainHold(box: HeldEvents): FlowEvent[];
  replayHold(events: readonly FlowEvent[]): void;
  prepareReset(repo: string): void;
  dropRepo(repo: string): void;
};

export function useSession(options: {
  dispatch: Dispatch<Action>;
  stateRef: { current: AppState };
  screen: Screen;
}): SessionApi {
  const { dispatch, stateRef, screen } = options;
  const bootHold = useRef<HeldEvents>({ hold: true, events: [] });
  const holds = useRef<Map<string, HeldEvents>>(new Map());
  const loadTokens = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    let cancelled = false;
    const onEvent = (event: FlowEvent) => {
      if (cancelled) return;
      if (bootHold.current.hold) {
        bootHold.current.events.push(event);
        return;
      }
      const box = holds.current.get(event.repo);
      if (box?.hold) {
        box.events.push(event);
        return;
      }
      dispatchEvent(event);
    };
    const unsubscribe = window.flow.onEvent(onEvent);
    void (async () => {
      const [settings, listed] = await Promise.all([
        window.flow.invoke("flow:settings.get", {}),
        window.flow.invoke("flow:repos.list", {}),
      ]);
      if (cancelled) return;
      if (!settings.ok) {
        dispatch({
          type: "boot-failed",
          settings: {
            folder: null,
            model: null,
            mode: "agent",
            theme: "system",
            keySet: false,
            provider: "cursor",
            keys: { cursor: false, claude: false },
            models: { cursor: null, claude: null },
            folderMissing: false,
            setupComplete: false,
          },
        });
        drainHold(bootHold.current);
        return;
      }
      const repos = listed.ok ? listed.value.repos : [];
      const opened = workspaceRepos(repos);
      if (opened.length === 1 && opened[0] !== undefined) {
        const repo = opened[0].name;
        const [history, chat] = await Promise.all([
          window.flow.invoke("flow:chat.history", { repo }),
          window.flow.invoke("flow:chat.state", { repo }),
        ]);
        if (cancelled) return;
        dispatch({
          type: "boot",
          settings: settings.value,
          repos,
          view: { kind: "repo", repo },
          repo,
          messages: history.ok ? history.value.messages : [],
          contextTokens: history.ok ? history.value.contextTokens : null,
          contextWindow: history.ok ? history.value.contextWindow : null,
          chatState: chat.ok ? chat.value.state : "needsSetup",
          ...(chat.ok && chat.value.runId ? { runId: chat.value.runId } : {}),
          instructionsPending: chat.ok ? chat.value.instructionsPending : false,
          ...(chat.ok && chat.value.pendingQuestion ? { pendingQuestion: chat.value.pendingQuestion } : {}),
        });
      } else {
        dispatch({
          type: "boot",
          settings: settings.value,
          repos,
          view: { kind: "home" },
        });
      }
      if (cancelled) return;
      flushHold(bootHold.current);
    })();
    return () => {
      cancelled = true;
      unsubscribe();
      bootHold.current.hold = true;
      bootHold.current.events.splice(0);
    };
  }, []);

  useEffect(() => {
    if (screen !== "home") return;
    let cancelled = false;
    void refreshRepos(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [screen]);

  function dispatchEvent(event: FlowEvent): void {
    if (event.type === "chat.opened") {
      void refreshRepos();
      return;
    }
    if (event.type === "chat.removed") {
      void chatRemoved(event.repo);
      return;
    }
    dispatch({ type: "event", event });
    if (event.type !== "chat.done" && event.type !== "chat.error") return;
    const token = loadTokens.current.get(event.repo);
    void reloadHistory(event.repo, token);
  }

  /** A tool removed a group or cleared a repo chat. Do what the Remove button does after it succeeds. */
  async function chatRemoved(repo: string): Promise<void> {
    // Read before the list changes: the row decides whether the window leaves.
    const leave = shouldLeaveAfterReset(stateRef.current, repo);
    prepareReset(repo);
    if (!isWorktreeId(repo)) dispatch({ type: "reset-chat", repo });
    await refreshRepos();
    if (leave) dispatch({ type: "open-home" });
  }

  function replayHold(events: readonly FlowEvent[]): void {
    for (const event of events) dispatchEvent(event);
  }

  function flushHold(box: HeldEvents): void {
    replayHold(drainHold(box));
  }

  async function reloadHistory(repo: string, token: number | undefined): Promise<void> {
    const contextSerial = stateRef.current.chats[repo]?.contextSerial ?? 0;
    const history = await window.flow.invoke("flow:chat.history", { repo });
    if (loadTokens.current.get(repo) !== token) return;
    if (history.ok) {
      dispatch({
        type: "history",
        repo,
        messages: history.value.messages,
        contextTokens: history.value.contextTokens,
        contextWindow: history.value.contextWindow,
        contextSerial,
      });
    }
  }

  function holdBoot(): void {
    bootHold.current.hold = true;
  }

  function releaseHold(drop: boolean): void {
    if (drop) {
      drainHold(bootHold.current);
      return;
    }
    flushHold(bootHold.current);
  }

  function invalidateRepoLoads(): void {
    const names = new Set<string>([
      ...stateRef.current.repos.map((row) => row.name),
      ...Object.keys(stateRef.current.chats),
      ...loadTokens.current.keys(),
    ]);
    for (const name of names) {
      loadTokens.current.set(name, (loadTokens.current.get(name) ?? 0) + 1);
    }
    holds.current.clear();
  }

  async function loadRepo(repo: string): Promise<ChatStateName | null> {
    const token = (loadTokens.current.get(repo) ?? 0) + 1;
    loadTokens.current.set(repo, token);
    const box = bucket(holds.current, repo);
    box.hold = true;
    const [history, chat] = await Promise.all([
      window.flow.invoke("flow:chat.history", { repo }),
      window.flow.invoke("flow:chat.state", { repo }),
    ]);
    if (loadTokens.current.get(repo) !== token) return null;
    const queued = drainHold(box);
    if (!history.ok || !chat.ok) {
      replayHold(queued);
      return null;
    }
    dispatch({
      type: "repo-loaded",
      repo,
      messages: history.value.messages,
      contextTokens: history.value.contextTokens,
      contextWindow: history.value.contextWindow,
      chatState: chat.value.state,
      ...(chat.value.runId ? { runId: chat.value.runId } : {}),
      instructionsPending: chat.value.instructionsPending,
      ...(chat.value.pendingQuestion ? { pendingQuestion: chat.value.pendingQuestion } : {}),
    });
    replayHold(queued);
    return chat.value.state;
  }

  async function refreshRepos(cancelled?: () => boolean): Promise<void> {
    const listed = await window.flow.invoke("flow:repos.list", {});
    if (cancelled?.() || !listed.ok) return;
    dispatch({ type: "repos", repos: listed.value.repos });
  }

  function watchRepo(repo: string): void {
    const row = stateRef.current.repos.find((item) => item.name === repo);
    if (row === undefined || !isBusyState(row.state)) return;
    if (stateRef.current.chats[repo]?.loaded === true) return;
    void loadRepo(repo);
  }

  async function openChat(repo: string): Promise<void> {
    if (stateRef.current.chats[repo]?.loaded !== true) await loadRepo(repo);
    dispatch({ type: "open-repo", repo });
  }

  async function openSide(repo: string): Promise<void> {
    try {
      await openChat(repo);
    } catch {
      return;
    }
    dispatch({ type: "watch-side", repo });
  }

  function prepareReset(repo: string): void {
    const box = holds.current.get(repo);
    if (box !== undefined) {
      box.hold = false;
      box.events.splice(0);
    }
    loadTokens.current.set(repo, (loadTokens.current.get(repo) ?? 0) + 1);
  }

  /** A closed builder: a history load that is still running must not bring its slice back. */
  function dropRepo(repo: string): void {
    loadTokens.current.set(repo, (loadTokens.current.get(repo) ?? 0) + 1);
    holds.current.delete(repo);
  }

  return {
    loadRepo,
    refreshRepos,
    openChat,
    openSide,
    watchRepo,
    invalidateRepoLoads,
    holdBoot,
    releaseHold,
    bucket: (repo) => bucket(holds.current, repo),
    drainHold,
    replayHold,
    prepareReset,
    dropRepo,
  };
}
