import { useEffect, useState } from "react";
import {
  SKILL_BODY_MAX,
  SKILL_DESCRIPTION_MAX,
  type PrivateSkill,
  type PrivateSkillSummary,
} from "../../shared/custom-agents.js";
import { Confirm } from "../instructions/RulesEditor.js";

type Props = {
  agentId: string;
  onDirty: (dirty: boolean) => void;
};

const NEW_SKILL: PrivateSkill = { name: "", description: "", body: "" };

function fetchSkillList(id: string) {
  return window.flow.invoke("flow:customAgents.skillList", { id });
}

export function AgentSkills({ agentId, onDirty }: Props) {
  const [skills, setSkills] = useState<PrivateSkillSummary[]>([]);
  const [draft, setDraft] = useState<PrivateSkill | null>(null);
  const [baseline, setBaseline] = useState<string>("");
  const [existing, setExisting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const dirty = draft !== null && JSON.stringify(draft) !== baseline;

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  useEffect(() => () => onDirty(false), [onDirty]);

  function applySkillList(
    listed: Awaited<ReturnType<typeof fetchSkillList>>,
  ): void {
    if (listed.ok) setSkills(listed.value.skills);
    else setError(listed.error.message);
  }

  async function load(): Promise<void> {
    applySkillList(await fetchSkillList(agentId));
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const listed = await fetchSkillList(agentId);
      if (cancelled) return;
      applySkillList(listed);
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  function adopt(skill: PrivateSkill | null, name: string | null): void {
    setDraft(skill);
    setBaseline(skill === null ? "" : JSON.stringify(skill));
    setExisting(name);
    setError(null);
  }

  function discard(): boolean {
    return dirty && !window.confirm("Discard your unsaved skill changes?");
  }

  async function openSkill(name: string): Promise<void> {
    if (discard()) return;
    const read = await window.flow.invoke("flow:customAgents.skillRead", {
      id: agentId,
      name,
    });
    if (!read.ok) {
      setError(read.error.message);
      return;
    }
    adopt(read.value, name);
  }

  async function save(): Promise<void> {
    if (draft === null) return;
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:customAgents.skillWrite", {
      id: agentId,
      ...draft,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await load();
    adopt(result.value, result.value.name);
  }

  async function remove(): Promise<void> {
    if (existing === null) return;
    setConfirming(false);
    const result = await window.flow.invoke("flow:customAgents.skillDelete", {
      id: agentId,
      name: existing,
    });
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await load();
    adopt(null, null);
  }

  return (
    <div className="agent-skills">
      <h3>Private skills</h3>
      <p className="editor-note">
        Only this agent uses these. Add a skill for a job you repeat.
      </p>
      <div className="skill-chips">
        {skills.map((skill) => (
          <button
            key={skill.name}
            type="button"
            className="btn mark-btn"
            aria-current={skill.name === existing ? "true" : undefined}
            title={skill.description}
            onClick={() => void openSkill(skill.name)}
          >
            {skill.name}
          </button>
        ))}
        <button
          type="button"
          className="btn mark-btn"
          onClick={() => {
            if (!discard()) adopt({ ...NEW_SKILL }, null);
          }}
        >
          New skill
        </button>
      </div>
      {draft === null ? null : (
        <div className="editor-form">
          <label>
            Name
            <input
              value={draft.name}
              disabled={existing !== null}
              maxLength={64}
              placeholder="lowercase-with-hyphens"
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
            />
          </label>
          <label>
            When to use it
            <input
              value={draft.description}
              maxLength={SKILL_DESCRIPTION_MAX}
              onChange={(event) =>
                setDraft({ ...draft, description: event.target.value })
              }
            />
          </label>
          <label>
            Steps
            <textarea
              className="editor-body"
              value={draft.body}
              maxLength={SKILL_BODY_MAX}
              onChange={(event) =>
                setDraft({ ...draft, body: event.target.value })
              }
            />
          </label>
          {error !== null ? (
            <p className="editor-note" role="alert">
              {error}
            </p>
          ) : null}
          <div className="side-actions">
            <button
              type="button"
              className="btn mark-btn"
              disabled={busy || !dirty}
              onClick={() => void save()}
            >
              Save skill
            </button>
            {existing !== null ? (
              <button
                type="button"
                className="btn mark-btn"
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                Delete skill
              </button>
            ) : null}
          </div>
        </div>
      )}
      {draft === null && error !== null ? (
        <p className="editor-note" role="alert">
          {error}
        </p>
      ) : null}
      {confirming && existing !== null ? (
        <Confirm
          title="Delete this skill?"
          body={`The skill "${existing}" is removed. This agent stops using it.`}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </div>
  );
}
