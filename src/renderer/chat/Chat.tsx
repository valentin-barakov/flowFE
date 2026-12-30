import { useMemo, useState } from "react";
import type { AgentMode, Answers, ChatStateName, Theme } from "../../shared/ipc.js";
import type { ProviderId } from "../../shared/providers.js";
import type { Banner, Item, ModelChoice } from "../state.js";
import { ModeSwitch, modelChoices, ThemeSwitch } from "../setup/Setup.js";
import { BeerGlass } from "./BeerGlass.js";
import { BlockView } from "./BlockView.js";
import { agentOptionLabel, type AgentOption, type ChatAgent, type ChatModel } from "./chat-agent.js";
import { WorktreeDialog } from "./WorktreeDialog.js";
import { Bot } from "./Bot.js";
import { ClickUpIcon } from "./ClickUpIcon.js";
import { CursorIcon } from "./CursorIcon.js";
import { GitHubIcon } from "./GitHubIcon.js";
import { JiraIcon } from "./JiraIcon.js";
import { MentionComposer } from "./MentionComposer.js";
import { OpenFileProvider } from "../markdown/open-file-context.js";
import { useOpenFile } from "../markdown/use-open-file.js";
import type { ChatFruit } from "./fruits.js";
import { buildBlocks } from "./segments.js";
import { useStickToBottom } from "./use-stick-to-bottom.js";

type ChatProps = {
  repoName: string;
  heading: string;
  workspaceBusy: boolean;
  folder: string;
  /** The chat's own model, and what the default stands for. */
  model: ChatModel;
  mode: AgentMode;
  models: ModelChoice[];
  /** Why the model list is empty, when it could not be read. */
  modelsError: string | null;
  theme: Theme;
  items: Item[];
  chatState: ChatStateName;
  draft: string;
  notice: string | null;
  banner: Banner | null;
  pending: boolean;
  canRetry: boolean;
  instructionsPending: boolean;
  onDraft: (draft: string) => void;
  onSend: () => void;
  onStop: () => void;
  onTheme: (theme: Theme) => void;
  onMode: (mode: AgentMode) => void;
  onModel: (model: string) => void;
  /** The agent that answers this chat, and whether the user can still change it from here. */
  agent: ChatAgent;
  agentOptions: AgentOption[];
  onAgent: (provider: ProviderId) => void;
  onReset: () => void;
  onWorktreeBranches: () => Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] } | string>;
  onWorktreeAdd: (branch: string, create: boolean) => Promise<string | null>;
  onSetup: () => void;
  onInstructions: () => void;
  /** Null when the left menu already has the Jira button. */
  onJira: (() => void) | null;
  /** Null when the left menu has the button, or ClickUp is not set up. */
  onClickup: (() => void) | null;
  /** Null when the left menu has the button, or the repos token is not saved. */
  onGithubPrs: (() => void) | null;
  /** Null when the left menu has the button, or the Projects token is not saved. */
  onGithubProjects: (() => void) | null;
  agentChat: boolean;
  /** True for a worktree chat that covers several repos. */
  groupChat: boolean;
  onCustomAgents: () => void;
  onOpenAgent: () => void;
  /** Null when the left menu already has the folder button. */
  onOpenFolder: (() => void) | null;
  onDismiss: () => void;
  onRetry: () => void;
  onBannerSetup: () => void;
  onAnswer: (questionId: string, answers: Answers) => Promise<string | null>;
  onSkip: (questionId: string) => Promise<string | null>;
  fruit: ChatFruit;
  contextTokens: number | null;
  contextWindow: number | null;
};

