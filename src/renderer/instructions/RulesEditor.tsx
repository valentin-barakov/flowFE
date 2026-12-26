import { useEffect, useRef, useState } from "react";
import type { InstructionDraft, InstructionScope } from "../../shared/instruction-draft.js";
import { INSTRUCTION_NAME, type Rule, type RuleSummary } from "../../shared/ipc.js";
import type { BuilderApi, SaveOutcome } from "./builder-api.js";
import { BuilderPane } from "./BuilderPane.js";
import { BodyField, ScopeSwitch, useShadowNames } from "./editor-parts.js";
import { useBuilderSession } from "./use-builder-session.js";

type Draft = {
  name: string;
  description: string;
  alwaysApply: boolean;
  globs: string;
  body: string;
};

const EMPTY: Draft = { name: "", description: "", alwaysApply: false, globs: "", body: "" };

type RulesEditorProps = {
  repo: string;
  builder: BuilderApi;
  showScope: boolean;
  onChanged: () => Promise<boolean>;
  onDirty: (dirty: boolean) => void;
};

export function RulesEditor({ repo, builder: api, showScope, onChanged, onDirty }: RulesEditorProps) {
  const [rules, setRules] = useState<RuleSummary[]>([]);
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
  const builder = useBuilderSession(api, repo, "rule", scope);
  const shadowing = useShadowNames(repo, scope, "flow:rules.list", open || builder.proposal !== null);

  useEffect(() => {
    onDirty(dirty || builder.unsaved);
  }, [dirty, builder.unsaved, onDirty]);

  useEffect(() => {
    const current = ++token.current;
    void loadList(current);
  }, [repo, scope]);

  async function loadList(current: number): Promise<RuleSummary[] | null> {
    const listed = await window.flow.invoke("flow:rules.list", { repo, scope });
    if (current !== token.current) return null;
    if (!listed.ok) {
      setError(listed.error.message);
      return null;
    }
    setRules(listed.value);
    return listed.value;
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

  async function openRule(name: string): Promise<void> {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    const current = ++token.current;
    setBusy(true);
    const result = await window.flow.invoke("flow:rules.read", { repo, scope, name });
    setBusy(false);
    if (current !== token.current) return;
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    adopt(toDraft(result.value), result.value.name, false);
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
    const result = await window.flow.invoke("flow:rules.write", {
      repo,
      scope,
      name,
      description: draft.description,
      alwaysApply: draft.alwaysApply,
      globs: draft.globs,
      body: draft.body,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }
    const current = ++token.current;
    await loadList(current);
    setBusy(false);
    if (current !== token.current) return;
    adopt(toDraft(result.value), result.value.name, false);
    const pending = await onChanged();
    setStatus(pending ? "Saved. It applies to the next message." : "Saved.");
  }

  async function remove(): Promise<void> {
    if (selected === null) return;
    setConfirming(false);
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:rules.delete", { repo, scope, name: selected });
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
  async function saveProposal(proposal: InstructionDraft): Promise<SaveOutcome> {
    if (proposal.kind !== "rule") return { ok: false, message: "That draft is a skill." };
    const result = await window.flow.invoke("flow:rules.write", {
      repo,
      scope,
      name: proposal.name,
      description: proposal.description,
      alwaysApply: proposal.alwaysApply,
      globs: proposal.globs,
      body: proposal.body,
      ...(builder.editing !== null ? { preserveFrontMatter: true } : {}),
    });
    if (!result.ok) return { ok: false, message: result.error.message };
    builder.markSaved(proposal, scope);
    // The form behind the builder shows this file. Without this, its next Save puts the old text back.
    if (builder.editing !== null)
      adopt(toDraft(result.value), result.value.name, false);
    const current = ++token.current;
    await loadList(current);
    return { ok: true, pending: await onChanged() };
  }

  async function editManually(proposal: InstructionDraft): Promise<void> {
    if (proposal.kind !== "rule") return;
    const editing = builder.editing !== null;
    await builder.end();
    const next: Draft = {
      name: proposal.name,
      description: proposal.description,
      alwaysApply: proposal.alwaysApply,
      globs: proposal.globs,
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
    setBaseline(JSON.stringify(EMPTY));
  }

  const replaces = creating && rules.some((rule) => rule.name === draft.name.trim());

  if (builder.name !== null) {
    const draftName = builder.proposal?.name;
    return (
      <BuilderPane
        key={builder.name}
        name={builder.name}
        kind="rule"
        api={api}
        scope={scope}
        editing={builder.editing}
        current={builder.editing === null ? null : { kind: "rule", ...draft }}
        showScope={showScope && builder.editing === null}
        onScope={changeScope}
        replaces={draftName !== undefined && rules.some((rule) => rule.name === draftName)}
        shadowed={draftName !== undefined && shadowing.includes(draftName)}
        saved={builder.saved}
        unsaved={builder.unsaved}
        onSave={saveProposal}
        onEditManually={(proposal) => void editManually(proposal)}
        onClose={() => void builder.end()}
      />
    );
  }

  return (
    <>
    <div className="shell">
      <div className="col">
        <h2>Rules</h2>
        {showScope ? <ScopeSwitch scope={scope} disabled={busy} onScope={changeScope} /> : null}
        <div className="scroll">
          {rules.length === 0 ? <p className="meta list-empty">No rules yet.</p> : null}
          {rules.map((rule) => (
            <button
              key={rule.name}
              type="button"
              className="project"
              aria-current={selected === rule.name && !creating}
              onClick={() => void openRule(rule.name)}
            >
              <strong>{rule.name}</strong>
              <small>{rule.alwaysApply ? "Always applies" : rule.description || "No description"}</small>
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
            <h2>{creating ? "New rule" : draft.name}</h2>
            <p className="editor-note">A saved change applies to the next message.</p>
            <label htmlFor="rule-name">Name</label>
            <input
              id="rule-name"
              type="text"
              value={draft.name}
              readOnly={!creating}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
            <p className="meta">{creating ? "Lowercase letters, numbers, and hyphens." : fileHint(scope, draft.name)}</p>
            {replaces ? <p className="warn">Saving replaces the existing rule.</p> : null}
            {scope === "workspace" && shadowing.includes(draft.name.trim()) ? (
              <p className="warn">This repo has its own rule with that name. It wins in this repo.</p>
            ) : null}
            <label htmlFor="rule-description">Description</label>
            <input
              id="rule-description"
              type="text"
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
            <label className="check" htmlFor="rule-always">
              <input
                id="rule-always"
                type="checkbox"
                checked={draft.alwaysApply}
                onChange={(event) => setDraft({ ...draft, alwaysApply: event.target.checked })}
              />
              Always apply
            </label>
            <label htmlFor="rule-globs">Globs</label>
            <input
              id="rule-globs"
              type="text"
              value={draft.globs}
              placeholder="Optional, for example **/*.ts"
              spellCheck={false}
              onChange={(event) => setDraft({ ...draft, globs: event.target.value })}
            />
            <BodyField
              id="rule-body"
              label="Body"
              value={draft.body}
              preview={{
                kind: "rule",
                name: draft.name,
                description: draft.description,
                alwaysApply: draft.alwaysApply,
                globs: draft.globs,
                body: draft.body,
              }}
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
            <h2>Rules</h2>
            <p className="editor-note">A saved change applies to the next message.</p>
            {error ? <p className="error">{error}</p> : null}
            {status ? <p className="meta">{status}</p> : null}
            <p className="meta">Select a rule, or create one. Files are stored in .cursor/rules.</p>
          </div>
        )}
      </div>
    </div>
    {confirming && selected !== null ? (
      <Confirm
        title={`Delete ${selected}?`}
        body="This removes the rule file from the project folder."
        onCancel={() => setConfirming(false)}
        onConfirm={() => void remove()}
      />
    ) : null}
    </>
  );
}

function toDraft(rule: Rule): Draft {
  return {
    name: rule.name,
    description: rule.description,
    alwaysApply: rule.alwaysApply,
    globs: rule.globs,
    body: rule.body,
  };
}

function fileHint(scope: InstructionScope, name: string): string {
  const path = name === "" ? ".cursor/rules" : `.cursor/rules/${name}.mdc`;
  return scope === "workspace" ? `Workspace folder · ${path}` : path;
}

export function Confirm({
  title,
  body,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="dialog-back" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="actions">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn danger" onClick={onConfirm}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
