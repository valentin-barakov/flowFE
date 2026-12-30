import { isBuilderId, type InstructionDraft } from "../shared/instruction-draft.js";
import { type ProviderId } from "../shared/providers.js";
import type { Answers, ChatStateName, FlowEvent, Message, PendingQuestion, Question, RepoListItem, Settings, SideRole, Subagent } from "../shared/ipc.js";
import { mergeSubagent } from "../shared/task.js";

export type Item =
  | { id: string; role: "user"; text: string; at: string }
  | { id: string; role: "agent"; text: string; at: string; status: "done" | "stopped" | "interrupted" | "error" }
  | {
      id: string;
      role: "tool";
      name: string;
      summary: string;
      status: "running" | "ok" | "error";
      at: string;
      plan?: string;
      truncated?: boolean;
      subagent?: Subagent;
      offset?: number;
    }
  | {
      id: string;
      role: "question";
      questionId: string;
      title?: string;
      questions: Question[];
      answers: Answers | null;
      skipped: boolean;
      cancelled: boolean;
      open: boolean;
      at: string;
      offset?: number;
    };

export type Banner = {
  title: string;
  body: string;
  retryable: boolean;
  setup: boolean;
};

export type ModelChoice = { id: string; label: string };

export type ChatSlice = {
  loaded: boolean;
  items: Item[];
  chatState: ChatStateName;
  activeRunId: string | null;
  sealedRunId: string | null;
  liveAgentId: string | null;
  draft: string;
  notice: string | null;
  banner: Banner | null;
  lastUserText: string | null;
  instructionsPending: boolean;
  pendingQuestionId: string | null;
  unseen: boolean;
  /** Latest turn prompt size. `null` means full: no report yet, a reset, or a summary. */
  contextTokens: number | null;
  /** The context window of the chat's model. Null means the default one. */
  contextWindow: number | null;
  /** Bumps on every live context change, so an older history reload cannot overwrite it. */
  contextSerial: number;
  /** The latest draft a builder chat proposed. Always null in other chats. */
  proposal: InstructionDraft | null;
  /** The agent the user picked for this chat in the header, before its first message. Null means the Setup agent. */
  providerChoice: ProviderId | null;
  /** The model picked in the header and not sent yet. "" means back to the default. Null means no pick. */
  modelChoice: string | null;
};

export type View = { kind: "home" } | { kind: "repo"; repo: string };

/** The New chat message that named several repos, waiting for a branch name. */
export type GroupPrompt = { repos: string[]; text: string; busyRepo: string | null };

/** The New chat message for one repo that needs a worktree, waiting for a branch name. */
export type WorktreePrompt = { repo: string; text: string; busy: boolean };

/** What the right drawer shows. Add a kind here and one line in DrawerHost to add a drawer. */
export type DrawerContent = { kind: "implement" };

export type AppState = {
  booted: boolean;
  editing: boolean;
  settings: Settings | null;
  banner: Banner | null;
  models: ModelChoice[];
  modelsError: string | null;
  instructionsOpen: boolean;
  /** The Jira ticket list replaces the main pane. `view` and `instructionsOpen` stay as they were. */
  jiraOpen: boolean;
  /** The ClickUp task list replaces the main pane like jiraOpen. At most one of these panes is open. */
  clickupOpen: boolean;
  /** The GitHub Pull requests pane replaces the main pane like jiraOpen. At most one of these panes is open. */
  githubPrsOpen: boolean;
  /** The GitHub Projects pane replaces the main pane like jiraOpen. At most one of these panes is open. */
  githubProjectsOpen: boolean;
  /** The Agents screen replaces the main pane like jiraOpen. At most one of these panes is open. */
  customAgentsOpen: boolean;
  view: View;
  repos: RepoListItem[];
  chats: Record<string, ChatSlice>;
  sides: Record<string, SideWatch>;
  /** The repo whose side thread is on screen. Null shows that repo's chat. */
  watchingRepo: string | null;
  homeDraft: string;
  homeNotice: string | null;
  homeUseWorktree: boolean;
  homeWorktreeBranch: string | null;
  /** The agent picked on New chat for the next chat. Null means the Setup agent. */
  homeProvider: ProviderId | null;
  groupPrompt: GroupPrompt | null;
  worktreePrompt: WorktreePrompt | null;
  /** New chat is showing folder buttons for an Implement draft. */
  homePickFolder: boolean;
  /** The right drawer. Null when closed. It stays open while the user moves between ticket panes. */
  drawer: DrawerContent | null;
};

export function emptySlice(): ChatSlice {
  return {
    loaded: false,
    items: [],
    chatState: "needsSetup",
    activeRunId: null,
    sealedRunId: null,
    liveAgentId: null,
    draft: "",
    notice: null,
    banner: null,
    lastUserText: null,
    instructionsPending: false,
    pendingQuestionId: null,
    unseen: false,
    contextTokens: null,
    contextWindow: null,
    contextSerial: 0,
    proposal: null,
    providerChoice: null,
    modelChoice: null,
  };
}

export function isBusyState(state: ChatStateName): boolean {
  return state === "streaming" || state === "stopping" || state === "awaitingAnswer";
}

export type ReviewPhase = "running" | "asking";

/**
 * Whether a repo's chat is running exactly `prompt` right now. A Review card uses this for its spinner,
 * so the card and the sidebar read the same slice. `stopping` still counts as running.
 */
export function reviewPhase(
  slice: ChatSlice | undefined,
  prompt: string,
): ReviewPhase | null {
  if (slice === undefined || slice.lastUserText !== prompt) return null;
  if (slice.chatState === "awaitingAnswer") return "asking";
  if (slice.chatState === "streaming" || slice.chatState === "stopping")
    return "running";
  return null;
}

export type PaneKey = "jiraOpen" | "clickupOpen" | "githubPrsOpen" | "githubProjectsOpen" | "customAgentsOpen";

