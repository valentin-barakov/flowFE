import { useState } from "react";
import { Bot } from "../chat/Bot.js";
import { ClickUpIcon } from "../chat/ClickUpIcon.js";
import { CursorIcon } from "../chat/CursorIcon.js";
import { GitHubIcon } from "../chat/GitHubIcon.js";
import { JiraIcon } from "../chat/JiraIcon.js";
import type { ChatFruit } from "../chat/fruits.js";
import type { SidebarRow } from "../state.js";

type RepoSidebarProps = {
  rows: SidebarRow[];
  fruits: readonly ChatFruit[];
  pending: boolean;
  jiraActive: boolean;
  /** Show the ClickUp button. True only while a token and a workspace are saved. */
  clickup: boolean;
  clickupActive: boolean;
  /** Show the Pull requests button. True only while the repos token is saved. */
  githubPrs: boolean;
  /** Show the Projects button. True only while the Projects token is saved. */
  githubProjects: boolean;
  prsActive: boolean;
  projectsActive: boolean;
  onOpen: (name: string) => void;
  onOpenSide: (name: string) => void;
  onNew: () => void;
  onCleanup: () => void;
  onJira: () => void;
  onClickup: () => void;
  onGithubPrs: () => void;
  onGithubProjects: () => void;
  customAgentsActive: boolean;
  onCustomAgents: () => void;
  rulesActive: boolean;
  /** False when the workspace has no repo whose rules can be edited. */
  rulesEnabled: boolean;
  onRules: () => void;
  onSettings: () => void;
  /** Hides an agent chat's row and keeps the conversation. */
  onCloseAgentChat: (name: string) => void;
  onRemove: (name: string) => void;
  onOpenFolder: (name: string) => void;
};

