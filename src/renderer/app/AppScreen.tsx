import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import { branchFromText } from "../../shared/implement.js";
import { busyRepoMessage, type GithubProjectRef } from "../../shared/ipc.js";
import { clickupReady } from "../../shared/clickup.js";
import { projectsReady, prsReady, type GithubTokenKind } from "../../shared/github.js";
import { CustomAgents } from "../agents/CustomAgents.js";
import { agentOptions, homeAgent } from "../chat/chat-agent.js";
import { assignChatFruits, loadFruitMemory, saveFruitMemory, type ChatFruit } from "../chat/fruits.js";
import { NewChat } from "../chat/NewChat.js";
import { SideThread } from "../chat/SideThread.js";
import { WorktreeCleanupDialog, type CleanupCandidate } from "../chat/WorktreeCleanupDialog.js";
import { ClickUpTasks } from "../clickup/ClickUpTasks.js";
import { DrawerHost } from "../drawer/DrawerHost.js";
import { GitHubPrs } from "../github/GitHubPrs.js";
import { GitHubProjects } from "../github/GitHubProjects.js";
import type { BuilderApi } from "../instructions/builder-api.js";
import { JiraTickets } from "../jira/JiraTickets.js";
import { RepoSidebar } from "../sidebar/RepoSidebar.js";
import type { ClickUpSetupProps } from "../setup/ClickUpSetup.js";
import type { GitHubSetupProps } from "../setup/GitHubSetup.js";
import type { JiraSetupProps } from "../setup/JiraSetup.js";
import { Setup } from "../setup/Setup.js";
import { anyBusy, drawerShown, emptySlice, reviewPhase, rulesRepo, screenOf, sidebarRows, sidebarVisible, workspaceRepos, type Action, type AppState, type Banner, type PaneKey } from "../state.js";
import { ChatPane, InstructionsPane } from "./RepoPanes.js";
import type { ChatApi } from "./use-chat.js";
import type { SessionApi } from "./use-session.js";
import type { SetupApi } from "./use-setup.js";

const BACK_LABEL: Record<PaneKey, string> = {
  jiraOpen: "Back to tickets",
  clickupOpen: "Back to tasks",
  githubPrsOpen: "Back to pull requests",
  githubProjectsOpen: "Back to projects",
  customAgentsOpen: "Back to agents",
};

const PANE_KEYS: readonly PaneKey[] = ["jiraOpen", "clickupOpen", "githubPrsOpen", "githubProjectsOpen", "customAgentsOpen"];

type Props = {
  state: AppState;
  pending: boolean;
  dispatch: Dispatch<Action>;
  session: SessionApi;
  setup: SetupApi;
  chat: ChatApi;
};

