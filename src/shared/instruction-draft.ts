// The draft a builder agent proposes, and the ids and limits around it. No I/O.
// Main, preload, and renderer all import this file.
import { z } from "zod";
import { SKILL_NAME } from "./custom-agents.js";
import { ProviderIdSchema, type ProviderId } from "./providers.js";

/** `bld_` plus 8 lowercase hex characters. One AI builder chat. It is also a valid RepoName. */
export const BUILDER_ID = /^bld_[0-9a-f]{8}$/;

export function isBuilderId(name: string): boolean {
  return BUILDER_ID.test(name);
}

export const INSTRUCTION_DESCRIPTION_MAX = 4_000;
export const INSTRUCTION_GLOBS_MAX = 1_000;
export const INSTRUCTION_BODY_MAX = 200_000;

export const InstructionKindSchema = z.enum(["skill", "rule"]);
export type InstructionKind = z.infer<typeof InstructionKindSchema>;

/** `repo` is the repo's own tree (`.cursor` or `.claude`). `workspace` is that tree of the workspace folder that holds every repo. */
export const InstructionScopeSchema = z.enum(["repo", "workspace"]);
export type InstructionScope = z.infer<typeof InstructionScopeSchema>;

/** A saved skill or rule that a builder chat changes. */
export type InstructionTarget = { name: string; scope: InstructionScope };

const DraftName = z.string().regex(SKILL_NAME, "Use a lowercase name: letters, numbers, and hyphens").max(64);
const DraftDescription = z
  .string()
  .trim()
  .min(1, "Describe what it does and when to use it")
  .max(INSTRUCTION_DESCRIPTION_MAX);
const DraftBody = z.string().min(1, "Write a body").max(INSTRUCTION_BODY_MAX);

const SkillDraftSchema = z.object({
  kind: z.literal("skill"),
  name: DraftName,
  description: DraftDescription,
  body: DraftBody,
});

const RuleDraftSchema = z
  .object({
    kind: z.literal("rule"),
    name: DraftName,
    description: DraftDescription,
    alwaysApply: z.boolean(),
    globs: z.string().trim().max(INSTRUCTION_GLOBS_MAX),
    body: DraftBody,
  })
  .refine((draft) => !(draft.alwaysApply && draft.globs !== ""), {
    message: "Pick one: alwaysApply true, or globs. Not both.",
    path: ["globs"],
  });

export const InstructionDraftSchema = z.discriminatedUnion("kind", [SkillDraftSchema, RuleDraftSchema]);
export type InstructionDraft = z.infer<typeof InstructionDraftSchema>;

/** What the preview card draws. A draft fits it, and so does a form that is still being typed. */
export type InstructionDraftShape =
  | { kind: "skill"; name: string; description: string; body: string }
  | { kind: "rule"; name: string; description: string; alwaysApply: boolean; globs: string; body: string };

/** Which tool's files an editor reads and writes. The ids are the provider ids. */
export const InstructionToolSchema = ProviderIdSchema;
export type InstructionTool = ProviderId;

/** Where one tool keeps its rules, skills and project file inside a folder. */
export type InstructionTree = {
  dir: string;
  ruleExt: string;
  agentsFile: string;
  label: string;
};

export const INSTRUCTION_TREES: Record<InstructionTool, InstructionTree> = {
  cursor: { dir: ".cursor", ruleExt: ".mdc", agentsFile: "AGENTS.md", label: "Cursor" },
  claude: { dir: ".claude", ruleExt: ".md", agentsFile: "CLAUDE.md", label: "Claude" },
};

export function draftFile(
  draft: Pick<InstructionDraftShape, "kind" | "name">,
  tool: InstructionTool = "cursor",
): string {
  const tree = INSTRUCTION_TREES[tool];
  const name = draft.name === "" ? "<name>" : draft.name;
  return draft.kind === "skill"
    ? `${tree.dir}/skills/${name}/SKILL.md`
    : `${tree.dir}/rules/${name}${tree.ruleExt}`;
}

/** The "when does it apply" chip of a rule. A skill has none. A Claude rule with no paths always loads. */
export function draftChip(draft: InstructionDraftShape, tool: InstructionTool = "cursor"): string | null {
  if (draft.kind === "skill") return null;
  if (draft.alwaysApply) return "Always applies";
  if (draft.globs.trim() !== "") return `Matches ${draft.globs.trim()}`;
  return tool === "claude" ? "Always applies" : "Agent decides";
}

export function draftMarkdown(draft: InstructionDraftShape): string {
  return draft.body.trim() === "" ? "_No body yet._" : draft.body;
}