const NO_PANE = {
  jiraOpen: false,
  clickupOpen: false,
  githubPrsOpen: false,
  githubProjectsOpen: false,
  customAgentsOpen: false,
} as const;

/** True while the Jira list, the ClickUp list, a GitHub pane, or Agents covers the chat, New chat, or Rules. */
export function paneOpen(state: AppState): boolean {
  return (
    state.jiraOpen ||
    state.clickupOpen ||
    state.githubPrsOpen ||
    state.githubProjectsOpen ||
    state.customAgentsOpen
  );
}

/** True when the drawer is open and a pane that uses it is on screen. */
export function drawerShown(state: AppState): boolean {
  return state.drawer !== null && (state.jiraOpen || state.clickupOpen || state.githubProjectsOpen);
}

/** Closes one pane. The chat underneath, if any, is no longer unseen. */
function closePane(state: AppState, key: PaneKey): AppState {
  if (!state[key]) return state;
  const underneath = state.view.kind === "repo" ? state.view.repo : null;
  const slice = underneath === null ? undefined : state.chats[underneath];
  const next: AppState = {
    ...state,
    chats: underneath !== null && slice !== undefined ? { ...state.chats, [underneath]: { ...slice, unseen: false } } : state.chats,
  };
  next[key] = false;
  next.drawer = null;
  return next;
}

export type { SideRole };

export const SIDE_AGENT_ID = "side-agent";

export type SideWatch = {
  role: SideRole;
  runId: string;
  items: Item[];
};

export type SidebarRow = {
  name: string;
  label: string;
  worktree: boolean;
  /** True for a worktree chat that covers several repos. */
  group: boolean;
  /** True when that group edits the real checkouts. */
  inPlace: boolean;
  /** True for a chat of a custom agent. Those rows stay in the menu with no history, like a worktree. */
  agent: boolean;
  status: "idle" | "running" | "waiting" | "error";
  unseen: boolean;
  active: boolean;
  side: { role: SideRole; active: boolean } | null;
};

export function sidebarRows(state: AppState): SidebarRow[] {
  const rows: SidebarRow[] = [];
  const parents = new Set(state.repos.filter((row) => row.worktree && row.parent !== null).map((row) => row.parent));
  for (const row of state.repos) {
    const slice = state.chats[row.name];
    const current = state.view.kind === "repo" && state.view.repo === row.name;
    const watch = state.sides[row.name];
    const watchingHere = state.watchingRepo === row.name;
    const active = current && !paneOpen(state) && !watchingHere && !state.instructionsOpen;
    const keepParent = !row.worktree && parents.has(row.name);
    const pinned = row.worktree || row.agent === true;
    if (
      !pinned &&
      !keepParent &&
      watch === undefined &&
      !current &&
      !row.hasHistory &&
      !isBusyState(row.state) &&
      slice?.unseen !== true &&
      slice?.banner == null
    )
      continue;
    let status: SidebarRow["status"] = "idle";
    if (row.state === "awaitingAnswer") status = "waiting";
    else if (row.state === "streaming" || row.state === "stopping") status = "running";
    else if (slice?.banner != null) status = "error";
    rows.push({
      name: row.name,
      label: row.label,
      worktree: row.worktree,
      group: row.members !== undefined,
      inPlace: row.inPlace === true,
      agent: row.agent === true,
      status,
      unseen: slice?.unseen === true,
      active,
      side:
        watch === undefined
          ? null
          : { role: watch.role, active: watchingHere && !paneOpen(state) && !state.instructionsOpen },
    });
  }
  return rows;
}

export function sidebarVisible(state: AppState): boolean {
  if (state.repos.some((row) => row.worktree || row.agent === true)) return true;
  if (state.repos.length > 1) return true;
  return Object.keys(state.sides).length > 0;
}

export function shouldLeaveAfterReset(state: AppState, repo: string): boolean {
  const row = state.repos.find((item) => item.name === repo);
  if (row?.agent === true) return false;
  return state.repos.length > 1 && state.view.kind === "repo" && state.view.repo === repo;
}

export function canRetry(slice: ChatSlice): boolean {
  return slice.banner?.retryable === true && slice.lastUserText !== null && (slice.chatState === "ready" || slice.chatState === "needsSetup");
}

export function busyRepoNames(state: AppState): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const row of state.repos) {
    seen.add(row.name);
    if (isBusyState(shownStatus(row.state, state.chats[row.name]))) names.push(row.name);
  }
  for (const [name, slice] of Object.entries(state.chats)) {
    if (seen.has(name)) continue;
    if (isBusyState(slice.chatState)) names.push(name);
  }
  return names;
}

export function lockedRepoNames(state: AppState): string[] {
  const names = new Set<string>();
  for (const row of state.repos) {
    if (row.inPlace !== true || row.members === undefined) continue;
    if (!isBusyState(shownStatus(row.state, state.chats[row.name]))) continue;
    for (const member of row.members) names.add(member);
  }
  return [...names];
}

export function anyBusy(state: AppState): boolean {
  return busyRepoNames(state).length > 0;
}

function sliceIsLive(slice: ChatSlice): boolean {
  return slice.loaded || slice.chatState !== "needsSetup";
}

function rowFromSlice(row: RepoListItem, slice: ChatSlice): RepoListItem {
  return {
    ...row,
    state: slice.chatState,
    pendingQuestion: slice.chatState === "awaitingAnswer" || slice.pendingQuestionId !== null,
  };
}

function shownStatus(rowState: ChatStateName, slice: ChatSlice | undefined): ChatStateName {
  if (slice === undefined || !sliceIsLive(slice)) return rowState;
  return rowFromSlice(
    { name: ".", label: ".", worktree: false, parent: null, state: rowState, pendingQuestion: false, hasHistory: false },
    slice,
  ).state;
}