export function AppScreen({ state, pending, dispatch, session, setup, chat }: Props) {
  const screen = screenOf(state);
  const hasSidebar = sidebarVisible(state);
  const rows = sidebarRows(state);
  const chatNamesKey = rows.map((row) => row.name).join("\0");
  const assignedFruits = useMemo(
    () => assignChatFruits(chatNamesKey === "" ? [] : chatNamesKey.split("\0"), loadFruitMemory()),
    [chatNamesKey],
  );
  useEffect(() => {
    saveFruitMemory(assignedFruits.memory);
  }, [assignedFruits]);

  const settings = state.settings;
  const opened = workspaceRepos(state.repos);
  const repo = state.view.kind === "repo" ? state.view.repo : opened.length === 1 ? (opened[0]?.name ?? null) : null;
  function fruitFor(name: string): ChatFruit {
    const index = rows.findIndex((row) => row.name === name);
    return assignedFruits.fruits[index] ?? "mango";
  }
  const watching = state.watchingRepo;
  const watch = watching !== null ? state.sides[watching] : undefined;
  const sideThread =
    watch !== undefined && watching !== null ? (
      <SideThread
        repoName={watching}
        role={watch.role}
        items={watch.items}
        fruit={fruitFor(watching)}
        stopping={state.chats[watching]?.chatState === "stopping"}
        onStop={() => void chat.stop()}
      />
    ) : null;
  const home = (
    <NewChat
      repos={opened.map((row) => row.name)}
      draft={state.homeDraft}
      notice={state.homeNotice}
      pending={pending}
      pickFolder={state.homePickFolder}
      useWorktree={state.homeUseWorktree}
      onDraft={(draft) => dispatch({ type: "home-draft", draft })}
      onSend={() => void chat.sendHome()}
      onUseWorktree={(on) => dispatch({ type: "home-use-worktree", on })}
      agent={homeAgent(state.homeProvider, settings)}
      agentOptions={settings === null ? [] : agentOptions(settings)}
      onAgent={(provider) => dispatch({ type: "home-provider", provider })}
      group={state.groupPrompt}
      groupBranch={
        state.homeWorktreeBranch ?? (state.groupPrompt === null ? "" : branchFromText(state.groupPrompt.text))
      }
      onGroupCreate={(branch) =>
        state.groupPrompt === null
          ? Promise.resolve(null)
          : chat.startGroup(state.groupPrompt.repos, branch, state.groupPrompt.text)
      }
      onGroupCancel={() => dispatch({ type: "close-group-prompt" })}
      worktree={state.worktreePrompt}
      worktreeBranch={
        state.homeWorktreeBranch ?? (state.worktreePrompt === null ? "" : branchFromText(state.worktreePrompt.text))
      }
      hideWorktreeBranch={state.homeWorktreeBranch !== null}
      onWorktreeCreate={(branch) =>
        state.worktreePrompt === null
          ? Promise.resolve(null)
          : chat.startHomeWorktree(state.worktreePrompt.repo, branch, state.worktreePrompt.text, false)
      }
      onWorktreeCancel={() => {
        const prompt = state.worktreePrompt;
        dispatch({ type: "close-worktree-prompt" });
        dispatch({
          type: "home-notice",
          notice: prompt?.busy === true ? busyRepoMessage(prompt.repo) : null,
        });
      }}
    />
  );
  const jiraSetup: JiraSetupProps = {
    status: setup.jira,
    message: setup.jiraMessage,
    onSave: (input) => setup.jiraUpdate(() => window.flow.invoke("flow:jira.save", input)),
    onClear: () => setup.jiraUpdate(() => window.flow.invoke("flow:jira.clear", {})),
  };
  const clickupSetup: ClickUpSetupProps = {
    status: setup.clickup,
    message: setup.clickupMessage,
    onSaveToken: (token) => setup.clickupUpdate(() => window.flow.invoke("flow:clickup.saveToken", { token })),
    onSelectWorkspace: (id) => setup.clickupUpdate(() => window.flow.invoke("flow:clickup.selectWorkspace", { id })),
    onClear: () => setup.clickupUpdate(() => window.flow.invoke("flow:clickup.clear", {})),
  };
  const githubSetup: GitHubSetupProps = {
    status: setup.github,
    message: setup.githubMessage,
    onSaveToken: (kind: GithubTokenKind, token: string) =>
      setup.githubUpdate(() =>
        kind === "repos"
          ? window.flow.invoke("flow:github.saveRepoToken", { token })
          : window.flow.invoke("flow:github.saveProjectToken", { token }),
      ),
    onClearToken: (kind: GithubTokenKind) =>
      setup.githubUpdate(() =>
        kind === "repos"
          ? window.flow.invoke("flow:github.clearRepoToken", {})
          : window.flow.invoke("flow:github.clearProjectToken", {}),
      ),
    onSelectRepos: (repos: string[]) => setup.githubUpdate(() => window.flow.invoke("flow:github.selectRepos", { repos })),
    onSelectProjects: (projects: GithubProjectRef[]) =>
      setup.githubUpdate(() => window.flow.invoke("flow:github.selectProjects", { projects })),
  };
  const dirtyRef = useRef(false);
  const setDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupCandidates, setCleanupCandidates] = useState<CleanupCandidate[]>([]);

  async function openCleanup(): Promise<void> {
    const candidates = await chat.scanCleanup();
    if (candidates === null) return;
    setCleanupCandidates(candidates);
    setCleanupOpen(true);
  }

  function closeDrawer(): void {
    if (dirtyRef.current && !window.confirm("Discard your unsaved changes?")) return;
    dispatch({ type: "close-drawer" });
  }

  function toggleImplementSettings(): void {
    if (state.drawer?.kind === "implement") closeDrawer();
    else dispatch({ type: "open-drawer", content: { kind: "implement" } });
  }

  const implementPane = {
    onImplement: chat.implementTicket,
    settingsOpen: state.drawer?.kind === "implement",
    onImplementSettings: toggleImplementSettings,
  };
  const drawerNode =
    state.drawer !== null && drawerShown(state) ? (
      <DrawerHost drawer={state.drawer} onClose={closeDrawer} onDirty={setDirty} />
    ) : null;
  const jiraPane = (
    <JiraTickets
      status={setup.jira}
      onBack={() => dispatch({ type: "close-jira" })}
      onSetup={() => dispatch({ type: "edit-setup" })}
      {...implementPane}
    />
  );
  const clickupPane = (
    <ClickUpTasks
      status={setup.clickup}
      onBack={() => dispatch({ type: "close-clickup" })}
      onSetup={() => dispatch({ type: "edit-setup" })}
      {...implementPane}
    />
  );
  const githubPrsPane = (
    <GitHubPrs
      status={setup.github}
      onBack={() => dispatch({ type: "close-github-prs" })}
      onSetup={() => dispatch({ type: "edit-setup" })}
      reviewPhase={(checkout, prompt) => reviewPhase(state.chats[checkout], prompt)}
      onReview={chat.startReview}
      onOpenChat={(checkout) => void session.openChat(checkout)}
      onWatch={session.watchRepo}
      onReviewsDir={async (change) => {
        const result =
          change === "pick"
            ? await window.flow.invoke("flow:github.pickReviewsDir", {})
            : await window.flow.invoke("flow:github.resetReviewsDir", {});
        if (result.ok) setup.setGithub(result.value);
        return result;
      }}
    />
  );
  const githubProjectsPane = (
    <GitHubProjects
      status={setup.github}
      onBack={() => dispatch({ type: "close-github-projects" })}
      onSetup={() => dispatch({ type: "edit-setup" })}
      {...implementPane}
    />
  );
  const customAgentsPane = settings === null ? null : (
    <CustomAgents
      settings={settings}
      onBack={() => dispatch({ type: "close-custom-agents" })}
      onChanged={() => void session.refreshRepos()}
      onStart={chat.startCustomAgent}
      onOpenChat={chat.reopenAgentChat}
      onDeleteChat={chat.deleteAgentChat}
    />
  );
  const openPane = PANE_KEYS.find((key) => state[key]);
  const sidePane = (() => {
    switch (screen) {
      case "jira":
        return jiraPane;
      case "clickup":
        return clickupPane;
      case "githubPrs":
        return githubPrsPane;
      case "githubProjects":
        return githubProjectsPane;
      case "customAgents":
        return customAgentsPane;
      default:
        return null;
    }
  })();
  const chatPane = repo !== null && settings !== null ? (
    <ChatPane
      repoName={repo}
      settings={settings}
      state={state}
      otherModels={setup.otherModels}
      pending={pending}
      hasSidebar={hasSidebar}
      github={setup.github}
      clickup={setup.clickup}
      fruit={fruitFor(repo)}
      dispatch={dispatch}
      sendRepo={chat.sendRepo}
      stop={chat.stop}
      saveSettings={setup.saveSettings}
      resetChat={chat.resetChat}
      loadWorktreeBranches={chat.loadWorktreeBranches}
      addWorktree={chat.addWorktree}
      openInCursor={chat.openInCursor}
      answer={chat.answer}
      skip={chat.skip}
      retryFor={chat.retryFor}
    />
  ) : null;
  const builderApi: BuilderApi = {
    slice: (name) => state.chats[name] ?? emptySlice(),
    models: state.models,
    defaultModel: state.settings?.model ?? "",
    start: chat.startBuilder,
    send: (name, text) => chat.sendRepo(name, text, { restoreDraft: false }),
    stop: chat.stopRepo,
    answer: chat.answerIn,
    skip: chat.skipIn,
    dismissBanner: (name) => dispatch({ type: "dismiss-banner", repo: name }),
    clearProposal: (name) => dispatch({ type: "set-proposal", repo: name, draft: null }),
    setModel: chat.setBuilderModel,
    discard: chat.discardBuilder,
  };
  const instructionsPane = repo !== null ? (
    <InstructionsPane
      repoName={repo}
      builder={builderApi}
      state={state}
      dispatch={dispatch}
      retryFor={chat.retryFor}
      refreshInstructions={chat.refreshInstructions}
    />
  ) : null;

  return (
    <div className="app">
      <div className="stripe" />
      {screen === "loading" || settings === null ? (
        <p className="loading">Opening…</p>
      ) : screen === "setup" ? (
        <>
          {state.banner ? (
            <BannerView
              banner={state.banner}
              onDismiss={() => {
                if (state.view.kind !== "repo") return;
                dispatch({ type: "dismiss-banner", repo: state.view.repo });
              }}
            />
          ) : null}
          <Setup
            settings={settings}
            listOf={(id) => (id === settings.provider ? { models: state.models, error: state.modelsError } : setup.otherModels)}
            pending={pending}
            repos={state.repos}
            locked={anyBusy(state)}
            onSaveKey={setup.saveKey}
            onClearKey={setup.clearKey}
            onPickFolder={setup.pickFolder}
            onModel={(id, model) => setup.saveSettings({ model, modelProvider: id })}
            onProvider={(provider) => void setup.saveSettings({ provider })}
            onReload={setup.reloadModels}
            onTheme={(theme) => void setup.saveSettings({ theme })}
            onMode={(mode) => void setup.saveSettings({ mode })}
            onBack={
              settings.setupComplete
                ? () => {
                    setup.setJiraMessage(null);
                    setup.setClickupMessage(null);
                    setup.setGithubMessage(null);
                    dispatch({ type: "close-setup" });
                  }
                : null
            }
            backLabel={openPane === undefined ? "Back to chat" : BACK_LABEL[openPane]}
            jira={jiraSetup}
            clickup={clickupSetup}
            github={githubSetup}
          />
        </>
      ) : hasSidebar ? (
        <div className="shell">
          <RepoSidebar
            rows={rows}
            fruits={assignedFruits.fruits}
            pending={pending}
            jiraActive={state.jiraOpen}
            clickup={clickupReady(setup.clickup)}
            clickupActive={state.clickupOpen}
            githubPrs={prsReady(setup.github)}
            githubProjects={projectsReady(setup.github)}
            prsActive={state.githubPrsOpen}
            projectsActive={state.githubProjectsOpen}
            onOpen={(name) => void session.openChat(name)}
            onOpenSide={(name) => void session.openSide(name)}
            onNew={() => dispatch({ type: "open-home" })}
            onCleanup={() => void openCleanup()}
            onJira={() => dispatch({ type: "open-jira" })}
            onClickup={() => dispatch({ type: "open-clickup" })}
            onGithubPrs={() => dispatch({ type: "open-github-prs" })}
            onGithubProjects={() => dispatch({ type: "open-github-projects" })}
            customAgentsActive={state.customAgentsOpen}
            onCustomAgents={() => dispatch({ type: "open-custom-agents" })}
            rulesActive={screen === "instructions"}
            rulesEnabled={rulesRepo(state) !== null}
            onRules={() => dispatch({ type: "open-instructions" })}
            onSettings={() => dispatch({ type: "edit-setup" })}
            onCloseAgentChat={(name) => void chat.closeAgentChat(name)}
            onRemove={(name) => {
              const row = state.repos.find((item) => item.name === name);
              if (row?.worktree) void chat.removeWorktree(name);
              else void chat.resetChat(name);
            }}
            onOpenFolder={(name) => void chat.openInCursor(name, "editor")}
          />
          {sidePane !== null
            ? sidePane
            : screen === "home"
              ? home
              : screen === "instructions" && instructionsPane !== null
                ? instructionsPane
                : sideThread !== null
                  ? sideThread
                  : chatPane}
          {drawerNode}
          {cleanupOpen ? (
            <WorktreeCleanupDialog
              candidates={cleanupCandidates}
              onClose={() => setCleanupOpen(false)}
              onClean={(ids) => chat.cleanSelected(ids)}
            />
          ) : null}
        </div>
      ) : sidePane !== null ? (
        <div className="shell">
          {sidePane}
          {drawerNode}
        </div>
      ) : screen === "instructions" && instructionsPane !== null ? (
        instructionsPane
      ) : chatPane !== null ? (
        chatPane
      ) : (
        home
      )}
    </div>
  );
}

function BannerView({ banner, onDismiss }: { banner: Banner; onDismiss: () => void }) {
  return (
    <div className="banners">
      <div className="banner" role="status">
        <strong>{banner.title}</strong>
        {banner.body}
        <span className="actions">
          <button type="button" className="btn" onClick={onDismiss}>
            Dismiss
          </button>
        </span>
      </div>
    </div>
  );
}
