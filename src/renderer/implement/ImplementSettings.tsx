import { useEffect, useRef, useState } from "react";
import type { CustomAgentSummary, PrivateSkillSummary, SkillChoice, SkillPick } from "../../shared/custom-agents.js";
import {
  composePrompt,
  PLACEHOLDERS,
  SAMPLE_TICKET,
  skillKey,
  skillOptions,
  TEMPLATE_MAX,
  unknownPlaceholders,
  type ImplementConfig,
  type ImplementTarget,
} from "../../shared/implement.js";

type AgentSkills = { picks: SkillPick[]; own: PrivateSkillSummary[] };

export function ImplementSettings({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const [draft, setDraft] = useState<ImplementConfig | null>(null);
  const [baseline, setBaseline] = useState("");
  const [notices, setNotices] = useState<string[]>([]);
  const [agents, setAgents] = useState<CustomAgentSummary[]>([]);
  const [choices, setChoices] = useState<SkillChoice[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [agentSkills, setAgentSkills] = useState<AgentSkills>({ picks: [], own: [] });
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  const dirty = draft !== null && JSON.stringify(draft) !== baseline;
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [saved, list, picked, repos] = await Promise.all([
        window.flow.invoke("flow:implement.get", {}),
        window.flow.invoke("flow:customAgents.list", {}),
        window.flow.invoke("flow:customAgents.skillChoices", {}),
        window.flow.invoke("flow:repos.list", {}),
      ]);
      if (cancelled) return;
      if (!saved.ok) {
        setError(saved.error.message);
        return;
      }
      setDraft(saved.value.config);
      setBaseline(JSON.stringify(saved.value.config));
      setNotices(saved.value.notices);
      if (list.ok) setAgents(list.value.agents);
      else setError(list.error.message);
      if (picked.ok) setChoices(picked.value.skills);
      else setError(picked.error.message);
      if (repos.ok) {
        setFolders(repos.value.repos.filter((row) => !row.worktree && row.agent !== true).map((row) => row.name));
      } else setError(repos.error.message);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const agentId = draft?.target.kind === "agent" ? draft.target.id : null;
  useEffect(() => {
    setAgentSkills({ picks: [], own: [] });
    if (agentId === null) return;
    let cancelled = false;
    void (async () => {
      const [read, own] = await Promise.all([
        window.flow.invoke("flow:customAgents.read", { id: agentId }),
        window.flow.invoke("flow:customAgents.skillList", { id: agentId }),
      ]);
      if (cancelled) return;
      if (!read.ok) setError(read.error.message);
      if (!own.ok) setError(own.error.message);
      setAgentSkills({
        picks: read.ok ? read.value.picks : [],
        own: own.ok ? own.value.skills : [],
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  if (draft === null) {
    return error === null ? <p className="editor-note">Loading…</p> : <p className="error" role="alert">{error}</p>;
  }

  const options = skillOptions(draft.target, { choices, picks: agentSkills.picks, own: agentSkills.own });
  const unknown = unknownPlaceholders(draft.template);
  const preview = composePrompt(draft, SAMPLE_TICKET).text;

  function setTarget(target: ImplementTarget): void {
    if (draft === null) return;
    // The skill list depends on the target. Keep the skill only when a repo stays a repo.
    const keep = draft.target.kind === "repo" && target.kind === "repo";
    setDraft({ ...draft, target, skill: keep ? draft.skill : null });
  }

  function insert(token: string): void {
    if (draft === null) return;
    const node = area.current;
    const text = `{{${token}}}`;
    const start = node?.selectionStart ?? draft.template.length;
    const end = node?.selectionEnd ?? start;
    setDraft({ ...draft, template: `${draft.template.slice(0, start)}${text}${draft.template.slice(end)}` });
    requestAnimationFrame(() => {
      node?.focus();
      node?.setSelectionRange(start + text.length, start + text.length);
    });
  }

  async function save(): Promise<void> {
    if (draft === null) return;
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:implement.save", draft);
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setDraft(result.value.config);
    setBaseline(JSON.stringify(result.value.config));
    setNotices(result.value.notices);
    setStatus("Saved.");
  }

  return (
    <div className="editor-form implement-form">
      {notices.map((notice) => (
        <p key={notice} className="editor-note" role="status">
          {notice}
        </p>
      ))}
      <fieldset>
        <legend>Send to</legend>
        <label className="check">
          <input
            type="radio"
            name="implement-target"
            checked={draft.target.kind === "repo"}
            onChange={() => setTarget({ kind: "repo", folder: null })}
          />
          Repo agent
        </label>
        <label className="check">
          <input
            type="radio"
            name="implement-target"
            checked={draft.target.kind === "agent"}
            disabled={agents.length === 0}
            onChange={() => agents[0] !== undefined && setTarget({ kind: "agent", id: agents[0].id })}
          />
          Custom agent{agents.length === 0 ? " (none yet)" : ""}
        </label>
      </fieldset>
      {draft.target.kind === "repo" ? (
        <fieldset>
          <legend>Run in</legend>
          <label className="check">
            <input
              type="radio"
              name="implement-run-in"
              checked={draft.runIn === "current"}
              onChange={() => setDraft({ ...draft, runIn: "current" })}
            />
            Current checkout
          </label>
          <label className="check">
            <input
              type="radio"
              name="implement-run-in"
              checked={draft.runIn === "worktree"}
              onChange={() => setDraft({ ...draft, runIn: "worktree" })}
            />
            New worktree
          </label>
        </fieldset>
      ) : null}
      {draft.target.kind === "repo" ? (
        <label>
          Default folder
          <select
            value={draft.target.folder ?? ""}
            onChange={(event) => setTarget({ kind: "repo", folder: event.target.value === "" ? null : event.target.value })}
          >
            <option value="">Pick it when I send</option>
            {folders.map((name) => (
              <option key={name} value={name}>
                {name === "." ? "Workspace folder" : name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          Agent
          <select value={draft.target.id} onChange={(event) => setTarget({ kind: "agent", id: event.target.value })}>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Skill
        <select
          value={draft.skill === null ? "" : skillKey(draft.skill)}
          onChange={(event) => {
            const picked = options.find((option) => skillKey(option.ref) === event.target.value);
            setDraft({ ...draft, skill: picked?.ref ?? null });
          }}
        >
          <option value="">No skill</option>
          {options.map((option) => (
            <option key={skillKey(option.ref)} value={skillKey(option.ref)} title={option.description}>
              {option.ref.name}
              {option.ref.source === "user" ? " (yours)" : option.ref.source === "agent" ? " (agent)" : ""}
            </option>
          ))}
        </select>
        {draft.target.kind === "agent" ? <small>An agent can use only its own skills.</small> : null}
      </label>
      <label htmlFor="implement-template">Prompt template</label>
      <div className="chip-row" role="group" aria-label="Insert a placeholder">
        {PLACEHOLDERS.map((item) => (
          <button key={item.token} type="button" className="ticket-chip" title={item.help} onClick={() => insert(item.token)}>
            {item.token}
          </button>
        ))}
      </div>
      <textarea
        id="implement-template"
        ref={area}
        className="editor-body"
        value={draft.template}
        maxLength={TEMPLATE_MAX}
        onChange={(event) => setDraft({ ...draft, template: event.target.value })}
      />
      {unknown.length > 0 ? (
        <small role="alert">Unknown placeholder: {unknown.map((name) => `{{${name}}}`).join(", ")}. It is left as written.</small>
      ) : null}
      <details>
        <summary>Preview with a sample ticket</summary>
        <pre className="implement-preview">{preview}</pre>
      </details>
      {error !== null ? <p className="editor-note" role="alert">{error}</p> : null}
      {status !== null && !dirty ? <p className="editor-note" role="status">{status}</p> : null}
      <div className="side-actions">
        <button type="button" className="btn mark-btn" disabled={busy || (!dirty && notices.length === 0)} onClick={() => void save()}>
          Save
        </button>
      </div>
    </div>
  );
}