export type Action =
  | {
      type: "boot";
      settings: Settings;
      repos: RepoListItem[];
      view: View;
      repo?: string;
      messages?: Message[];
      chatState?: ChatStateName;
      runId?: string;
      instructionsPending?: boolean;
      pendingQuestion?: PendingQuestion;
      contextTokens?: number | null;
      contextWindow?: number | null;
    }
  | { type: "boot-failed"; settings: Settings }
  | { type: "settings"; settings: Settings; repos: RepoListItem[] }
  | { type: "models"; models: ModelChoice[] }
  | { type: "models-error"; message: string; code?: string }
  | { type: "edit-setup" }
  | { type: "close-setup" }
  | { type: "open-instructions" }
  | { type: "close-instructions" }
  | { type: "open-jira" }
  | { type: "close-jira" }
  | { type: "open-clickup" }
  | { type: "close-clickup" }
  | { type: "open-github-prs" }
  | { type: "close-github-prs" }
  | { type: "open-github-projects" }
  | { type: "close-github-projects" }
  | { type: "open-custom-agents" }
  | { type: "close-custom-agents" }
  | { type: "open-home" }
  | { type: "open-repo"; repo: string }
  | { type: "watch-side"; repo: string }
  | { type: "open-drawer"; content: DrawerContent }
  | { type: "close-drawer" }
  /** A custom agent chat opened for Implement: its box gets the prompt, its notice the fall-back text. */
  | { type: "implement-draft"; repo: string; draft: string; notice: string | null }
  | {
      type: "repo-loaded";
      repo: string;
      messages: Message[];
      chatState: ChatStateName;
      runId?: string;
      instructionsPending: boolean;
      pendingQuestion?: PendingQuestion;
      contextTokens: number | null;
      contextWindow?: number | null;
    }
  | { type: "home-draft"; draft: string }
  | { type: "home-notice"; notice: string | null }
  | { type: "home-use-worktree"; on: boolean }
  | { type: "home-worktree-branch"; branch: string | null }
  | { type: "home-provider"; provider: ProviderId | null }
  | { type: "chat-provider"; repo: string; provider: ProviderId | null }
  | { type: "chat-model"; repo: string; model: string }
  | { type: "open-group-prompt"; prompt: GroupPrompt }
  | { type: "close-group-prompt" }
  | { type: "open-worktree-prompt"; prompt: WorktreePrompt }
  | { type: "close-worktree-prompt" }
  /** Leave Jira for New chat, with the ticket prompt already in the box. */
  | { type: "implement-ticket"; text: string }
  | { type: "draft"; repo: string; draft: string }
  | { type: "sending"; repo: string; text: string }
  | { type: "banner"; repo: string; banner: Banner | null }
  | { type: "reset-chat"; repo: string }
  | {
      type: "run-started";
      repo: string;
      runId: string;
      userMessageId: string;
      agentMessageId: string;
      text: string;
      restored: boolean;
      /** The agent main used. The first message pinned the chat to it. */
      provider: ProviderId;
      /** The model sent with this message: an id, null for the default. Absent when none was sent. */
      model?: string | null;
    }
  | { type: "send-failed"; repo: string; messages: Message[]; chatState: ChatStateName; banner: Banner }
  | {
      type: "history";
      repo: string;
      messages: Message[];
      contextTokens: number | null;
      contextWindow?: number | null;
      contextSerial: number;
    }
  | { type: "instructions-pending"; repo: string; pending: boolean }
  | { type: "dismiss-banner"; repo: string }
  | { type: "question-settled"; repo: string; questionId: string; answers: Answers | null; skipped: boolean }
  | { type: "repos"; repos: RepoListItem[] }
  | { type: "open-builder"; name: string }
  | { type: "drop-chat"; repo: string }
  | { type: "set-proposal"; repo: string; draft: InstructionDraft | null }
  | { type: "event"; event: FlowEvent };

