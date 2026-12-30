import { useEffect, useState } from "react";
import {
  AGENT_NAME_MAX,
  AGENT_PROMPT_MAX,
  type CustomAgent,
  type CustomAgentSummary,
  type SkillChoice,
  type SkillPick,
} from "../../shared/custom-agents.js";
import type { Settings } from "../../shared/ipc.js";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "../../shared/providers.js";
import { Confirm } from "../instructions/RulesEditor.js";
import { modelChoices } from "../setup/Setup.js";
import { AgentChats } from "./AgentChats.js";
import { AgentMemory } from "./AgentMemory.js";
import { AgentSkills } from "./AgentSkills.js";

/** `model` is "" for "Use the app model". `provider` is "" for "Use the app agent". The save call leaves the key out in both cases. */
type Draft = {
  name: string;
  prompt: string;
  provider: ProviderId | "";
  model: string;
  picks: SkillPick[];
};

const EMPTY: Draft = { name: "", prompt: "", provider: "", model: "", picks: [] };

type Props = {
  onBack: () => void;
  /** The Setup agent and which agents have a key, for the Agent select and the model list. */
  settings: Pick<Settings, "provider" | "keys" | "models">;
  /** An agent was saved or deleted. The chat headers show the agent's model, so they reload. */
  onChanged: () => void;
  /** Resolves to an error text, or null when the new chat is open. */
  onStart: (id: string) => Promise<string | null>;
  /** Brings a closed chat back and opens it. Resolves to an error text, or null when it is open. */
  onOpenChat: (name: string) => Promise<string | null>;
  /** Deletes a closed chat for good. Resolves to an error text, or null. */
  onDeleteChat: (name: string) => Promise<string | null>;
};

function toDraft(agent: CustomAgent): Draft {
  return {
    name: agent.name,
    prompt: agent.prompt,
    provider: agent.provider ?? "",
    model: agent.model ?? "",
    picks: agent.picks,
  };
}

function same(a: SkillPick, b: { source: string; name: string }): boolean {
  return a.source === b.source && a.name === b.name;
}

