import { useEffect, useState } from "react";
import { INSTRUCTION_TREES, type InstructionDraftShape, type InstructionScope, type InstructionTool } from "../../shared/instruction-draft.js";
import { otherProvider } from "../../shared/providers.js";
import { InstructionPreview } from "./InstructionPreview.js";

type ListChannel = "flow:rules.list" | "flow:skills.list";

/** Repo-scope names that hide a workspace file of the same name. Empty unless that warning can show. */
export function useShadowNames(repo: string, scope: InstructionScope, listChannel: ListChannel, active: boolean, tool: InstructionTool): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (scope !== "workspace" || !active) {
      setNames([]);
      return;
    }
    let cancelled = false;
    void listRepoNames(repo, listChannel, tool).then((next) => {
      if (!cancelled) setNames(next);
    });
    return () => {
      cancelled = true;
    };
  }, [repo, scope, listChannel, active, tool]);
  return names;
}

async function listRepoNames(repo: string, channel: ListChannel, tool: InstructionTool): Promise<string[]> {
  if (channel === "flow:rules.list") {
    const own = await window.flow.invoke("flow:rules.list", { repo, scope: "repo", tool });
    return own.ok ? own.value.map((rule) => rule.name) : [];
  }
  const own = await window.flow.invoke("flow:skills.list", { repo, scope: "repo", tool });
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

export function ToolSwitch({
  tool,
  disabled,
  onTool,
  mirror,
  onMirror,
}: {
  tool: InstructionTool;
  disabled: boolean;
  onTool: (tool: InstructionTool) => void;
  /** Null hides the box: the project file tab has no copy to the other tool. */
  mirror: boolean | null;
  onMirror: (mirror: boolean) => void;
}) {
  const other = INSTRUCTION_TREES[otherProvider(tool)];
  return (
    <div className="scope-row">
      <span className="meta">For</span>
      <span className="agent-mode" role="group" aria-label="Which tool the files are for">
        {(Object.keys(INSTRUCTION_TREES) as InstructionTool[]).map((id) => (
          <button key={id} type="button" disabled={disabled} aria-pressed={tool === id} onClick={() => onTool(id)}>
            {INSTRUCTION_TREES[id].label}
          </button>
        ))}
      </span>
      {mirror === null ? null : (
        <label className="check">
          <input type="checkbox" checked={mirror} onChange={(event) => onMirror(event.target.checked)} />
          Also save to {other.dir}
        </label>
      )}
    </div>
  );
}

export function BodyField({
  id,
  label,
  value,
  preview,
  tool,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  preview: InstructionDraftShape;
  tool: InstructionTool;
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
        <InstructionPreview draft={preview} tool={tool} />
      )}
    </>
  );
}
