import { useEffect, useRef, useState } from "react";
import { INSTRUCTION_TREES, type InstructionTool } from "../../shared/instruction-draft.js";
import type { Banner } from "../state.js";
import type { BuilderApi } from "./builder-api.js";
import { ToolSwitch } from "./editor-parts.js";
import { RulesEditor } from "./RulesEditor.js";
import { SkillsEditor } from "./SkillsEditor.js";

type Mode = "rules" | "skills" | "agents";

type InstructionsProps = {
  repo: string;
  builder: BuilderApi;
  /** False when the workspace folder is itself the repo, or in an agent chat: there is no folder above to save to. */
  showScope: boolean;
  /** The tool the screen opens on: the chat's own agent. */
  defaultTool: InstructionTool;
  banner: Banner | null;
  canRetry: boolean;
  onBack: () => void;
  onChanged: () => Promise<boolean>;
  onDismiss: () => void;
  onRetry: () => void;
  onSetup: () => void;
};

export function Instructions({ repo, builder, showScope, defaultTool, banner, canRetry, onBack, onChanged, onDismiss, onRetry, onSetup }: InstructionsProps) {
  const [mode, setMode] = useState<Mode>("rules");
  const [tool, setTool] = useState<InstructionTool>(defaultTool);
  const [mirror, setMirror] = useState(false);
  const dirty = useRef({ rules: false, skills: false, agents: false });

  function changeTool(next: InstructionTool): void {
    if (next === tool) return;
    const unsaved = dirty.current.rules || dirty.current.skills || dirty.current.agents;
    if (unsaved && !window.confirm("Discard unsaved changes?")) return;
    setTool(next);
  }

  function back(): void {
    const unsaved = dirty.current.rules || dirty.current.skills || dirty.current.agents;
    if (unsaved && !window.confirm("Discard unsaved changes?")) return;
    onBack();
  }

  return (
    <section className="editor">
      <div className="thread-head">
        <button type="button" className="back" onClick={back}>
          Chat
        </button>
        <div className="titles">
          <h2>Rules and skills</h2>
          <span className="meta">Saved changes apply to the next message</span>
        </div>
      </div>
      {banner ? (
        <div className="banners">
          <div className="banner" role="status">
            <strong>{banner.title}</strong>
            {banner.body}
            <span className="actions">
              {canRetry ? (
                <button type="button" className="btn" onClick={onRetry}>
                  Retry
                </button>
              ) : null}
              {banner.setup ? (
                <button type="button" className="btn" onClick={onSetup}>
                  Setup
                </button>
              ) : null}
              <button type="button" className="btn" onClick={onDismiss}>
                Dismiss
              </button>
            </span>
          </div>
        </div>
      ) : null}
      <ToolSwitch tool={tool} disabled={false} onTool={changeTool} mirror={mode === "agents" ? null : mirror} onMirror={setMirror} />
      <div className="mode-switch" role="tablist" aria-label="Instruction files">
        <button type="button" role="tab" aria-current={mode === "rules" ? "true" : undefined} onClick={() => setMode("rules")}>
          Rules
        </button>
        <button type="button" role="tab" aria-current={mode === "skills" ? "true" : undefined} onClick={() => setMode("skills")}>
          Skills
        </button>
        <button type="button" role="tab" aria-current={mode === "agents" ? "true" : undefined} onClick={() => setMode("agents")}>
          {INSTRUCTION_TREES[tool].agentsFile}
        </button>
      </div>
      <div className="editor-pane" hidden={mode !== "rules"}>
        <RulesEditor key={tool} tool={tool} mirror={mirror} repo={repo} builder={builder} showScope={showScope} onChanged={onChanged} onDirty={(value) => { dirty.current.rules = value; }} />
      </div>
      <div className="editor-pane" hidden={mode !== "skills"}>
        <SkillsEditor key={tool} tool={tool} mirror={mirror} repo={repo} builder={builder} showScope={showScope} onChanged={onChanged} onDirty={(value) => { dirty.current.skills = value; }} />
      </div>
      <div className="editor-pane" hidden={mode !== "agents"}>
        <AgentsEditor key={tool} tool={tool} repo={repo} onChanged={onChanged} onDirty={(value) => { dirty.current.agents = value; }} />
      </div>
    </section>
  );
}

function AgentsEditor({ repo, tool, onChanged, onDirty }: { repo: string; tool: InstructionTool; onChanged: () => Promise<boolean>; onDirty: (dirty: boolean) => void }) {
  const file = INSTRUCTION_TREES[tool].agentsFile;
  const [body, setBody] = useState("");
  const [baseline, setBaseline] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = body !== baseline;

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:agentsmd.read", { repo, tool }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setBody(result.value.body);
      setBaseline(result.value.body);
    });
    return () => {
      cancelled = true;
    };
  }, [repo, tool]);

  async function save(): Promise<void> {
    if (!dirty) {
      setStatus("No changes to save.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:agentsmd.write", { repo, tool, body });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setBody(result.value.body);
    setBaseline(result.value.body);
    const pending = await onChanged();
    setStatus(pending ? "Saved. It applies to the next message." : "Saved.");
  }

  return (
    <div className="shell">
      <div className="col">
        <h2>Project</h2>
        <div className="scroll">
          <button type="button" className="project" aria-current="true">
            <strong>{file}</strong>
            <small>Project instructions</small>
          </button>
        </div>
      </div>
      <div className="col">
        <form
          className="editor-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void save();
          }}
        >
          <h2>{file}</h2>
          {tool === "claude" ? (
            <p className="editor-note">Claude Code reads AGENTS.md only when there is no CLAUDE.md. To share one file, put the line @AGENTS.md in CLAUDE.md.</p>
          ) : null}
          <p className="editor-note">A saved change applies to the next message.</p>
          <label htmlFor="agents-body">Body</label>
          <textarea
            id="agents-body"
            className="editor-body"
            rows={16}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          {error ? <p className="error">{error}</p> : null}
          {status ? <p className="meta">{status}</p> : null}
          <div className="actions">
            <button type="submit" className="btn primary" disabled={busy || !dirty}>
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