export const initialState: AppState = {
  booted: false,
  editing: false,
  settings: null,
  banner: null,
  models: [],
  modelsError: null,
  instructionsOpen: false,
  jiraOpen: false,
  clickupOpen: false,
  githubPrsOpen: false,
  githubProjectsOpen: false,
  customAgentsOpen: false,
  view: { kind: "home" },
  repos: [],
  chats: {},
  sides: {},
  watchingRepo: null,
  homeDraft: "",
  homeNotice: null,
  homeUseWorktree: false,
  homeWorktreeBranch: null,
  homeProvider: null,
  groupPrompt: null,
  worktreePrompt: null,
  homePickFolder: false,
  drawer: null,
};

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "boot": {
      const chats: Record<string, ChatSlice> = {};
      if (action.repo !== undefined) {
        chats[action.repo] = loadedSlice(
          emptySlice(),
          action.messages ?? [],
          action.chatState ?? "needsSetup",
          action.runId,
          action.instructionsPending ?? false,
          action.pendingQuestion,
          action.settings.folderMissing,
          action.contextTokens ?? null,
          action.contextWindow ?? null,
        );
      }
      return {
        ...state,
        booted: true,
        settings: action.settings,
        repos: action.repos,
        view: action.view,
        chats,
        banner: action.settings.folderMissing ? folderBanner() : null,
      };
    }
    case "boot-failed":
      return {
        ...state,
        booted: true,
        settings: action.settings,
        repos: [],
        view: { kind: "home" },
      };
    case "settings": {
      const folderChanged = state.settings?.folder !== action.settings.folder;
      const becameMissing = action.settings.folderMissing && state.settings?.folderMissing !== true;
      return {
        ...state,
        settings: action.settings,
        repos: action.repos,
        editing: action.settings.setupComplete ? state.editing : false,
        instructionsOpen: folderChanged ? false : state.instructionsOpen,
        chats: folderChanged ? {} : state.chats,
        sides: folderChanged ? {} : state.sides,
        watchingRepo: folderChanged ? null : state.watchingRepo,
        view: folderChanged ? viewForRepos(action.repos) : state.view,
        banner: folderChanged || becameMissing ? (action.settings.folderMissing ? folderBanner() : null) : state.banner,
        homePickFolder: folderChanged ? false : state.homePickFolder,
      };
    }
    case "models":
      // A list that was read proves the sign-in works, so a banner about it is out of date.
      return { ...state, models: action.models, modelsError: null, banner: isSignInBanner(state.banner) ? null : state.banner };
    case "models-error":
      return {
        ...state,
        modelsError: action.message,
        banner: action.code === "auth" ? bannerFor("auth", action.message, false) : state.banner,
      };
    case "edit-setup":
      return { ...state, editing: true, instructionsOpen: false, drawer: null };
    case "close-setup":
      return { ...state, editing: false };
    case "open-instructions": {
      const repo = rulesRepo(state);
      if (repo === null) return state;
      return {
        ...state,
        ...NO_PANE,
        view: { kind: "repo", repo },
        instructionsOpen: true,
        watchingRepo: null,
        drawer: null,
      };
    }
    case "close-instructions":
      return { ...state, instructionsOpen: false };
    case "open-jira":
      return { ...state, ...NO_PANE, jiraOpen: true, watchingRepo: null };
    case "close-jira":
      return closePane(state, "jiraOpen");
    case "open-clickup":
      return { ...state, ...NO_PANE, clickupOpen: true, watchingRepo: null };
    case "close-clickup":
      return closePane(state, "clickupOpen");
    case "open-github-prs":
      return { ...state, ...NO_PANE, githubPrsOpen: true, watchingRepo: null, drawer: null };
    case "close-github-prs":
      return closePane(state, "githubPrsOpen");
    case "open-github-projects":
      return { ...state, ...NO_PANE, githubProjectsOpen: true, watchingRepo: null };
    case "close-github-projects":
      return closePane(state, "githubProjectsOpen");
    case "open-custom-agents":
      return { ...state, ...NO_PANE, customAgentsOpen: true, watchingRepo: null, drawer: null };
    case "close-custom-agents":
      return closePane(state, "customAgentsOpen");
    case "open-home":
      return {
        ...state,
        view: { kind: "home" },
        instructionsOpen: false,
        ...NO_PANE,
        drawer: null,
        homePickFolder: false,
        watchingRepo: null,
      };
    case "implement-ticket":
      return {
        ...state,
        view: { kind: "home" },
        instructionsOpen: false,
        ...NO_PANE,
        drawer: null,
        homeDraft: action.text,
        homeNotice: null,
        // A prompt that ends with @ asks for a folder. One that already names a folder does not.
        homePickFolder: /@$/.test(action.text),
        watchingRepo: null,
      };
    case "open-repo": {
      const current = state.chats[action.repo] ?? emptySlice();
      return {
        ...state,
        view: { kind: "repo", repo: action.repo },
        instructionsOpen: false,
        ...NO_PANE,
        drawer: null,
        watchingRepo: null,
        homeUseWorktree: false,
        homeWorktreeBranch: null,
        chats: { ...state.chats, [action.repo]: { ...current, unseen: false } },
      };
    }
    case "watch-side": {
      const watch = state.sides[action.repo];
      if (watch === undefined) return state;
      const current = state.chats[action.repo] ?? emptySlice();
      return {
        ...state,
        view: { kind: "repo", repo: action.repo },
        watchingRepo: action.repo,
        instructionsOpen: false,
        ...NO_PANE,
        drawer: null,
        chats: { ...state.chats, [action.repo]: { ...current, unseen: false } },
      };
    }
    case "open-drawer":
      return { ...state, drawer: action.content };
    case "close-drawer":
      return { ...state, drawer: null };
    case "implement-draft":
      return withSlice(state, action.repo, (slice) => ({ ...slice, draft: action.draft, notice: action.notice }));
    case "repo-loaded":
      return {
        ...state,
        chats: {
          ...state.chats,
          [action.repo]: loadedSlice(
            state.chats[action.repo] ?? emptySlice(),
            action.messages,
            action.chatState,
            action.runId,
            action.instructionsPending,
            action.pendingQuestion,
            state.settings?.folderMissing === true,
            action.contextTokens,
            action.contextWindow ?? null,
          ),
        },
        repos: state.repos.map((row) =>
          row.name === action.repo
            ? {
                ...row,
                state: action.chatState,
                pendingQuestion: action.pendingQuestion !== undefined,
                // The row keeps its pin: a chat with no messages can have one, and only Reset chat clears it.
                hasHistory: action.messages.length > 0,
              }
            : row,
        ),
      };
    case "repos": {
      const names = new Set(action.repos.map((row) => row.name));
      const sides = Object.fromEntries(Object.entries(state.sides).filter(([name]) => names.has(name)));
      const watchingRepo = state.watchingRepo !== null && names.has(state.watchingRepo) ? state.watchingRepo : null;
      const groupPrompt =
        state.groupPrompt !== null && state.groupPrompt.repos.every((name) => names.has(name)) ? state.groupPrompt : null;
      return { ...state, repos: mergeListedRepos(state, action.repos), sides, watchingRepo, groupPrompt };
    }
    case "home-draft":
      return { ...state, homeDraft: action.draft };
    case "home-notice":
      return { ...state, homeNotice: action.notice };
    case "home-use-worktree":
      return { ...state, homeUseWorktree: action.on };
    case "home-worktree-branch":
      return { ...state, homeWorktreeBranch: action.branch };
    case "home-provider":
      return { ...state, homeProvider: action.provider };
    case "chat-provider":
      // A model id belongs to one agent, so a pick made for the other agent goes away.
      return withSlice(state, action.repo, (slice) => ({ ...slice, providerChoice: action.provider, modelChoice: null }));
    case "chat-model":
      return withSlice(state, action.repo, (slice) => ({ ...slice, modelChoice: action.model }));
    case "open-group-prompt":
      return { ...state, groupPrompt: action.prompt, homeNotice: null };
    case "close-group-prompt":
      return { ...state, groupPrompt: null };
    case "open-worktree-prompt":
      return { ...state, worktreePrompt: action.prompt, homeNotice: null };
    case "close-worktree-prompt":
      return { ...state, worktreePrompt: null };
    case "draft":
      return withSlice(state, action.repo, (slice) => ({ ...slice, draft: action.draft }));
    case "sending": {
      const current = state.chats[action.repo] ?? emptySlice();
      const slice: ChatSlice = {
        ...current,
        chatState: "streaming",
        draft: "",
        lastUserText: action.text,
        banner: null,
        notice: null,
      };
      const placed = placeSlice(state, action.repo, slice);
      // A builder is not New chat: a message there must not clear what the user typed on the home screen.
      return isBuilderId(action.repo) ? placed : { ...placed, homeDraft: "", homeNotice: null };
    }
    case "banner":
      return withSlice(state, action.repo, (slice) => ({ ...slice, banner: action.banner }));
    case "reset-chat": {
      const current = state.chats[action.repo] ?? emptySlice();
      const slice: ChatSlice = {
        ...current,
        providerChoice: null,
        modelChoice: null,
        items: [],
        draft: "",
        notice: null,
        banner: state.settings?.folderMissing ? folderBanner() : null,
        chatState: state.settings?.setupComplete ? "ready" : "needsSetup",
        activeRunId: null,
        sealedRunId: null,
        liveAgentId: null,
        lastUserText: null,
        pendingQuestionId: null,
        unseen: false,
        contextTokens: null,
        contextWindow: null,
        contextSerial: 0,
      };
      const placed = placeSlice(state, action.repo, slice, { hasHistory: false });
      const unpinned = {
        ...placed,
        repos: placed.repos.map((row) => (row.name === action.repo ? { ...row, provider: undefined, model: undefined } : row)),
      };
      const sides = { ...unpinned.sides };
      delete sides[action.repo];
      return {
        ...unpinned,
        sides,
        watchingRepo: unpinned.watchingRepo === action.repo ? null : unpinned.watchingRepo,
      };
    }
    case "run-started": {
      const at = new Date().toISOString();
      const next = withSlice(state, action.repo, (slice) => ({
        ...slice,
        chatState: "streaming",
        providerChoice: null,
        modelChoice: null,
        activeRunId: action.runId,
        sealedRunId: null,
        liveAgentId: action.agentMessageId,
        notice: action.restored ? "Context restored from history" : null,
        instructionsPending: false,
        pendingQuestionId: null,
        banner: null,
        draft: "",
        lastUserText: action.text,
        items: [
          ...slice.items,
          { id: action.userMessageId, role: "user", text: action.text, at },
          { id: action.agentMessageId, role: "agent", text: "", at, status: "interrupted" },
        ],
      }));
      return {
        ...next,
        repos: next.repos.map((row) =>
          row.name === action.repo
            ? {
                ...row,
                state: "streaming",
                hasHistory: true,
                provider: action.provider,
                ...(action.model === undefined ? {} : { model: action.model ?? undefined }),
              }
            : row,
        ),
      };
    }
    case "send-failed": {
      const current = state.chats[action.repo] ?? emptySlice();
      const items = toItems(action.messages, current.pendingQuestionId);
      const slice: ChatSlice = {
        ...current,
        items,
        chatState: action.chatState,
        banner: action.banner,
        activeRunId: null,
        liveAgentId: null,
        lastUserText: lastUserText(items) ?? current.lastUserText,
      };
      return placeSlice(state, action.repo, slice);
    }
    case "history": {
      const slice = state.chats[action.repo] ?? emptySlice();
      if (slice.activeRunId !== null && slice.sealedRunId !== slice.activeRunId) return state;
      const items = toItems(action.messages, slice.pendingQuestionId);
      const contextMoved = slice.contextSerial !== action.contextSerial;
      return withSlice(state, action.repo, () => ({
        ...slice,
        items,
        lastUserText: lastUserText(items) ?? slice.lastUserText,
        contextTokens: contextMoved ? slice.contextTokens : action.contextTokens,
        contextWindow: contextMoved ? slice.contextWindow : (action.contextWindow ?? null),
      }));
    }
    case "instructions-pending":
      return withSlice(state, action.repo, (slice) => ({ ...slice, instructionsPending: action.pending }));
    case "dismiss-banner":
      return withSlice(state, action.repo, (slice) => ({ ...slice, banner: null }));
    case "open-builder": {
      const slice: ChatSlice = {
        ...emptySlice(),
        loaded: true,
        chatState: state.settings?.setupComplete ? "ready" : "needsSetup",
      };
      return { ...state, chats: { ...state.chats, [action.name]: slice } };
    }
    case "drop-chat": {
      const chats = { ...state.chats };
      delete chats[action.repo];
      return { ...state, chats };
    }
    case "set-proposal":
      return withSlice(state, action.repo, (slice) => ({ ...slice, proposal: action.draft }));
    case "question-settled": {
      const current = state.chats[action.repo] ?? emptySlice();
      const slice: ChatSlice = {
        ...current,
        pendingQuestionId: current.pendingQuestionId === action.questionId ? null : current.pendingQuestionId,
        chatState: current.chatState === "awaitingAnswer" && current.pendingQuestionId === action.questionId ? "streaming" : current.chatState,
        items: current.items.map((item) => {
          if (item.role !== "question" || item.questionId !== action.questionId || item.cancelled) return item;
          return { ...item, open: false, cancelled: false, skipped: action.skipped, answers: action.answers };
        }),
      };
      return placeSlice(state, action.repo, slice);
    }
    case "event":
      return routeEvent(state, action.event);
    default:
      return state;
  }
}