export function CustomAgents({
  onBack,
  settings,
  onChanged,
  onStart,
  onOpenChat,
  onDeleteChat,
}: Props) {
  const [agents, setAgents] = useState<CustomAgentSummary[]>([]);
  const [choices, setChoices] = useState<SkillChoice[]>([]);
  // Empty until the list loads, or when it cannot be loaded.
  const [models, setModels] = useState<Array<{ id: string; label: string }>>(
    [],
  );
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [baseline, setBaseline] = useState<string>(JSON.stringify(EMPTY));
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [skillsDirty, setSkillsDirty] = useState(false);
  const [memoryDirty, setMemoryDirty] = useState(false);

  const dirty = JSON.stringify(draft) !== baseline;
  const open = creating || selected !== null;

  async function loadList(): Promise<void> {
    const listed = await window.flow.invoke("flow:customAgents.list", {});
    if (listed.ok) setAgents(listed.value.agents);
    else setError(listed.error.message);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const listed = await window.flow.invoke("flow:customAgents.list", {});
      if (cancelled) return;
      if (listed.ok) setAgents(listed.value.agents);
      else setError(listed.error.message);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The list is the list of the agent on screen: the draft's own agent, or the Setup agent.
  const agentOnScreen: ProviderId = draft.provider === "" ? settings.provider : draft.provider;
  const hasKey = settings.keys[agentOnScreen];

  useEffect(() => {
    setModels([]);
    if (!hasKey) return;
    let cancelled = false;
    void window.flow.invoke("flow:models.list", { provider: agentOnScreen }).then((listed) => {
      // A failed lookup is not an error here: the picker shows only the Setup model.
      if (!cancelled && listed.ok) setModels(listed.value.models);
    });
    return () => {
      cancelled = true;
    };
  }, [agentOnScreen, hasKey]);

  // The skills the agent on screen can use: a Claude agent also sees the .claude folders.
  useEffect(() => {
    let cancelled = false;
    void window.flow
      .invoke("flow:customAgents.skillChoices", { provider: agentOnScreen })
      .then((picked) => {
        if (!cancelled && picked.ok) setChoices(picked.value.skills);
      });
    return () => {
      cancelled = true;
    };
  }, [agentOnScreen]);

  function adopt(next: Draft, id: string | null, isNew: boolean): void {
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setSelected(id);
    setCreating(isNew);
    setError(null);
    setStatus(null);
    // The skills and memory editors report their own unsaved state. They unmount when the
    // selected agent changes and clear it themselves, so Save does not reset it here.
  }

  /** True when the user chose to keep editing. */
  function keepEditing(): boolean {
    return (
      (dirty || skillsDirty || memoryDirty) &&
      !window.confirm("Discard your unsaved changes?")
    );
  }

  function startNew(): void {
    if (keepEditing()) return;
    adopt(EMPTY, null, true);
  }

  async function openAgent(id: string): Promise<void> {
    if (id === selected && !creating) return;
    if (keepEditing()) return;
    const read = await window.flow.invoke("flow:customAgents.read", { id });
    if (!read.ok) {
      setError(read.error.message);
      return;
    }
    adopt(toDraft(read.value), id, false);
  }

  function back(): void {
    if (keepEditing()) return;
    onBack();
  }

  async function save(): Promise<void> {
    const name = draft.name.trim();
    if (name === "") {
      setError("Name the agent.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:customAgents.save", {
      ...(selected !== null && !creating ? { id: selected } : {}),
      name,
      prompt: draft.prompt,
      ...(draft.model === "" ? {} : { model: draft.model }),
      ...(draft.provider === "" ? {} : { provider: draft.provider }),
      picks: draft.picks,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await loadList();
    onChanged();
    adopt(toDraft(result.value), result.value.id, false);
    setStatus("Saved. Open chats use the new prompt and model from their next message. A chat that has started keeps its agent: reset it to move it.");
  }

  async function remove(): Promise<void> {
    if (selected === null) return;
    setConfirming(false);
    const result = await window.flow.invoke("flow:customAgents.delete", {
      id: selected,
    });
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await loadList();
    onChanged();
    adopt(EMPTY, null, false);
  }

  async function start(): Promise<void> {
    if (selected === null) return;
    setBusy(true);
    setError(null);
    const message = await onStart(selected);
    setBusy(false);
    if (message !== null) setError(message);
  }

  function toggle(choice: SkillChoice): void {
    const has = draft.picks.some((pick) => same(pick, choice));
    setDraft({
      ...draft,
      picks: has
        ? draft.picks.filter((pick) => !same(pick, choice))
        : [...draft.picks, { source: choice.source, name: choice.name }],
    });
  }

  const missing = draft.picks.filter(
    (pick) => !choices.some((choice) => same(pick, choice)),
  );
  const modelOptions = modelChoices(
    models,
    draft.model === "" ? null : draft.model,
  );
  // Only claim the model is gone when the list did load.
  const modelGone =
    draft.model !== "" &&
    models.length > 0 &&
    !models.some((item) => item.id === draft.model);
  const groups: Array<{ title: string; source: SkillChoice["source"] }> = [
    { title: "Project skills", source: "project" },
    { title: "Your skills", source: "user" },
  ];

  return (
    <section className="editor">
      <div className="thread-head">
        <button type="button" className="back" onClick={back}>
          Back
        </button>
        <div className="titles">
          <h2>Agents</h2>
          <span className="meta">
            Each agent works in your whole workspace folder
          </span>
        </div>
      </div>
      <div className="shell">
        <div className="col">
          <div className="side-actions">
            <button type="button" className="btn mark-btn" onClick={startNew}>
              New agent
            </button>
          </div>
          <div className="scroll">
            {agents.length === 0 && !creating ? (
              <p className="editor-note">No agents yet. Press New agent.</p>
            ) : null}
            {agents.map((agent) => (
              <button
                key={agent.id}
                type="button"
                className="project"
                aria-current={agent.id === selected && !creating}
                onClick={() => void openAgent(agent.id)}
              >
                <strong>{agent.name}</strong>
                <small>Custom agent</small>
              </button>
            ))}
          </div>
        </div>
        <div className="col">
          {!open ? (
            <p className="editor-note">Pick an agent, or create a new one.</p>
          ) : (
            <div className="editor-pane scroll">
              <div className="editor-form">
                <label>
                  Name
                  <input
                    value={draft.name}
                    maxLength={AGENT_NAME_MAX}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                  />
                </label>
                <label>
                  Prompt
                  <textarea
                    className="editor-body"
                    value={draft.prompt}
                    maxLength={AGENT_PROMPT_MAX}
                    placeholder="What this agent is for and how it should work"
                    onChange={(event) =>
                      setDraft({ ...draft, prompt: event.target.value })
                    }
                  />
                </label>
                <label>
                  Agent
                  <select
                    value={draft.provider}
                    onChange={(event) =>
                      setDraft({ ...draft, provider: event.target.value as Draft["provider"], model: "" })
                    }
                  >
                    <option value="">Use the app agent ({PROVIDERS[settings.provider].label})</option>
                    {PROVIDER_IDS.filter((id) => PROVIDERS[id].available).map((id) => (
                      <option key={id} value={id}>
                        {PROVIDERS[id].label}
                      </option>
                    ))}
                  </select>
                  {hasKey ? null : (
                    <small>No {PROVIDERS[agentOnScreen].label} key is saved. Save it in Setup before this agent can answer.</small>
                  )}
                </label>
                <label>
                  Model
                  <select
                    value={draft.model}
                    onChange={(event) =>
                      setDraft({ ...draft, model: event.target.value })
                    }
                  >
                    <option value="">Use the {PROVIDERS[agentOnScreen].label} model from Setup</option>
                    {modelOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  {modelGone ? (
                    <small>
                      This model is no longer available. The app model is used.
                    </small>
                  ) : null}
                </label>
                <div className="pick-group">
                  <h3>Existing skills</h3>
                  {choices.length === 0 && missing.length === 0 ? (
                    <p className="editor-note">
                      No project or personal skills found.
                    </p>
                  ) : null}
                  {groups.map((group) => {
                    const list = choices.filter(
                      (choice) => choice.source === group.source,
                    );
                    return list.length === 0 ? null : (
                      <div key={group.source}>
                        <h3>{group.title}</h3>
                        {list.map((choice) => (
                          <label
                            key={`${choice.source}:${choice.name}`}
                            className="check"
                            title={choice.description}
                          >
                            <input
                              type="checkbox"
                              checked={draft.picks.some((pick) =>
                                same(pick, choice),
                              )}
                              onChange={() => toggle(choice)}
                            />
                            {choice.name}
                          </label>
                        ))}
                      </div>
                    );
                  })}
                  {missing.map((pick) => (
                    <label
                      key={`${pick.source}:${pick.name}`}
                      className="check"
                    >
                      <input
                        type="checkbox"
                        checked
                        onChange={() =>
                          setDraft({
                            ...draft,
                            picks: draft.picks.filter(
                              (item) => !same(item, pick),
                            ),
                          })
                        }
                      />
                      {pick.name} <small>(missing, untick to remove)</small>
                    </label>
                  ))}
                </div>
                {error !== null ? (
                  <p className="editor-note" role="alert">
                    {error}
                  </p>
                ) : null}
                {status !== null ? (
                  <p className="editor-note" role="status">
                    {status}
                  </p>
                ) : null}
                <div className="side-actions">
                  <button
                    type="button"
                    className="btn mark-btn"
                    disabled={busy || !dirty}
                    onClick={() => void save()}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="btn mark-btn"
                    disabled={
                      busy ||
                      dirty ||
                      skillsDirty ||
                      memoryDirty ||
                      creating ||
                      selected === null
                    }
                    title={
                      dirty || skillsDirty || memoryDirty
                        ? "Save your changes first"
                        : undefined
                    }
                    onClick={() => void start()}
                  >
                    Start
                  </button>
                  {selected !== null && !creating ? (
                    <button
                      type="button"
                      className="btn mark-btn"
                      disabled={busy}
                      onClick={() => setConfirming(true)}
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              </div>
              {selected !== null && !creating ? (
                <>
                  <AgentSkills
                    key={`skills-${selected}`}
                    agentId={selected}
                    onDirty={setSkillsDirty}
                  />
                  <AgentMemory
                    key={`memory-${selected}`}
                    agentId={selected}
                    onDirty={setMemoryDirty}
                  />
                  <AgentChats
                    key={`chats-${selected}`}
                    agentId={selected}
                    openDisabled={dirty || skillsDirty || memoryDirty}
                    onOpen={onOpenChat}
                    onDelete={onDeleteChat}
                  />
                </>
              ) : (
                <p className="editor-note">
                  Save the agent first to add private skills, memory notes, and
                  to see its past chats.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      {confirming ? (
        <Confirm
          title="Delete this agent?"
          body="The agent, its private skills, its memory, and its closed chats are deleted. Chats still in the menu stay there and cannot send new messages."
          onCancel={() => setConfirming(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </section>
  );
}