export function RepoSidebar({
  rows,
  fruits,
  pending,
  jiraActive,
  clickup,
  clickupActive,
  githubPrs,
  githubProjects,
  prsActive,
  projectsActive,
  onOpen,
  onOpenSide,
  onNew,
  onCleanup,
  onJira,
  onClickup,
  onGithubPrs,
  onGithubProjects,
  customAgentsActive,
  onCustomAgents,
  rulesActive,
  rulesEnabled,
  onRules,
  onSettings,
  onCloseAgentChat,
  onRemove,
  onOpenFolder,
}: RepoSidebarProps) {
  const [confirmName, setConfirmName] = useState<string | null>(null);
  const confirming = rows.find((row) => row.name === confirmName) ?? null;
  const confirmBlocked = confirming === null || confirming.status === "running" || confirming.status === "waiting" || pending;

  return (
    <aside className="sidebar">
      <div className="sidebar-scroll">
        <button type="button" className="btn" onClick={onNew}>
          New chat
        </button>
        <button type="button" className="btn" onClick={onCleanup}>
          Clean up worktrees
        </button>
        <button type="button" className="btn mark-btn" aria-current={jiraActive ? "page" : undefined} onClick={onJira}>
          <JiraIcon />
          Jira
        </button>
        {clickup ? (
          <button type="button" className="btn mark-btn" aria-current={clickupActive ? "page" : undefined} onClick={onClickup}>
            <ClickUpIcon />
            ClickUp
          </button>
        ) : null}
        {githubPrs ? (
          <button type="button" className="btn mark-btn" aria-current={prsActive ? "page" : undefined} onClick={onGithubPrs}>
            <GitHubIcon />
            Pull requests
          </button>
        ) : null}
        {githubProjects ? (
          <button type="button" className="btn mark-btn" aria-current={projectsActive ? "page" : undefined} onClick={onGithubProjects}>
            <GitHubIcon />
            Projects
          </button>
        ) : null}
        <button type="button" className="btn mark-btn" aria-current={customAgentsActive ? "page" : undefined} onClick={onCustomAgents}>
          Agents
        </button>
        <ul className="repo-list">
          {rows.map((row, index) => {
            const blocked = row.status === "running" || row.status === "waiting" || pending;
            return (
              <li key={row.name} className="repo-item">
                <div className="repo-line">
                  <button
                    type="button"
                    className={row.active ? "repo-row active" : "repo-row"}
                    aria-current={row.active ? "page" : undefined}
                    onClick={() => onOpen(row.name)}
                  >
                    <span className="sr">{statusText(row.status)}</span>
                    <Bot kind="agent" fruit={fruits[index] ?? "mango"} running={row.status === "running"} />
                    <span className="repo-name">{row.label}</span>
                    {row.unseen ? <span className="unseen">new</span> : null}
                    <span className={`dot ${row.status}`} />
                  </button>
                  <button
                    type="button"
                    className="btn icon-btn repo-cursor"
                    title={`Open ${row.label} in Cursor`}
                    aria-label={`Open ${row.label} in Cursor`}
                    onClick={() => onOpenFolder(row.name)}
                  >
                    <CursorIcon />
                  </button>
                  <button
                    type="button"
                    className="btn icon-btn repo-remove"
                    title={row.agent ? `Close ${row.label}` : `Remove ${row.label}`}
                    aria-label={row.agent ? `Close ${row.label}` : `Remove ${row.label}`}
                    disabled={blocked}
                    onClick={() => setConfirmName(row.name)}
                  >
                    <TrashIcon />
                  </button>
                </div>
                {row.side ? (
                  <button
                    type="button"
                    className={row.side.active ? "repo-row side-row active" : "repo-row side-row"}
                    aria-current={row.side.active ? "page" : undefined}
                    onClick={() => onOpenSide(row.name)}
                  >
                    <span className="sr">Running</span>
                    <Bot kind="agent" fruit={fruits[index] ?? "mango"} running />
                    <span className="repo-name">{row.side.role === "review" ? "Reviewer" : "Architect"}</span>
                    <span className="dot running" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
      <div className="sidebar-foot">
        <span title={rulesEnabled ? "Rules and skills" : "No repo to edit"}>
          <button
            type="button"
            className="btn icon-btn"
            aria-label="Rules and skills"
            aria-current={rulesActive ? "page" : undefined}
            disabled={!rulesEnabled}
            onClick={onRules}
          >
            <RulesIcon />
          </button>
        </span>
        <button type="button" className="btn icon-btn" title="Settings" aria-label="Settings" onClick={onSettings}>
          <SettingsIcon />
        </button>
      </div>
      {confirming ? (
        <div className="dialog-back">
          <div className="dialog" role="dialog" aria-labelledby="remove-title">
            <h2 id="remove-title">{confirming.agent ? "Close chat" : "Remove chat"}</h2>
            <p>
              {confirming.agent
                ? `This takes ${confirming.label} off the list. The conversation is kept: open Agents and pick the agent to find it under Past chats.`
                : confirming.inPlace
                  ? `Close this chat? Your repos are not changed.`
                  : confirming.group
                  ? `This deletes the checkout of every repo in ${confirming.label} when none of them has uncommitted changes. If one does, nothing is deleted. The branches stay.`
                  : confirming.worktree
                    ? `This deletes the checkout for ${confirming.label} when it has no uncommitted changes. The branch stays. A checkout with uncommitted changes is kept.`
                    : `This clears the conversation for ${confirming.label} and takes it off the list. The next message starts a new agent.`}
            </p>
            <div className="actions">
              <button type="button" className="btn" onClick={() => setConfirmName(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={confirming.agent ? "btn" : "btn danger"}
                disabled={confirmBlocked}
                onClick={() => {
                  const name = confirming.name;
                  setConfirmName(null);
                  if (confirming.agent) onCloseAgentChat(name);
                  else onRemove(name);
                }}
              >
                {confirming.agent || confirming.inPlace ? "Close chat" : "Remove chat"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </aside>
  );
}

function RulesIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.4h5.1L12.6 5.8V13.6H4z" />
      <path d="M9.1 2.4V5.8h3.5" />
      <path d="M6 8.2h4M6 10.6h4" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4.2h12M2 8h12M2 11.8h12" />
      <circle cx="5.2" cy="4.2" r="1.35" />
      <circle cx="10.8" cy="8" r="1.35" />
      <circle cx="6.4" cy="11.8" r="1.35" />
    </svg>
  );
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

function statusText(status: SidebarRow["status"]): string {
  if (status === "running") return "Running";
  if (status === "waiting") return "Waiting";
  if (status === "error") return "Error";
  return "Idle";
}