export function Chat(props: ChatProps) {
  const busy = props.chatState === "streaming" || props.chatState === "stopping" || props.chatState === "awaitingAnswer";
  const { threadRef, onScroll } = useStickToBottom(props.items, props.chatState);
  const waiting = props.chatState === "awaitingAnswer";
  const liveId = busy ? lastAgent(props.items) : null;
  const blocks = useMemo(() => buildBlocks(props.items), [props.items]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const files = useOpenFile(props.repoName);
  const choices = modelChoices(props.models, props.model.value === "" ? null : props.model.value);
  const defaultLabel = props.models.find((model) => model.id === props.model.fallback)?.label ?? props.model.fallback;
  // The model that answers. A saved one that the list no longer has is skipped, as main does.
  const answering = props.model.value === "" || props.model.note !== "" ? props.model.fallback : props.model.value;

  return (
    <section className="chat">
      <div className="thread-head">
        <Bot kind="agent" fruit={props.fruit} running={busy} />
        <div className="titles">
          <h2>Mango</h2>
          <span className="meta" title={props.heading}>
            {props.heading === "." || props.heading === "" ? folderName(props.folder) : props.heading}
          </span>
        </div>
        <div className="spacer">
          <BeerGlass inputTokens={props.contextTokens} windowTokens={props.contextWindow} />
          <label className="sr" htmlFor="header-agent">
            Agent
          </label>
          <select
            id="header-agent"
            className="model-picker"
            value={props.agent.provider}
            title={props.agent.fixed ? props.agent.note : "The agent that answers this chat. The first message fixes it."}
            disabled={props.agent.fixed || busy || props.pending}
            onChange={(event) => props.onAgent(event.target.value as ProviderId)}
          >
            {props.agentOptions.map((option) => (
              <option key={option.id} value={option.id} disabled={!option.ready && option.id !== props.agent.provider}>
                {agentOptionLabel(option)}
              </option>
            ))}
          </select>
          <ModeSwitch mode={props.mode} disabled={busy || props.workspaceBusy || props.pending} onMode={props.onMode} />
          <label className="sr" htmlFor="header-model">
            Model
          </label>
          <select
            id="header-model"
            className="model-picker"
            value={props.model.value}
            title={props.model.note || props.modelsError || "The model of this chat. It applies from the next message."}
            disabled={busy || props.pending || choices.length === 0}
            onChange={(event) => props.onModel(event.target.value)}
          >
            <option value="">{defaultLabel === "" ? "Default" : `${defaultLabel} (default)`}</option>
            {choices.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
          <ThemeSwitch theme={props.theme} onTheme={props.onTheme} />
          {props.agentChat || props.groupChat ? null : (
            <button
              type="button"
              className="btn"
              title="New worktree"
              disabled={busy || props.pending}
              onClick={() => setWorktreeOpen(true)}
            >
              New worktree
            </button>
          )}
          <button type="button" className="btn mark-btn" onClick={props.onCustomAgents}>
            Agents
          </button>
          <button
            type="button"
            className="btn icon-btn"
            title="Reset chat"
            aria-label="Reset chat"
            disabled={busy || props.pending}
            onClick={() => setConfirmReset(true)}
          >
            <TrashIcon />
          </button>
          {props.onJira ? (
            <button type="button" className="btn mark-btn" onClick={props.onJira}>
              <JiraIcon />
              Jira
            </button>
          ) : null}
          {props.onClickup ? (
            <button type="button" className="btn mark-btn" onClick={props.onClickup}>
              <ClickUpIcon />
              ClickUp
            </button>
          ) : null}
          {props.onGithubPrs ? (
            <button type="button" className="btn mark-btn" onClick={props.onGithubPrs}>
              <GitHubIcon />
              Pull requests
            </button>
          ) : null}
          {props.onGithubProjects ? (
            <button type="button" className="btn mark-btn" onClick={props.onGithubProjects}>
              <GitHubIcon />
              Projects
            </button>
          ) : null}
          <button type="button" className="btn" onClick={props.onInstructions}>
            Rules
          </button>
          <button
            type="button"
            className="btn icon-btn"
            title="Setup"
            aria-label="Setup"
            disabled={busy || props.workspaceBusy}
            onClick={props.onSetup}
          >
            <GearIcon />
          </button>
          {props.onOpenFolder ? (
            <button
              type="button"
              className="btn icon-btn"
              title="Open folder in Cursor"
              aria-label="Open folder in Cursor"
              onClick={props.onOpenFolder}
            >
              <CursorIcon />
            </button>
          ) : null}
          <button
            type="button"
            className="btn icon-btn"
            title="Open agent in Cursor"
            aria-label="Open agent in Cursor"
            onClick={props.onOpenAgent}
          >
            <CursorIcon />
          </button>
        </div>
      </div>
      {confirmReset ? (
        <div className="dialog-back">
          <div className="dialog" role="dialog" aria-labelledby="reset-title">
            <h2 id="reset-title">Reset chat</h2>
            <p>This clears the conversation for this repo. The next message starts a new agent.</p>
            <div className="actions">
              <button type="button" className="btn" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  setConfirmReset(false);
                  props.onReset();
                }}
              >
                Reset chat
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {worktreeOpen ? (
        <WorktreeDialog
          onClose={() => setWorktreeOpen(false)}
          load={props.onWorktreeBranches}
          onAdd={props.onWorktreeAdd}
        />
      ) : null}
      {props.banner ? (
        <div className="banners">
          <div className="banner" role="status">
            <strong>{props.banner.title}</strong>
            {props.banner.body}
            <span className="actions">
              {props.canRetry ? (
                <button type="button" className="btn" onClick={props.onRetry}>
                  Retry
                </button>
              ) : null}
              {props.banner.setup ? (
                <button type="button" className="btn" onClick={props.onBannerSetup}>
                  Setup
                </button>
              ) : null}
              <button type="button" className="btn" onClick={props.onDismiss}>
                Dismiss
              </button>
            </span>
          </div>
        </div>
      ) : null}
      <OpenFileProvider markdown={files.markdown} code={files.code}>
        <div
          className="thread"
          ref={threadRef}
          aria-label="Conversation"
          onScroll={onScroll}
        >
          {props.items.length === 0 ? (
            <div className="empty">
              <Bot kind="agent" fruit={props.fruit} large />
              <h2>No messages yet</h2>
              <p>
                Messages start here. {props.agentChat ? "The agent works in your workspace folder." : "The agent works in this repo."}
              </p>
            </div>
          ) : (
            blocks.map((block) => (
              <BlockView
                key={block.key}
                block={block}
                liveId={liveId}
                models={props.models}
                selectedModel={answering}
                stopping={props.chatState === "stopping"}
                waiting={waiting}
                fruit={props.fruit}
                onAnswer={props.onAnswer}
                onSkip={props.onSkip}
              />
            ))
          )}
        </div>
      </OpenFileProvider>
      {files.message !== null ? (
        <p className="notice" role="status" data-testid="markdown-open-notice">
          {files.message}
        </p>
      ) : null}
      {waiting ? <p className="notice">The agent is waiting for an answer.</p> : null}
      {props.instructionsPending ? <p className="notice">Saved rules and skills apply to the next message.</p> : null}
      {props.notice ? <p className="notice">{props.notice}</p> : null}
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) props.onSend();
        }}
      >
        <label className="sr" htmlFor="draft">
          Message
        </label>
        <MentionComposer
          id="draft"
          value={props.draft}
          repos={[]}
          skillChats={[props.repoName]}
          provider={props.agent.provider}
          disabled={busy}
          placeholder="Message Mango"
          onChange={props.onDraft}
          onSend={props.onSend}
        />
        {busy ? (
          <button type="button" className="btn danger" disabled={props.chatState === "stopping"} onClick={props.onStop}>
            {props.chatState === "stopping" ? "Stopping…" : "Stop"}
          </button>
        ) : (
          <button type="submit" className="btn primary" disabled={props.pending || props.draft.trim() === ""}>
            Send
          </button>
        )}
      </form>
    </section>
  );
}

function lastAgent(items: readonly Item[]): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.role === "agent") return item.id;
  }
  return null;
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.2 4.4h9.6" />
      <path d="M6.3 4.4V3.2a.7.7 0 0 1 .7-.7h2a.7.7 0 0 1 .7.7v1.2" />
      <path d="M4.5 4.4l.5 8a.8.8 0 0 0 .8.7h4.4a.8.8 0 0 0 .8-.7l.5-8" />
      <path d="M6.8 6.7v3.8M9.2 6.7v3.8" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4.2h12M2 8h12M2 11.8h12" />
      <circle cx="5.2" cy="4.2" r="1.35" />
      <circle cx="10.8" cy="8" r="1.35" />
      <circle cx="6.4" cy="11.8" r="1.35" />
    </svg>
  );
}

function folderName(folder: string): string {
  const parts = folder.split("/").filter((part) => part !== "");
  return parts[parts.length - 1] ?? folder;
}
