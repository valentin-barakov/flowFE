import { draftChip, draftFile, draftMarkdown, type InstructionDraftShape, type InstructionTool } from "../../shared/instruction-draft.js";
import { Markdown } from "../markdown/Markdown.js";

type InstructionPreviewProps = {
  draft: InstructionDraftShape;
  /** "This repo" or "Workspace folder". Left out in the manual editor. */
  scopeLabel?: string;
  tool?: InstructionTool;
};

export function InstructionPreview({ draft, scopeLabel, tool = "cursor" }: InstructionPreviewProps) {
  const chip = draftChip(draft, tool);
  return (
    <article className="preview-card" aria-label="Draft preview" role="status">
      <header>
        <h3>{draft.name === "" ? "Untitled" : draft.name}</h3>
        <span className="preview-chip">{draft.kind === "skill" ? "Skill" : "Rule"}</span>
        {chip !== null ? <span className="preview-chip">{chip}</span> : null}
      </header>
      <p className="preview-desc">{draft.description === "" ? "No description" : draft.description}</p>
      <p className="meta">
        {scopeLabel === undefined ? "" : `${scopeLabel} · `}
        {draftFile(draft, tool)}
      </p>
      <div className="preview-body">
        <Markdown text={draftMarkdown(draft)} />
      </div>
    </article>
  );
}