export type Screen = "loading" | "setup" | "jira" | "clickup" | "githubPrs" | "githubProjects" | "customAgents" | "instructions" | "home" | "chat";

export function screenOf(state: AppState): Screen {
  if (!state.booted || state.settings === null) return "loading";
  if (!state.settings.setupComplete || state.editing) return "setup";
  if (state.jiraOpen) return "jira";
  if (state.clickupOpen) return "clickup";
  if (state.githubPrsOpen) return "githubPrs";
  if (state.githubProjectsOpen) return "githubProjects";
  if (state.customAgentsOpen) return "customAgents";
  if (state.instructionsOpen && state.view.kind === "repo") return "instructions";
  if (state.view.kind === "home") return "home";
  return "chat";
}

export function toItems(messages: readonly Message[], openQuestionId: string | null): Item[] {
  return messages.map((message) => {
    switch (message.role) {
      case "user":
        return { id: message.id, role: "user", text: message.text, at: message.at };
      case "agent":
        return { id: message.id, role: "agent", text: message.text, at: message.at, status: message.status };
      case "tool":
        return {
          id: message.id,
          role: "tool",
          name: message.name,
          summary: message.summary,
          status: message.status,
          at: message.at,
          ...(message.plan !== undefined ? { plan: message.plan } : {}),
          ...(message.truncated === true ? { truncated: true } : {}),
          ...(message.subagent !== undefined ? { subagent: message.subagent } : {}),
          ...(message.offset !== undefined ? { offset: message.offset } : {}),
        };
      case "question":
        return questionItem(message, openQuestionId);
      default:
        return assertNever(message);
    }
  });
}

