import { useEffect, useRef, useState } from "react";
import { draftFile, INSTRUCTION_TREES, type InstructionDraft, type InstructionScope, type InstructionTool } from "../../shared/instruction-draft.js";
import { INSTRUCTION_NAME, type Result, type Rule, type RuleScope, type RuleSummary } from "../../shared/ipc.js";
import { otherProvider } from "../../shared/providers.js";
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
  tool: InstructionTool;
  /** "Also save to the other tool" is checked. */
  mirror: boolean;
  builder: BuilderApi;
  showScope: boolean;
  onChanged: () => Promise<boolean>;
  onDirty: (dirty: boolean) => void;
};

export function RulesEditor({ repo, tool, mirror, builder: api, showScope, onChanged, onDirty }: RulesEditorProps) {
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
  const builder = useBuilderSession(api, repo, "rule", scope, tool);
  const shadowing = useShadowNames(repo, scope, "flow:rules.list", open || builder.proposal !== null, tool);
  const copies = useOtherCopy(tool);

  useEffect(() => {
    onDirty(dirty || builder.unsaved);
  }, [dirty, builder.unsaved, onDirty]);

  useEffect(() => {
    const current = ++token.current;
    void loadList(current);
  }, [repo, scope, tool]);

  async function loadList(current: number): Promise<RuleSummary[] | null> {
    const listed = await window.flow.invoke("flow:rules.list", { repo, scope, tool });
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
    const result = await window.flow.invoke("flow:rules.read", { repo, scope, tool, name });
    setBusy(false);
    if (current !== token.current) return;
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    adopt(toDraft(result.value), result.value.name, false);
  }

  /** The "Also save to" write of this rule, last read or saved as `was`. Null when the user keeps the other tool's file. */
  function prepareCopy(rule: Rule, was: Rule | undefined) {
    const input = { repo, scope, tool: copies.other, ...rule };
    return copies.prepare(
      draftFile({ kind: "rule", name: rule.name }, copies.other),
      () => window.flow.invoke("flow:rules.copyCheck", { ...input, was }),
      () => window.flow.invoke("flow:rules.write", { ...input, opened: was && scopeOf(was), copy: true }),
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
    const rule = { name, description: draft.description, alwaysApply: draft.alwaysApply, globs: draft.globs, body: draft.body };
    const was = openedAs<Draft>(baseline, name);
    const copy = mirror ? await prepareCopy(rule, was) : undefined;
    // Cancel: neither file is written.
    if (copy === null) {
      setBusy(false);
      return;
    }
    const result = await window.flow.invoke("flow:rules.write", { repo, scope, tool, ...rule, opened: was && scopeOf(was) });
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
    const result = await window.flow.invoke("flow:rules.delete", { repo, scope, tool, name: selected });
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
    if (proposal.kind !== "rule") return { ok: false, message: "That draft is a skill." };
    const rule = {
      name: proposal.name,
      description: proposal.description,
      alwaysApply: proposal.alwaysApply,
      globs: proposal.globs,
      body: proposal.body,
    };
    // Only an Edit with AI draft starts from a file the form read. A new one may have been saved here before.
    const edited = builder.editing === null ? undefined : openedAs<Draft>(baseline, proposal.name);
    const drafted = builder.lastSaved(proposal.name);
    const copy = mirror ? await prepareCopy(rule, edited ?? (drafted?.kind === "rule" ? drafted : undefined)) : undefined;
    if (copy === null) return null;
    const result = await window.flow.invoke("flow:rules.write", {
      repo,
      scope,
      tool,
      ...rule,
      opened: edited && scopeOf(edited),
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
      <>
        <BuilderPane
          key={builder.name}
          name={builder.name}
          kind="rule"
          tool={tool}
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
        {copies.dialog}
      </>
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
            <p className="meta">{creating ? "Lowercase letters, numbers, and hyphens." : fileHint(scope, draft.name, tool)}</p>
            {replaces ? <p className="warn">Saving replaces the existing rule.</p> : null}
            {scope === "workspace" && shadowing.includes(draft.name.trim()) ? (
              <p className="warn">This repo has its own rule with that name. It wins in this repo.</p>
            ) : null}
            <label htmlFor="rule-description">Description</label>
            <input
              id="rule-description"
              type="text"
              value={draft.description}
              disabled={tool === "claude"}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
            {tool === "claude" ? <p className="meta">A Claude rule has no description. It applies always, or to the paths below.</p> : null}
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
              tool={tool}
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
            {mirror && tool === "cursor" && !draft.alwaysApply && draft.globs.trim() === "" ? (
              <p className="meta">Claude has no "agent decides" mode. The Claude copy will always apply.</p>
            ) : null}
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
            <p className="meta">Select a rule, or create one. Files are stored in {INSTRUCTION_TREES[tool].dir}/rules.</p>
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
    {copies.dialog}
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

/** The part of a rule a save compares with the file. */
function scopeOf({ alwaysApply, globs }: Rule): RuleScope {
  return { alwaysApply, globs };
}

function fileHint(scope: InstructionScope, name: string, tool: InstructionTool): string {
  const tree = INSTRUCTION_TREES[tool];
  const path = name === "" ? `${tree.dir}/rules` : `${tree.dir}/rules/${name}${tree.ruleExt}`;
  return scope === "workspace" ? `Workspace folder · ${path}` : path;
}

export function Confirm({
  title,
  body,
  action = "Delete",
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  /** The word on the button that goes ahead. */
  action?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="dialog-back" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="actions">
          {/* Focus leaves the form behind, so typing cannot change it and Escape closes the dialog. */}
          <button type="button" className="btn" autoFocus onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn danger" onClick={onConfirm}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}

/** What a form read from `name`'s file, from its saved baseline. Undefined for an item not opened from one. */
export function openedAs<T extends { name: string }>(baseline: string, name: string): T | undefined {
  const read = JSON.parse(baseline) as T; // the empty form, with no name, for a new item
  return read.name === name ? read : undefined;
}

/**
 * "Also save to": looks at the other tool's file before anything is written, and asks when `check` says the write
 * would replace something there. `prepare` answers null on Cancel. Otherwise it answers that write, to run after the
 * first one: it gives a sentence when it failed, and null when it worked.
 */
export function useOtherCopy(tool: InstructionTool) {
  const other = otherProvider(tool);
  const [asked, setAsked] = useState<{ file: string; answer: (replace: boolean) => void } | null>(null);

  async function prepare(
    file: string,
    check: () => Promise<Result<{ replaces: boolean }>>,
    write: () => Promise<Result<unknown>>,
  ): Promise<(() => Promise<string | null>) | null> {
    const failed = (message: string): string => `Saved here, but not to ${INSTRUCTION_TREES[other].dir}: ${message}`;
    const looked = await check();
    // A file that cannot be looked at is left alone: it may be a different one.
    if (!looked.ok) return () => Promise.resolve(failed(looked.error.message));
    if (looked.value.replaces && !(await new Promise<boolean>((answer) => setAsked({ file, answer })))) return null;
    return async () => {
      const written = await write();
      return written.ok ? null : failed(written.error.message);
    };
  }

  function answer(replace: boolean): void {
    asked?.answer(replace);
    setAsked(null);
  }

  const dialog =
    asked === null ? null : (
      <Confirm
        title={`Replace ${asked.file}?`}
        body="That file is already there and is different. Replace saves to it too. Cancel saves neither file."
        action="Replace"
        onCancel={() => answer(false)}
        onConfirm={() => answer(true)}
      />
    );
  return { other, prepare, dialog };
}
