// The agents in Setup: which one is the default, and for each one how it signs in and which model it uses.
import { useState } from "react";
import type { Settings } from "../../shared/ipc.js";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "../../shared/providers.js";
import type { ModelChoice } from "../state.js";

export type AgentSetupProps = {
  id: ProviderId;
  settings: Settings;
  /** The agent's models, and the saved one when the list does not have it. */
  choices: ModelChoice[];
  /** The list was read, so a Claude login works. */
  loaded: boolean;
  error: string | null;
  disabled: boolean;
  onSaveKey: (key: string) => Promise<boolean>;
  onClearKey: () => Promise<void>;
  onModel: (model: string) => void;
  onReload: () => void;
};

export function AgentSetup({ id, settings, choices, loaded, error, disabled, onSaveKey, onClearKey, onModel, onReload }: AgentSetupProps) {
  const facts = PROVIDERS[id];
  const ready = settings.keys[id];
  return (
    <section className="setup-field" aria-label={facts.label}>
      <label htmlFor={facts.signIn === "key" ? `${id}-key` : `${id}-model`}>{facts.label}</label>
      {facts.signIn === "key" ? (
        <KeyField id={`${id}-key`} label={facts.label} saved={ready} disabled={disabled} onSave={onSaveKey} onClear={onClearKey} />
      ) : (
        <p className="meta">
          {loaded ? "Signed in. " : ""}Mango uses the {facts.label} login on this Mac. It stores no key and never sees the login.
        </p>
      )}
      <select
        id={`${id}-model`}
        aria-label={`${facts.label} model`}
        value={settings.models[id] ?? ""}
        disabled={disabled || !ready || choices.length === 0}
        onChange={(event) => {
          if (event.target.value !== "") onModel(event.target.value);
        }}
      >
        <option value="">{ready ? "Choose a model" : "Save the key first"}</option>
        {choices.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
      </select>
      {error === null ? null : (
        <div className="secret">
          <p className="error">{error}</p>
          <button type="button" className="btn" disabled={disabled} onClick={onReload}>
            Check again
          </button>
        </div>
      )}
    </section>
  );
}

function KeyField({
  id,
  label,
  saved,
  disabled,
  onSave,
  onClear,
}: {
  id: string;
  label: string;
  saved: boolean;
  disabled: boolean;
  onSave: (key: string) => Promise<boolean>;
  onClear: () => Promise<void>;
}) {
  const [replacing, setReplacing] = useState(false);
  const [key, setKey] = useState("");

  async function save(): Promise<void> {
    if (disabled || key.trim() === "") return;
    if (!(await onSave(key))) return;
    setKey("");
    setReplacing(false);
  }

  if (saved && !replacing) {
    return (
      <div className="secret">
        <span className="key-state">Key saved</span>
        <button type="button" className="btn" disabled={disabled} onClick={() => setReplacing(true)}>
          Replace
        </button>
        <button type="button" className="btn danger" disabled={disabled} onClick={() => void onClear()}>
          Remove
        </button>
      </div>
    );
  }
  return (
    <div className="secret">
      <input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        placeholder={saved ? "Paste a new key" : `Paste your ${label} API key`}
        onChange={(event) => setKey(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          void save();
        }}
      />
      <button type="button" className="btn primary" disabled={disabled || key.trim() === ""} onClick={() => void save()}>
        Save key
      </button>
      {saved ? (
        <button
          type="button"
          className="btn"
          disabled={disabled}
          onClick={() => {
            setKey("");
            setReplacing(false);
          }}
        >
          Cancel
        </button>
      ) : null}
    </div>
  );
}

export function ProviderSwitch({
  provider,
  disabled,
  onProvider,
}: {
  provider: ProviderId;
  disabled: boolean;
  onProvider: (provider: ProviderId) => void;
}) {
  return (
    <span className="agent-mode" role="group" aria-label="Default agent">
      {PROVIDER_IDS.map((id) => (
        <button
          key={id}
          type="button"
          disabled={disabled}
          aria-pressed={provider === id}
          onClick={() => {
            if (id !== provider) onProvider(id);
          }}
        >
          {PROVIDERS[id].label}
        </button>
      ))}
    </span>
  );
}