type SideEvent = Extract<FlowEvent, { type: "side.started" | "side.delta" | "side.tool" | "side.ended" }>;
type OpenedEvent = Extract<FlowEvent, { type: "chat.opened" }>;
type RemovedEvent = Extract<FlowEvent, { type: "chat.removed" }>;
type DraftEvent = Extract<FlowEvent, { type: "builder.draft" }>;
type ChatStreamEvent = Exclude<
  FlowEvent,
  SideEvent | OpenedEvent | RemovedEvent | DraftEvent
>;

function toolItem(event: Extract<FlowEvent, { type: "chat.tool" | "side.tool" }>): Extract<Item, { role: "tool" }> {
  return {
    id: event.toolCallId,
    role: "tool",
    name: event.name,
    summary: event.summary,
    status: event.status,
    at: new Date().toISOString(),
    ...(event.plan !== undefined ? { plan: event.plan } : {}),
    ...(event.truncated === true ? { truncated: true } : {}),
    ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
    ...(event.offset !== undefined ? { offset: event.offset } : {}),
  };
}

function applyEvent(state: ChatSlice, event: ChatStreamEvent): ChatSlice {
  if (event.type === "chat.state") {
    const busy = isBusyState(event.state);
    return {
      ...state,
      chatState: event.state,
      activeRunId: busy && event.runId !== "session" ? event.runId : state.activeRunId,
    };
  }
  if (event.type === "chat.context") {
    const contextWindow = event.contextWindow ?? state.contextWindow;
    if (state.contextTokens === event.inputTokens && state.contextWindow === contextWindow) return state;
    return { ...state, contextTokens: event.inputTokens, contextWindow, contextSerial: state.contextSerial + 1 };
  }
  if (event.type === "question.asked") {
    if (state.sealedRunId === event.runId) return state;
    if (state.activeRunId !== null && state.activeRunId !== event.runId) return state;
    const item = askedItem(event);
    return {
      ...state,
      chatState: state.chatState === "stopping" ? state.chatState : "awaitingAnswer",
      activeRunId: state.activeRunId ?? event.runId,
      pendingQuestionId: event.questionId,
      items: upsertQuestion(state.items, state.liveAgentId, item),
    };
  }
  if (event.type === "question.closed") {
    if (state.sealedRunId === event.runId) return state;
    if (state.activeRunId !== null && state.activeRunId !== event.runId) return state;
    return {
      ...state,
      pendingQuestionId: state.pendingQuestionId === event.questionId ? null : state.pendingQuestionId,
      items: state.items.map((item) => (item.role === "question" && item.questionId === event.questionId ? closeItem(item, event.reason) : item)),
    };
  }
  if (state.sealedRunId === event.runId) return state;
  if (state.activeRunId !== null && state.activeRunId !== event.runId) return state;
  if (event.type === "chat.delta") {
    const items = appendDelta(state.items, event.messageId, event.text);
    return { ...state, activeRunId: state.activeRunId ?? event.runId, liveAgentId: event.messageId, items };
  }
  if (event.type === "chat.tool") {
    const tool = toolItem(event);
    return {
      ...state,
      activeRunId: state.activeRunId ?? event.runId,
      items: upsertTool(state.items, state.liveAgentId, tool),
    };
  }
  if (event.type === "chat.done") {
    return {
      ...state,
      sealedRunId: event.runId,
      pendingQuestionId: null,
      items: state.items.map((item) => {
        if (item.role === "question" && item.open) return { ...item, open: false, cancelled: true };
        if (item.id === event.messageId && item.role === "agent") {
          return { ...item, status: event.stopReason === "stopped" ? "stopped" : "done" };
        }
        return item;
      }),
    };
  }
  const agentId = state.liveAgentId;
  return {
    ...state,
    sealedRunId: event.runId,
    pendingQuestionId: null,
    banner: bannerFor(event.code, event.message, event.retryable),
    items: state.items.map((item) => {
      if (item.role === "question" && item.open) return { ...item, open: false, cancelled: true };
      if (item.id === agentId && item.role === "agent") return { ...item, status: "error" };
      return item;
    }),
  };
}

