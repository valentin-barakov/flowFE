// The text Mango sends to the agent. The stored user message stays the user's own words.
import type { Message } from "../../../shared/ipc.js";
import type { ProviderId } from "../../../shared/providers.js";
import {
  ASK_USER,
  PROJECT_WINS,
  seedLines,
  type SeedMessage,
} from "../../../shared/prompt-lines.js";

/** The three lines that name a provider's own skill folders, subagent tool and model ids. */
export type ProviderLines = {
  implementPlan: string;
  prReview: string;
  sideAgent: string;
};

const CURSOR_LINES: ProviderLines = {
  implementPlan:
    "When the user asks to implement a plan, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/implement-plan/SKILL.md and follow that skill.",
  prReview:
    "When the user asks to review a pull request, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/pr-review/SKILL.md and follow that skill.",
  sideAgent:
    "When a skill tells you to run the architect or the reviewer on claude-sonnet-5-5-high, call run_architect or run_review with the filled prompt and wait. The tool result is that agent's report. Do not launch a Task for that role.",
};

const CLAUDE_LINES: ProviderLines = {
  implementPlan:
    "When the user asks to implement a plan, follow the project skill for that request. When the project has no such skill, read ~/.claude/skills/implement-plan/SKILL.md, or ~/.cursor/skills/implement-plan/SKILL.md when that file does not exist, and follow that skill.",
  prReview:
    "When the user asks to review a pull request, follow the project skill for that request. When the project has no such skill, read ~/.claude/skills/pr-review/SKILL.md, or ~/.cursor/skills/pr-review/SKILL.md when that file does not exist, and follow that skill.",
  sideAgent:
    "When a skill tells you to run the architect or the reviewer on claude-sonnet-5-5-high, call run_architect or run_review of the flow server with the filled prompt and wait. The tool result is that agent's report. Do not launch the Agent tool for that role.",
};

/** One entry per provider that has its own wording. A provider without an entry uses the Cursor lines. */
const PROVIDER_LINES: Partial<Record<ProviderId, ProviderLines>> = { cursor: CURSOR_LINES, claude: CLAUDE_LINES };

export function linesFor(provider: ProviderId): ProviderLines {
  return PROVIDER_LINES[provider] ?? CURSOR_LINES;
}

const SEED_LIMIT = 20;

export function selectSeed(messages: readonly Message[]): SeedMessage[] {
  const text: SeedMessage[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "agent") continue;
    if (message.text.trim() === "") continue;
    text.push({ role: message.role, text: message.text });
  }
  return text.slice(-SEED_LIMIT);
}

/** Names the folder picked for saved PR reviews. With no selection the prompt is unchanged. */
export function reviewsDirLines(dir: string | null): string[] {
  return dir === null ? [] : [`Save pull request reviews under ${dir}`];
}

/** Points the agent at the skills the user named with /. With none, the prompt is unchanged. */
export function skillRefLines(
  skills: readonly { name: string; files: readonly string[] }[],
): string[] {
  if (skills.length === 0) return [];
  return [
    "The user named these skills with /name in the message below. Read each file before you act, and follow it:",
    ...skills.flatMap((skill) =>
      skill.files.map((file) => `- /${skill.name}: ${file}`),
    ),
    "",
  ];
}

export type GroupLayout = {
  /** The chat's working directory. It holds one folder per repo and is not a git repo. */
  folder: string;
  branch: string;
  inPlace?: true;
  members: { name: string; dir: string; base: string }[];
};

/** For a group chat: where each repo is, which branch it is on, and where git works. */
export function groupLines(group: GroupLayout): string[] {
  if (group.inPlace === true) {
    return [
      `This chat works in ${group.members.length} repos at once, in their current checkouts. Work on each repo's current branch. If a repo is on its default branch (main or master), create a feature branch before editing. Run git status first and never discard or overwrite changes you did not make. The working directory ${group.folder} is not a git repo, so run git commands inside a repo folder.`,
      ...group.members.map((member) => `- ${member.name}: ${member.dir}`),
      "",
    ];
  }
  return [
    `This chat works in ${group.members.length} repos at once. Each is a separate git worktree on the new branch "${group.branch}". The working directory ${group.folder} is not a git repo, so run git commands inside a repo folder. Each repo has its own history and its own commits.`,
    ...group.members.map((member) => `- ${member.name}: ${member.dir} (cut from origin/${member.base})`),
    "",
  ];
}

export function buildPrompt(
  userText: string,
  seed: readonly SeedMessage[] | null,
  shared: readonly string[] = [],
  provider: ProviderId = "cursor",
): string {
  const lines = linesFor(provider);
  const parts = [
    PROJECT_WINS,
    ASK_USER,
    lines.implementPlan,
    lines.prReview,
    lines.sideAgent,
  ];
  if (shared.length > 0) parts.push(shared.join("\n"));
  parts.push(...seedLines(seed));
  parts.push(userText);
  return parts.join("\n\n");
}
