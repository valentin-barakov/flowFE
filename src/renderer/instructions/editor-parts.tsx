import { useEffect, useState } from "react";
import type { InstructionDraftShape, InstructionScope } from "../../shared/instruction-draft.js";
import { InstructionPreview } from "./InstructionPreview.js";

type ListChannel = "flow:rules.list" | "flow:skills.list";

/** Repo-scope names that hide a workspace file of the same name. Empty unless that warning can show. */
export function useShadowNames(repo: string, scope: InstructionScope, listChannel: ListChannel, active: boolean): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (scope !== "workspace" || !active) {
      setNames([]);
      return;
    }
    let cancelled = false;
    void listRepoNames(repo, listChannel).then((next) => {
      if (!cancelled) setNames(next);
    });
    return () => {
      cancelled = true;
    };
  }, [repo, scope, listChannel, active]);
  return names;
}

async function listRepoNames(repo: string, channel: ListChannel): Promise<string[]> {
  if (channel === "flow:rules.list") {
    const own = await window.flow.invoke("flow:rules.list", { repo, scope: "repo" });
    return own.ok ? own.value.map((rule) => rule.name) : [];
  }
  const own = await window.flow.invoke("flow:skills.list", { repo, scope: "repo" });
  return own.ok ? own.value.map((skill) => skill.name) : [];
}

const SCOPES: ReadonlyArray<{ id: InstructionScope; label: string }> = [
  { id: "repo", label: "This repo" },
  { id: "workspace", label: "Workspace (all repos)" },
];

export function ScopeSwitch({
  scope,
  disabled,
  onScope,
}: {
  scope: InstructionScope;
  disabled: boolean;
  onScope: (scope: InstructionScope) => void;
}) {
  return (
    <div className="scope-row">
      <span className="meta">Save to</span>
      <span className="agent-mode" role="group" aria-label="Where to save">
        {SCOPES.map((choice) => (
          <button key={choice.id} type="button" disabled={disabled} aria-pressed={scope === choice.id} onClick={() => onScope(choice.id)}>
            {choice.label}
          </button>
        ))}
      </span>
    </div>
  );
}

export function BodyField({
  id,
  label,
  value,
  preview,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  preview: InstructionDraftShape;
  onChange: (value: string) => void;
}) {
  const [view, setView] = useState<"edit" | "preview">("edit");
  return (
    <>
      <div className="body-head">
        {view === "edit" ? <label htmlFor={id}>{label}</label> : <span className="body-label">{label}</span>}
        <span className="agent-mode" role="group" aria-label="Body view">
          <button type="button" aria-pressed={view === "edit"} onClick={() => setView("edit")}>
            Edit
          </button>
          <button type="button" aria-pressed={view === "preview"} onClick={() => setView("preview")}>
            Preview
          </button>
        </span>
      </div>
      {view === "edit" ? (
        <textarea id={id} className="editor-body" rows={14} value={value} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <InstructionPreview draft={preview} />
      )}
    </>
  );
}