function routeEvent(state: AppState, event: FlowEvent): AppState {
  // use-session reloads the list and handles a removed chat.
  if (event.type === "chat.opened" || event.type === "chat.removed") return state;
  if (event.type === "builder.draft") {
    // The builder may have been closed while the tool ran. Then there is no slice to update.
    if (state.chats[event.repo] === undefined) return state;
    return withSlice(state, event.repo, (slice) => ({ ...slice, proposal: event.draft }));
  }
  if (
    event.type === "side.started" ||
    event.type === "side.delta" ||
    event.type === "side.tool" ||
    event.type === "side.ended"
  ) {
    return applySide(state, event);
  }
  const known = state.repos.some((row) => row.name === event.repo) || state.chats[event.repo] !== undefined;
  if (!known) return state;
  const current = state.chats[event.repo] ?? emptySlice();
  const applied = applyEvent(current, event);
  if (applied === current) return state;
  let slice = applied;
  const onScreen =
    state.view.kind === "repo" &&
    state.view.repo === event.repo &&
    !paneOpen(state);
  if (!onScreen && (event.type === "chat.done" || event.type === "chat.error" || event.type === "question.asked")) {
    slice = { ...slice, unseen: true };
  }
  const markHistory =
    event.type === "chat.delta" ||
    event.type === "chat.tool" ||
    event.type === "chat.done" ||
    event.type === "chat.error" ||
    event.type === "question.asked";
  const finished = event.type === "chat.done" || event.type === "chat.error";
  const stateChanged = slice.chatState !== current.chatState;
  const questionChanged = stateChanged || slice.pendingQuestionId !== current.pendingQuestionId;
  return {
    ...state,
    chats: { ...state.chats, [event.repo]: slice },
    repos: state.repos.map((row) => {
      if (row.name !== event.repo) return row;
      const fromSlice = rowFromSlice(row, slice);
      return {
        ...fromSlice,
        state: stateChanged ? fromSlice.state : finished ? "ready" : row.state,
        pendingQuestion: finished ? false : questionChanged ? fromSlice.pendingQuestion : row.pendingQuestion,
        hasHistory: markHistory ? true : row.hasHistory,
      };
    }),
  };
}

function applySide(state: AppState, event: SideEvent): AppState {
  const known = state.repos.some((row) => row.name === event.repo) || state.chats[event.repo] !== undefined;
  if (!known) return state;
  if (event.type === "side.started") {
    const at = new Date().toISOString();
    return {
      ...state,
      sides: {
        ...state.sides,
        [event.repo]: {
          role: event.role,
          runId: event.runId,
          items: [{ id: SIDE_AGENT_ID, role: "agent", text: "", at, status: "interrupted" }],
        },
      },
    };
  }
  const watch = state.sides[event.repo];
  if (watch === undefined || watch.runId !== event.runId) return state;
  if (event.type === "side.delta") {
    return {
      ...state,
      sides: {
        ...state.sides,
        [event.repo]: { ...watch, items: appendDelta(watch.items, SIDE_AGENT_ID, event.text) },
      },
    };
  }
  if (event.type === "side.tool") {
    const tool = toolItem(event);
    return {
      ...state,
      sides: {
        ...state.sides,
        [event.repo]: { ...watch, items: upsertTool(watch.items, SIDE_AGENT_ID, tool) },
      },
    };
  }
  const sides = { ...state.sides };
  delete sides[event.repo];
  return {
    ...state,
    sides,
    watchingRepo: state.watchingRepo === event.repo ? null : state.watchingRepo,
  };
}

function appendDelta(items: readonly Item[], messageId: string, text: string): Item[] {
  let found = false;
  const next = items.map((item) => {
    if (item.id !== messageId || item.role !== "agent") return item;
    found = true;
    return { ...item, text: item.text + text };
  });
  if (found) return next;
  return [...next, { id: messageId, role: "agent", text, at: new Date().toISOString(), status: "interrupted" }];
}

function upsertTool(items: readonly Item[], agentId: string | null, tool: Extract<Item, { role: "tool" }>): Item[] {
  const index = items.findIndex((item) => item.id === tool.id);
  if (index >= 0) {
    const next = items.slice();
    const current = next[index];
    if (current?.role === "tool") {
      next[index] = {
        ...current,
        name: tool.name,
        summary: tool.summary !== "" ? tool.summary : current.summary,
        status: current.status !== "running" && tool.status === "running" ? current.status : tool.status,
        ...(tool.plan !== undefined ? { plan: tool.plan } : {}),
        ...(tool.truncated === true ? { truncated: true } : {}),
        ...mergedSubagent(current.subagent, tool.subagent),
        ...(current.offset === undefined && tool.offset !== undefined ? { offset: tool.offset } : {}),
      };
    }
    return next;
  }
  const agentIndex = agentId === null ? -1 : items.findIndex((item) => item.id === agentId);
  if (agentIndex === -1) return [...items, tool];
  return [...items.slice(0, agentIndex), tool, ...items.slice(agentIndex)];
}

function mergedSubagent(current: Subagent | undefined, next: Subagent | undefined): { subagent?: Subagent } {
  const subagent = mergeSubagent(current, next);
  return subagent !== undefined ? { subagent } : {};
}

export function bannerFor(code: string, message: string, retryable: boolean): Banner {
  if (code === "auth") {
    return message === "Key rejected"
      ? { title: "Key rejected", body: "The Cursor key was rejected. Replace it in setup.", retryable: false, setup: true }
      : { title: "Not signed in", body: message, retryable: false, setup: true };
  }
  if (/folder is missing/i.test(message)) return folderBanner();
  if (code === "agent_error") return { title: "Agent error", body: message, retryable: true, setup: false };
  return { title: "The agent stopped", body: message, retryable, setup: false };
}

function isSignInBanner(banner: Banner | null): boolean {
  return banner !== null && (banner.title === "Not signed in" || banner.title === "Key rejected");
}

