// The text put in front of each message of a custom agent chat. Built on every send,
// so edits to the agent apply from the next message.
import type { PromptSkill } from "../../shared/custom-agents.js";
import {
  ASK_USER,
  PROJECT_FIRST,
  seedLines,
  type SeedMessage,
} from "./prompt.js";

export type { PromptSkill };

export type AgentPromptInput = {
  agentName: string;
  prompt: string;
  skills: readonly PromptSkill[];
  /** Absolute path of this agent's notes file. The file exists (it can be empty). */
  memoryFile: string;
  workspaceRoot: string;
  text: string;
  seed: readonly SeedMessage[] | null;
};

const SOURCE_LABEL: Record<PromptSkill["source"], string> = {
  agent: "this agent's own skill",
  project: "project skill",
  user: "your skill",
};

function skillBlock(skills: readonly PromptSkill[]): string[] {
  if (skills.length === 0) {
    return ["This agent has no skills. Do not use any skill, even one you can see.", ""];
  }
  return [
    "Skills for this agent. Use only the skills listed here. Do not use or read any other skill, even one you can see. Read a skill's file before you use it, and follow it when the task fits it:",
    ...skills.map(
      (skill) =>
        `- ${skill.name} (${SOURCE_LABEL[skill.source]}): ${skill.description.replace(/\s+/g, " ").trim()}\n  File: ${skill.file}`,
    ),
    "",
  ];
}

const RUN_REPO =
  "To work inside one repo, call run_repo with that repo's folder name and the message it should receive, and wait. The result is that repo agent's reply. The repo keeps its own chat, and this continues it. Pass one repo at a time.";

const RUN_GROUP =
  "To change two or more repos together on one branch, call run_group with the repo folder names, a new unique branch name, and the whole task, and wait. The group agent does not see this conversation, so put everything it needs in the task. The result starts with the group id, then the group agent's reply. The group stays in the left menu for the user to review and keep talking to. To work in one repo, use run_repo instead.";

const REMOVE_CHATS =
  "Leave a group or a repo chat open unless the user or your instructions tell you to clean up. To remove a group you made with run_group, call remove_group with its id. It is refused while the group agent runs and while any repo has uncommitted changes, so ask the group agent to commit first when needed. Branches always stay. To erase a repo chat you used with run_repo, call clear_repo_chat. That deletes every message in it, including the user's, so use it only when told to.";

const ASK_AGENT =
  "To get help from another custom agent, call ask_agent with that agent's name and the message it should receive, and wait. The result is that agent's reply. Each call opens a new chat of that agent, so put everything it needs in the message. Do not ask an agent that is already waiting on you.";

function memoryBlock(file: string): string[] {
  return [
    "Memory for this agent. It is a notes file that you share with every other chat of this agent:",
    `File: ${file}`,
    "- Read it before you start. It can be empty.",
    "- When you finish a task, add short notes that a later chat needs: conventions you found, mistakes to avoid, decisions the user made. Remove notes that are out of date. Keep the file under 20 000 characters.",
    "- Never write secrets, tokens, passwords, or the contents of private files in it. The user can read and edit this file.",
    "",
  ];
}

export function buildAgentPrompt(input: AgentPromptInput): string {
  const lines: string[] = [
    `You are the custom agent "${input.agentName}".`,
    `You work in the workspace folder ${input.workspaceRoot}. It can hold several repos. Look at the repo you need before you change anything.`,
    "",
  ];
  const instructions = input.prompt.trim();
  if (instructions !== "") lines.push("Your instructions:", instructions, "");
  lines.push(...skillBlock(input.skills));
  lines.push(...memoryBlock(input.memoryFile));
  lines.push(
    PROJECT_FIRST,
    "",
    ASK_USER,
    "",
    RUN_REPO,
    "",
    RUN_GROUP,
    "",
    REMOVE_CHATS,
    "",
    ASK_AGENT,
    "",
  );
  lines.push(...seedLines(input.seed));
  lines.push(input.text);
  return lines.join("\n");
}
