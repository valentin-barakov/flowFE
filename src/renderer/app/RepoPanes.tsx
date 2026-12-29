import type { Dispatch } from "react";
import { isAgentChatId } from "../../shared/custom-agents.js";
import type { AgentMode, Answers, ClickupStatus, Failure, GithubStatus, Settings, Theme } from "../../shared/ipc.js";
import { clickupReady } from "../../shared/clickup.js";
import { projectsReady, prsReady } from "../../shared/github.js";
import { Chat } from "../chat/Chat.js";
import { agentOptions, chatAgent, chatModel } from "../chat/chat-agent.js";
import type { ChatFruit } from "../chat/fruits.js";
import type { BuilderApi } from "../instructions/builder-api.js";
import { Instructions } from "../instructions/Instructions.js";
import { anyBusy, canRetry, emptySlice, type Action, type AppState } from "../state.js";

type ChatPaneProps = {
  repoName: string;
  settings: Settings;
  state: AppState;
  /** The model list of the agent that is not the Setup agent. */
  otherModels: { models: AppState["models"]; error: string | null };
  pending: boolean;
  hasSidebar: boolean;
  github: GithubStatus | null;
  clickup: ClickupStatus | null;
  fruit: ChatFruit;
  dispatch: Dispatch<Action>;
  sendRepo: (repo: string, text: string) => Promise<Failure | null>;
  stop: () => Promise<void>;
  saveSettings: (partial: { mode?: AgentMode; theme?: Theme }) => Promise<boolean>;
  resetChat: (repo: string) => Promise<void>;
  loadWorktreeBranches: (repo: string) => Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] } | string>;
  addWorktree: (repo: string, branch: string, create: boolean) => Promise<string | null>;
  openInCursor: (repo: string, target: "agent" | "editor") => Promise<void>;
  answer: (questionId: string, answers: Answers) => Promise<string | null>;
  skip: (questionId: string) => Promise<string | null>;
  retryFor: (repo: string) => void;
};

export function ChatPane({
  repoName,
  settings,
  state,
  otherModels,
  pending,
  hasSidebar,
  github,
  clickup,
  fruit,
  dispatch,
  sendRepo,
  stop,
  saveSettings,
  resetChat,
  loadWorktreeBranches,
  addWorktree,
  openInCursor,
  answer,
  skip,
  retryFor,
}: ChatPaneProps) {
  const slice = state.chats[repoName] ?? emptySlice();
  const row = state.repos.find((item) => item.name === repoName);
  const agent = chatAgent(row, slice.providerChoice, settings);
  // The list of the agent that answers this chat. Setup keeps the list of the default agent, and the other one is loaded for this pane.
  const list = agent.provider === settings.provider ? { models: state.models, error: state.modelsError } : otherModels;
  const model = chatModel(row, slice.modelChoice, agent.provider, settings, list.models);
  return (
    <Chat
      repoName={repoName}
      heading={row?.label ?? repoName}
      workspaceBusy={anyBusy(state)}
      folder={settings.folder ?? ""}
      model={model}
      mode={settings.mode}
      models={list.models}
      modelsError={list.error}
      theme={settings.theme}
      items={slice.items}
      chatState={slice.chatState}
      draft={slice.draft}
      notice={slice.notice}
      banner={slice.banner}
      pending={pending}
      canRetry={canRetry(slice)}
      instructionsPending={slice.instructionsPending}
      onDraft={(draft) => dispatch({ type: "draft", repo: repoName, draft })}
      onSend={() => {
        const text = slice.draft.trim();
        if (text === "") return;
        void sendRepo(repoName, text);
      }}
      onStop={() => void stop()}
      onTheme={(theme) => void saveSettings({ theme })}
      onMode={(mode) => void saveSettings({ mode })}
      onModel={(id) => dispatch({ type: "chat-model", repo: repoName, model: id })}
      agent={agent}
      agentOptions={agentOptions(settings)}
      onAgent={(provider) => dispatch({ type: "chat-provider", repo: repoName, provider })}
      onReset={() => void resetChat(repoName)}
      onWorktreeBranches={() => loadWorktreeBranches(repoName)}
      onWorktreeAdd={(branch, create) => addWorktree(repoName, branch, create)}
      onSetup={() => dispatch({ type: "edit-setup" })}
      onInstructions={() => dispatch({ type: "open-instructions" })}
      onJira={hasSidebar ? null : () => dispatch({ type: "open-jira" })}
      onClickup={hasSidebar || !clickupReady(clickup) ? null : () => dispatch({ type: "open-clickup" })}
      onGithubPrs={hasSidebar || !prsReady(github) ? null : () => dispatch({ type: "open-github-prs" })}
      onGithubProjects={hasSidebar || !projectsReady(github) ? null : () => dispatch({ type: "open-github-projects" })}
      agentChat={isAgentChatId(repoName)}
      groupChat={row?.members !== undefined}
      onCustomAgents={() => dispatch({ type: "open-custom-agents" })}
      onOpenAgent={() => void openInCursor(repoName, "agent")}
      onOpenFolder={hasSidebar ? null : () => void openInCursor(repoName, "editor")}
      onDismiss={() => dispatch({ type: "dismiss-banner", repo: repoName })}
      onRetry={() => retryFor(repoName)}
      onBannerSetup={() => dispatch({ type: "edit-setup" })}
      onAnswer={answer}
      onSkip={skip}
      fruit={fruit}
      contextTokens={slice.contextTokens}
      contextWindow={slice.contextWindow}
    />
  );
}

type InstructionsPaneProps = {
  repoName: string;
  builder: BuilderApi;
  state: AppState;
  dispatch: Dispatch<Action>;
  retryFor: (repo: string) => void;
  refreshInstructions: () => Promise<boolean>;
};

export function InstructionsPane({ repoName, builder, state, dispatch, retryFor, refreshInstructions }: InstructionsPaneProps) {
  const slice = state.chats[repoName] ?? emptySlice();
  return (
    <Instructions
      repo={repoName}
      builder={builder}
      showScope={repoName !== "." && !isAgentChatId(repoName)}
      defaultTool={
        chatAgent(
          state.repos.find((item) => item.name === repoName),
          slice.providerChoice,
          { provider: state.settings?.provider ?? "cursor" },
        ).provider
      }
      banner={slice.banner}
      canRetry={canRetry(slice)}
      onBack={() => dispatch({ type: "close-instructions" })}
      onChanged={refreshInstructions}
      onDismiss={() => dispatch({ type: "dismiss-banner", repo: repoName })}
      onRetry={() => retryFor(repoName)}
      onSetup={() => dispatch({ type: "edit-setup" })}
    />
  );
}