function folderBanner(): Banner {
  return { title: "Folder missing", body: "The chosen folder is gone. Pick it again.", retryable: false, setup: true };
}

function questionItem(message: Extract<Message, { role: "question" }>, openQuestionId: string | null): Extract<Item, { role: "question" }> {
  const open = openQuestionId === message.questionId && message.answers === null && !message.skipped;
  return {
    id: message.id,
    role: "question",
    questionId: message.questionId,
    ...(message.title !== undefined ? { title: message.title } : {}),
    ...(message.offset !== undefined ? { offset: message.offset } : {}),
    questions: message.questions,
    answers: message.answers,
    skipped: message.skipped,
    cancelled: !open && message.answers === null && !message.skipped,
    open,
    at: message.at,
  };
}

function askedItem(event: Extract<FlowEvent, { type: "question.asked" }>): Extract<Item, { role: "question" }> {
  return {
    id: event.questionId,
    role: "question",
    questionId: event.questionId,
    ...(event.title !== undefined ? { title: event.title } : {}),
    ...(event.offset !== undefined ? { offset: event.offset } : {}),
    questions: event.questions,
    answers: null,
    skipped: false,
    cancelled: false,
    open: true,
    at: new Date().toISOString(),
  };
}

function closeItem(item: Extract<Item, { role: "question" }>, reason: "answered" | "skipped" | "cancelled"): Extract<Item, { role: "question" }> {
  if (reason === "cancelled") return { ...item, open: false, cancelled: true };
  if (reason === "skipped") return { ...item, open: false, cancelled: false, skipped: true, answers: null };
  return { ...item, open: false, cancelled: false };
}

function withPending(items: Item[], pending: PendingQuestion | undefined, agentId: string | null): Item[] {
  if (pending === undefined) return items;
  if (items.some((item) => item.role === "question" && item.questionId === pending.questionId)) return items;
  return upsertQuestion(items, agentId, {
    id: pending.questionId,
    role: "question",
    questionId: pending.questionId,
    ...(pending.title !== undefined ? { title: pending.title } : {}),
    questions: pending.questions,
    answers: null,
    skipped: false,
    cancelled: false,
    open: true,
    at: new Date().toISOString(),
  });
}

function upsertQuestion(items: readonly Item[], agentId: string | null, question: Extract<Item, { role: "question" }>): Item[] {
  const index = items.findIndex((item) => item.role === "question" && item.questionId === question.questionId);
  if (index >= 0) {
    const next = items.slice();
    const current = next[index];
    next[index] = current?.role === "question" ? { ...question, at: current.at } : question;
    return next;
  }
  const agentIndex = agentId === null ? -1 : items.findIndex((item) => item.id === agentId);
  if (agentIndex === -1) return [...items, question];
  return [...items.slice(0, agentIndex), question, ...items.slice(agentIndex)];
}

function assertNever(value: never): never {
  throw new Error(`Unknown message ${JSON.stringify(value)}`);
}

function lastAgentId(items: readonly Item[]): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.role === "agent") return item.id;
  }
  return null;
}

function lastUserText(items: readonly Item[]): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.role === "user") return item.text;
  }
  return null;
}

function withSlice(state: AppState, repo: string, update: (slice: ChatSlice) => ChatSlice): AppState {
  const current = state.chats[repo] ?? emptySlice();
  return { ...state, chats: { ...state.chats, [repo]: update(current) } };
}

function placeSlice(state: AppState, repo: string, slice: ChatSlice, patch?: Partial<Pick<RepoListItem, "hasHistory">>): AppState {
  return {
    ...state,
    chats: { ...state.chats, [repo]: slice },
    repos: state.repos.map((row) => (row.name === repo ? { ...rowFromSlice(row, slice), ...patch } : row)),
  };
}

function mergeListedRepos(state: AppState, listed: readonly RepoListItem[]): RepoListItem[] {
  return listed.map((repo) => {
    const slice = state.chats[repo.name];
    if (slice === undefined || !sliceIsLive(slice)) return repo;
    return {
      ...rowFromSlice(repo, slice),
      hasHistory: repo.hasHistory || slice.items.length > 0,
    };
  });
}

function loadedSlice(
  base: ChatSlice,
  messages: readonly Message[],
  chatState: ChatStateName,
  runId: string | undefined,
  instructionsPending: boolean,
  pendingQuestion: PendingQuestion | undefined,
  folderMissing: boolean,
  contextTokens: number | null,
  contextWindow: number | null,
): ChatSlice {
  const pendingQuestionId = pendingQuestion?.questionId ?? null;
  const live = isBusyState(chatState);
  const stored = toItems(messages, pendingQuestionId);
  const items = withPending(stored, pendingQuestion, lastAgentId(stored));
  return {
    ...base,
    loaded: true,
    items,
    chatState,
    activeRunId: live && runId ? runId : null,
    liveAgentId: live ? lastAgentId(items) : null,
    lastUserText: lastUserText(items),
    instructionsPending,
    pendingQuestionId,
    banner: folderMissing ? folderBanner() : base.banner,
    contextTokens,
    contextWindow,
    contextSerial: 0,
  };
}

export function workspaceRepos(repos: readonly RepoListItem[]): RepoListItem[] {
  return repos.filter((row) => !row.worktree && row.agent !== true);
}

/** The repo the Rules screen edits. The open chat, or a workspace repo when New chat is showing. */
export function rulesRepo(state: AppState): string | null {
  if (state.view.kind === "repo") return state.view.repo;
  const repos = workspaceRepos(state.repos);
  return repos.find((row) => row.name === ".")?.name ?? repos[0]?.name ?? null;
}

function viewForRepos(repos: readonly RepoListItem[]): View {
  const only = workspaceRepos(repos);
  if (only.length !== 1 || only[0] === undefined) return { kind: "home" };
  return { kind: "repo", repo: only[0].name };
}
