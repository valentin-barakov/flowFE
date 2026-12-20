// The text Mango sends to the agent. The stored user message stays the user's own words.
import type { Message } from "../../shared/ipc.js";

export const PROJECT_FIRST =
  "When a project instruction and a user-level instruction conflict, follow the project one.";

const PROJECT_SKILL_FALLBACK = "Follow a user skill when the project has no skill for that request.";

export const PROJECT_WINS = `${PROJECT_FIRST} ${PROJECT_SKILL_FALLBACK}`;

export const ASK_USER =
  "When a decision needs the user, call the ask_user_question tool and wait for its result. Do not ask them to type the choice in the chat.";

export const IMPLEMENT_PLAN =
  "When the user asks to implement a plan, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/implement-plan/SKILL.md and follow that skill.";

export const PR_REVIEW =
  "When the user asks to review a pull request, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/pr-review/SKILL.md and follow that skill.";

export const SIDE_AGENT =
  "When a skill tells you to run the architect or the reviewer on claude-sonnet-5-5-high, call run_architect or run_review with the filled prompt and wait. The tool result is that agent's report. Do not launch a Task for that role.";

const SEED_LIMIT = 20;
const SEED_CLIP = 8_000;

export type SeedMessage = { role: "user" | "agent"; text: string };

export function selectSeed(messages: readonly Message[]): SeedMessage[] {
  const text: SeedMessage[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "agent") continue;
    if (message.text.trim() === "") continue;
    text.push({ role: message.role, text: message.text });
  }
  return text.slice(-SEED_LIMIT);
}

/** The earlier conversation, as the "Earlier conversation, text only" block. Empty when there is none. */
export function seedLines(seed: readonly SeedMessage[] | null): string[] {
  if (seed === null || seed.length === 0) return [];
  const lines = ["Earlier conversation, text only. Continue from it."];
  for (const message of seed) {
    const who = message.role === "user" ? "User" : "Agent";
    lines.push(`${who}: ${clip(message.text, SEED_CLIP)}`);
  }
  return lines;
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

export function buildPrompt(userText: string, seed: readonly SeedMessage[] | null, shared: readonly string[] = []): string {
  const parts = [PROJECT_WINS, ASK_USER, IMPLEMENT_PLAN, PR_REVIEW, SIDE_AGENT];
  if (shared.length > 0) parts.push(shared.join("\n"));
  parts.push(...seedLines(seed));
  parts.push(userText);
  return parts.join("\n\n");
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}
