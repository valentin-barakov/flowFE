import type { AgentMode, Settings, Theme } from "../../shared/ipc.js";
import { PROVIDER_IDS, type ProviderId } from "../../shared/providers.js";
import { Bot } from "../chat/Bot.js";
import type { ModelChoice } from "../state.js";
import { AgentSetup, ProviderSwitch } from "./AgentSetup.js";
import { ClickUpSetup, type ClickUpSetupProps } from "./ClickUpSetup.js";
import { GitHubSetup, type GitHubSetupProps } from "./GitHubSetup.js";
import { JiraSetup, type JiraSetupProps } from "./JiraSetup.js";

type SetupProps = {
  settings: Settings;
  /** The model list of one agent. */
  listOf: (id: ProviderId) => { models: ModelChoice[]; error: string | null };
  pending: boolean;
  repos: { name: string }[];
  locked: boolean;
  onSaveKey: (key: string) => Promise<boolean>;
  onClearKey: () => Promise<void>;
  onPickFolder: () => Promise<void>;
  onModel: (id: ProviderId, model: string) => Promise<boolean>;
  onProvider: (provider: ProviderId) => void;
  onReload: () => void;
  onTheme: (theme: Theme) => void;
  onMode: (mode: AgentMode) => void;
  onBack: (() => void) | null;
  backLabel: string;
  jira: JiraSetupProps;
  clickup: ClickUpSetupProps;
  github: GitHubSetupProps;
};

export function Setup({ settings, listOf, pending, repos, locked, onSaveKey, onClearKey, onPickFolder, onModel, onProvider, onReload, onTheme, onMode, onBack, backLabel, jira, clickup, github }: SetupProps) {
  return (
    <div className="setup">
      <form className="form" onSubmit={(event) => event.preventDefault()}>
        <div className="setup-head">
          <Bot kind="agent" large />
          <div className="setup-title-row">
            <h2>Set up Mango</h2>
            <ThemeSwitch theme={settings.theme} onTheme={onTheme} />
          </div>
          <p className="lead">Keys stay on this Mac. The app shows that a key is set, and never the key itself.</p>
        </div>

        <section className="setup-field">
          <label>Default agent</label>
          <ProviderSwitch provider={settings.provider} disabled={pending || locked} onProvider={onProvider} />
          <p className="meta">New chats start on this agent. Pick the other one in a chat's header, or on New chat, before the first message. A chat keeps the agent it started with. Reset a chat to move it. The model below each agent is its default: a chat can use another one, picked in its header.</p>
        </section>

        {PROVIDER_IDS.map((id) => {
          const list = listOf(id);
          return (
            <AgentSetup
              key={id}
              id={id}
              settings={settings}
              choices={modelChoices(list.models, settings.models[id])}
              loaded={list.models.length > 0}
              error={list.error}
              disabled={pending || locked}
              onSaveKey={onSaveKey}
              onClearKey={onClearKey}
              onModel={(model) => void onModel(id, model)}
              onReload={onReload}
            />
          );
        })}

        <section className="setup-field">
          <label>Workspace folder</label>
          <div className="secret">
            <button type="button" className="btn" disabled={pending || locked} onClick={() => void onPickFolder()}>
              Choose folder
            </button>
            <span className="path" title={settings.folder ?? undefined}>
              {settings.folder ?? "No folder yet"}
            </span>
          </div>
          {repos.length > 0 ? (
            <p className="meta">{repos.map((repo) => (repo.name === "." ? "This folder" : repo.name)).join(", ")}</p>
          ) : null}
          <div className="setup-notes">
            <p>The agent can run shell commands and edit files in these repos without asking you first.</p>
            <p>Rules and skills from the repo you message are loaded first, then your own: Cursor skills for a Cursor chat, and your Claude skills in ~/.claude for a Claude chat. A project skill wins when both cover the same request. The agent may also see other instruction sources.</p>
          </div>
        </section>

        <section className="setup-field">
          <label>Mode</label>
          <ModeSwitch mode={settings.mode} disabled={pending || locked} onMode={onMode} />
        </section>

        <JiraSetup {...jira} pending={pending} />

        <ClickUpSetup {...clickup} pending={pending} />

        <GitHubSetup {...github} pending={pending} />

        {onBack ? (
          <p className="actions">
            <button type="button" className="btn" onClick={onBack}>
              {backLabel}
            </button>
          </p>
        ) : null}
      </form>
    </div>
  );
}

export function modelChoices(models: ModelChoice[], selected: string | null): ModelChoice[] {
  if (selected === null || models.some((model) => model.id === selected)) return models;
  return [{ id: selected, label: selected }, ...models];
}

const MODE_CHOICES = [
  { id: "agent", label: "Agent" },
  { id: "plan", label: "Plan" },
] as const;

export function ModeSwitch({ mode, disabled, onMode }: { mode: AgentMode; disabled: boolean; onMode: (mode: AgentMode) => void }) {
  return (
    <span className="agent-mode" role="group" aria-label="Mode">
      {MODE_CHOICES.map((choice) => (
        <button
          key={choice.id}
          type="button"
          disabled={disabled}
          aria-pressed={mode === choice.id}
          onClick={() => {
            if (choice.id !== mode) onMode(choice.id);
          }}
        >
          {choice.label}
        </button>
      ))}
    </span>
  );
}

const THEME_CHOICES = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;

export function ThemeSwitch({ theme, onTheme }: { theme: Theme; onTheme: (theme: Theme) => void }) {
  return (
    <span className="theme-switch" role="group" aria-label="Theme">
      {THEME_CHOICES.map((choice) => (
        <button
          key={choice.id}
          type="button"
          title={choice.label}
          aria-label={choice.label}
          aria-current={theme === choice.id ? "true" : undefined}
          onClick={() => onTheme(choice.id)}
        >
          <ThemeIcon theme={choice.id} />
        </button>
      ))}
    </span>
  );
}

function ThemeIcon({ theme }: { theme: Theme }) {
  if (theme === "light") {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="2.6" />
        <path d="M8 1.6v1.8M8 12.6v1.8M1.6 8h1.8M12.6 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3" />
      </svg>
    );
  }
  if (theme === "dark") {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M9.4 2.1a5.2 5.2 0 1 0 4.5 7.6A4.4 4.4 0 0 1 9.4 2.1z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2.4" width="12" height="8.2" rx="1.2" />
      <path d="M6 13.6h4M8 10.6v3" />
    </svg>
  );
}
