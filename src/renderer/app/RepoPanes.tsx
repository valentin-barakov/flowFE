import type { Dispatch } from "react";
import { isAgentChatId } from "../../shared/custom-agents.js";
import type { AgentMode, Answers, ClickupStatus, Failure, GithubStatus, Settings, Theme } from "../../shared/ipc.js";
import { clickupReady } from "../../shared/clickup.js";
import { projectsReady, prsReady } from "../../shared/github.js";
import { Chat } from "../chat/Chat.js";
import type { ChatFruit } from "../chat/fruits.js";
import type { BuilderApi } from "../instructions/builder-api.js";
import { Instructions } from "../instructions/Instructions.js";
import { anyBusy, canRetry, emptySlice, type Action, type AppState } from "../state.js";

/**
 * The header model of an agent chat. Main sends with the agent's own model when it is in the models list
 * and with the app model otherwise (`resolveModel` in chat-session.ts), so the header shows the same.
 */
function agentModelLock(
  agentModel: string | undefined,
  appModel: string | null,
  models: AppState["models"],
): { value: string; note: string } | null {
  if (agentModel === undefined) return null;
  if (models.some((item) => item.id === agentModel)) {
    return { value: agentModel, note: "This agent's model. Change it on the Agents screen." };
  }
  return {
    value: appModel ?? "",
    note: `This agent's model (${agentModel}) is not in the model list, so the app model is used. Change it on the Agents screen.`,
  };
}

type ChatPaneProps = {
  repoName: string;
  settings: Settings;
  state: AppState;
  pending: boolean;
  hasSidebar: boolean;
  github: GithubStatus | null;
  clickup: ClickupStatus | null;
  fruit: ChatFruit;
  dispatch: Dispatch<Action>;
  sendRepo: (repo: string, text: string) => Promise<Failure | null>;
  stop: () => Promise<void>;
  saveSettings: (partial: { model?: string; mode?: AgentMode; theme?: Theme }) => Promise<boolean>;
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
  return (
    <Chat
      repoName={repoName}
      heading={state.repos.find((item) => item.name === repoName)?.label ?? repoName}
      workspaceBusy={anyBusy(state)}
      folder={settings.folder ?? ""}
      model={settings.model ?? ""}
      modelLock={agentModelLock(state.repos.find((item) => item.name === repoName)?.agentModel, settings.model, state.models)}
      mode={settings.mode}
      models={state.models}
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
      onModel={(model) => saveSettings({ model })}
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
      groupChat={state.repos.find((item) => item.name === repoName)?.members !== undefined}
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
