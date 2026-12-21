// propose_instruction: a builder chat shows a draft skill or rule in the preview. Nothing is saved.
import { InstructionDraftSchema } from "../../../shared/instruction-draft.js";
import { issueText, toolError } from "./errors.js";
import type { CustomTool, Json, Propose } from "./types.js";

const PROPOSE_TOOL_DESCRIPTION =
  "Show the user a draft skill or rule in the preview next to this chat. Nothing is saved: the user reads the preview and clicks Save, or tells you what to change. " +
  "Pass kind (skill or rule), name (lowercase letters, numbers, hyphens), description (what it does and when to use it), and body (markdown, no front matter). " +
  "For a rule also pass alwaysApply (true or false) and globs (a glob pattern, or empty). Never pass alwaysApply true together with globs. " +
  "Call it again with the whole draft to replace the preview.";

const PROPOSE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["skill", "rule"] },
    name: { type: "string", description: "Lowercase letters, numbers, and hyphens. At most 64 characters." },
    description: { type: "string", description: "What it does and when to use it." },
    body: { type: "string", description: "The markdown body, without front matter." },
    alwaysApply: { type: "boolean", description: "Rule only. True when the rule applies to every request." },
    globs: { type: "string", description: "Rule only. A glob such as src/renderer/**/*.tsx. Empty when there is none." },
  },
  required: ["kind", "name", "description", "body"],
};

export function proposeTool(propose: Propose): CustomTool {
  return {
    description: PROPOSE_TOOL_DESCRIPTION,
    inputSchema: PROPOSE_INPUT_SCHEMA,
    execute: async (args) => {
      // A skill has no rule fields. A rule that leaves them out means "not always, no globs".
      const candidate =
        args.kind === "rule"
          ? { ...args, alwaysApply: args.alwaysApply === true, globs: typeof args.globs === "string" ? args.globs : "" }
          : args;
      const parsed = InstructionDraftSchema.safeParse(candidate);
      if (!parsed.success) return toolError(issueText(parsed.error));
      propose(parsed.data);
      return "Draft shown. Ask the user to review the preview and click Save, or tell you what to change.";
    },
  };
}
