import { useEffect, useRef, useState } from "react";
import { draftFile, INSTRUCTION_TREES, type InstructionDraft, type InstructionScope, type InstructionTool } from "../../shared/instruction-draft.js";
import { INSTRUCTION_NAME, type Skill, type SkillSummary } from "../../shared/ipc.js";
import type { BuilderApi, SaveOutcome } from "./builder-api.js";
import { BuilderPane } from "./BuilderPane.js";
import { BodyField, ScopeSwitch, useShadowNames } from "./editor-parts.js";
import { Confirm, openedAs, useOtherCopy } from "./RulesEditor.js";
import { useBuilderSession } from "./use-builder-session.js";

type Draft = { name: string; description: string; body: string };

const EMPTY: Draft = { name: "", description: "", body: "" };

type SkillsEditorProps = {
  repo: string;
  tool: InstructionTool;
  /** "Also save to the other tool" is checked. */
  mirror: boolean;
  builder: BuilderApi;
  showScope: boolean;
  onChanged: () => Promise<boolean>;
  onDirty: (dirty: boolean) => void;
};

export function SkillsEditor({ repo, tool, mirror, builder: api, showScope, onChanged, onDirty }: SkillsEditorProps) {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [baseline, setBaseline] = useState(JSON.stringify(EMPTY));
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [scope, setScope] = useState<InstructionScope>("repo");
  const token = useRef(0);
  const dirty = JSON.stringify(draft) !== baseline;
  const open = creating || selected !== null;
  const builder = useBuilderSession(api, repo, "skill", scope, tool);
  const shadowing = useShadowNames(repo, scope, "flow:skills.list", open || builder.proposal !== null, tool);
  const copies = useOtherCopy(tool);

  useEffect(() => {
    onDirty(dirty || builder.unsaved);
  }, [dirty, builder.unsaved, onDirty]);

  useEffect(() => {
    const current = ++token.current;
    void loadList(current);
  }, [repo, scope, tool]);

  async function loadList(current: number): Promise<void> {
    const listed = await window.flow.invoke("flow:skills.list", { repo, scope, tool });
    if (current !== token.current) return;
    if (!listed.ok) {
      setError(listed.error.message);
      return;
    }
    setSkills(listed.value);
  }

  function adopt(next: Draft, name: string | null, isNew: boolean): void {
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setSelected(name);
    setCreating(isNew);
    setError(null);
    setStatus(null);
    setConfirming(false);
  }

  function changeScope(next: InstructionScope): void {
    if (next === scope) return;
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    token.current += 1;
    setScope(next);
    adopt(EMPTY, null, false);
  }

  function startNew(): void {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    token.current += 1;
    adopt(EMPTY, null, true);
  }

  async function openSkill(name: string): Promise<void> {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    const current = ++token.current;
    setBusy(true);
    const result = await window.flow.invoke("flow:skills.read", { repo, scope, tool, name });
    setBusy(false);
    if (current !== token.current) return;
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    adopt(toDraft(result.value), result.value.name, false);
  }

  /** The "Also save to" write of this skill, last read or saved as `was`. Null when the user keeps the other tool's file. */
  function prepareCopy(skill: Skill, was: Skill | undefined) {
    const input = { repo, scope, tool: copies.other, ...skill };
    return copies.prepare(
      draftFile({ kind: "skill", name: skill.name }, copies.other),
      () => window.flow.invoke("flow:skills.copyCheck", { ...input, was }),
      () => window.flow.invoke("flow:skills.write", { ...input, preserveFrontMatter: true }),
    );
  }

  async function save(): Promise<void> {
    const name = draft.name.trim();
    if (!INSTRUCTION_NAME.test(name)) {
      setError("Use a lowercase name: letters, numbers, and hyphens.");
      return;
    }
    if (!dirty) {
      setStatus("No changes to save.");
      return;
    }
    setBusy(true);
    setError(null);
    setStatus(null);
    const skill = { name, description: draft.description, body: draft.body };
    const copy = mirror ? await prepareCopy(skill, openedAs<Draft>(baseline, name)) : undefined;
    // Cancel: neither file is written.
    if (copy === null) {
      setBusy(false);
      return;
    }
    const result = await window.flow.invoke("flow:skills.write", { repo, scope, tool, ...skill });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    const mirrorError = copy ? await copy() : null;
    const current = ++token.current;
    await loadList(current);
    setBusy(false);
    if (current !== token.current) return;
    adopt(toDraft(result.value), result.value.name, false);
    const pending = await onChanged();
    setStatus(mirrorError ?? (pending ? "Saved. It applies to the next message." : "Saved."));
  }

  async function remove(): Promise<void> {
    if (selected === null) return;
    setConfirming(false);
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:skills.delete", { repo, scope, tool, name: selected });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    const current = ++token.current;
    await loadList(current);
    setBusy(false);
    if (current !== token.current) return;
    adopt(EMPTY, null, false);
    const pending = await onChanged();
    setStatus(pending ? "Deleted. It applies to the next message." : "Deleted.");
  }

  /** The builder's Save. The same write the form uses, with the draft's own values. */
  async function saveProposal(proposal: InstructionDraft): Promise<SaveOutcome | null> {
    if (proposal.kind !== "skill") return { ok: false, message: "That draft is a rule." };
    const skill = { name: proposal.name, description: proposal.description, body: proposal.body };
    // What the files hold: the form's read for an Edit with AI draft, else the draft saved here before.
    const edited = builder.editing === null ? undefined : openedAs<Draft>(baseline, proposal.name);
    const drafted = builder.lastSaved(proposal.name);
    const copy = mirror ? await prepareCopy(skill, edited ?? (drafted?.kind === "skill" ? drafted : undefined)) : undefined;
    if (copy === null) return null;
    const result = await window.flow.invoke("flow:skills.write", {
      repo,
      scope,
      tool,
      ...skill,
      ...(builder.editing !== null ? { preserveFrontMatter: true } : {}),
    });
    if (!result.ok) return { ok: false, message: result.error.message };
    const mirrorError = copy ? await copy() : null;
    builder.markSaved(proposal, scope);
    // The form behind the builder shows this file. Without this, its next Save puts the old text back.
    if (builder.editing !== null)
      adopt(toDraft(result.value), result.value.name, false);
    const current = ++token.current;
    await loadList(current);
    const pending = await onChanged();
    return mirrorError === null ? { ok: true, pending } : { ok: false, message: mirrorError };
  }

  async function editManually(proposal: InstructionDraft): Promise<void> {
    if (proposal.kind !== "skill") return;
    const editing = builder.editing !== null;
    await builder.end();
    const next: Draft = {
      name: proposal.name,
      description: proposal.description,
      body: proposal.body,
    };
    if (editing) {
      // The file stays selected and its saved text stays the baseline.
      setDraft(next);
      setError(null);
      setStatus(null);
      return;
    }
    token.current += 1;
    adopt(next, null, true);
    setBaseline(JSON.stringify(EMPTY)); // the form starts dirty, so Save is enabled
  }

  const replaces = creating && skills.some((skill) => skill.name === draft.name.trim());

  if (builder.name !== null) {
    const draftName = builder.proposal?.name;
    return (
      <>
        <BuilderPane
          key={builder.name}
          name={builder.name}
          kind="skill"
          tool={tool}
          api={api}
          scope={scope}
          editing={builder.editing}
          current={builder.editing === null ? null : { kind: "skill", ...draft }}
          showScope={showScope && builder.editing === null}
          onScope={changeScope}
          replaces={draftName !== undefined && skills.some((skill) => skill.name === draftName)}
          shadowed={draftName !== undefined && shadowing.includes(draftName)}
          saved={builder.saved}
          unsaved={builder.unsaved}
          onSave={saveProposal}
          onEditManually={(proposal) => void editManually(proposal)}
          onClose={() => void builder.end()}
        />
        {copies.dialog}
      </>
    );
  }

  return (
    <>
    <div className="shell">
      <div className="col">
        <h2>Skills</h2>
        {showScope ? <ScopeSwitch scope={scope} disabled={busy} onScope={changeScope} /> : null}
        <div className="scroll">
          {skills.length === 0 ? <p className="meta list-empty">No skills yet.</p> : null}
          {skills.map((skill) => (
            <button
              key={skill.name}
              type="button"
              className="project"
              aria-current={selected === skill.name && !creating}
              onClick={() => void openSkill(skill.name)}
            >
              <strong>{skill.name}</strong>
              <small>{skill.description || "No description"}</small>
            </button>
          ))}
        </div>
        <div className="side-actions">
          <button type="button" className="btn" onClick={startNew}>
            New
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void builder.begin()}>
            Create with AI
          </button>
          {builder.error ? <p className="error">{builder.error}</p> : null}
        </div>
      </div>
      <div className="col">
        {open ? (
          <form
            className="editor-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) void save();
            }}
          >
            <h2>{creating ? "New skill" : draft.name}</h2>
            <p className="editor-note">A saved change applies to the next message.</p>
            <label htmlFor="skill-name">Name</label>
            <input
              id="skill-name"
              type="text"
              value={draft.name}
              readOnly={!creating}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
            <p className="meta">{creating ? "Lowercase letters, numbers, and hyphens." : fileHint(scope, draft.name, tool)}</p>
            {replaces ? <p className="warn">Saving replaces the existing skill.</p> : null}
            {scope === "workspace" && shadowing.includes(draft.name.trim()) ? (
              <p className="warn">This repo has its own skill with that name. It wins in this repo.</p>
            ) : null}
            <label htmlFor="skill-description">Description</label>
            <input
              id="skill-description"
              type="text"
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
            <BodyField
              id="skill-body"
              label="SKILL.md"
              tool={tool}
              value={draft.body}
              preview={{ kind: "skill", name: draft.name, description: draft.description, body: draft.body }}
              onChange={(body) => setDraft({ ...draft, body })}
            />
            {error ? <p className="error">{error}</p> : null}
            {status ? <p className="meta">{status}</p> : null}
            <div className="actions">
              <button type="submit" className="btn primary" disabled={busy || !dirty}>
                Save
              </button>
              {selected !== null && !creating ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || dirty}
                    title={dirty ? "Save your changes first" : undefined}
                    onClick={() => void builder.begin(selected)}
                  >
                    Edit with AI
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    disabled={busy}
                    onClick={() => setConfirming(true)}
                  >
                    Delete
                  </button>
                </>
              ) : null}
            </div>
          </form>
        ) : (
          <div className="editor-form">
            <h2>Skills</h2>
            <p className="editor-note">A saved change applies to the next message.</p>
            {error ? <p className="error">{error}</p> : null}
            {status ? <p className="meta">{status}</p> : null}
            <p className="meta">Select a skill, or create one. Each skill is a {INSTRUCTION_TREES[tool].dir}/skills folder with a SKILL.md file.</p>
          </div>
        )}
      </div>
    </div>
    {confirming && selected !== null ? (
      <Confirm
        title={`Delete ${selected}?`}
        body="This removes the skill folder from the project."
        onCancel={() => setConfirming(false)}
        onConfirm={() => void remove()}
      />
    ) : null}
    {copies.dialog}
    </>
  );
}

function toDraft(skill: Skill): Draft {
  return { name: skill.name, description: skill.description, body: skill.body };
}

function fileHint(scope: InstructionScope, name: string, tool: InstructionTool): string {
  const dir = INSTRUCTION_TREES[tool].dir;
  const path = name === "" ? `${dir}/skills` : `${dir}/skills/${name}/SKILL.md`;
  return scope === "workspace" ? `Workspace folder · ${path}` : path;
}
