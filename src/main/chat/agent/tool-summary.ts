// Turns the arguments of an SDK tool call into the one short line the chat shows.
// No SDK import, no I/O. The provider streams call it.
import { normalizeToolName } from "../../../shared/tool-name.js";

/** First key found wins. Shell commands come first, then searches, then paths. */
const KEYS = [
  "command",
  "cmd",
  "query",
  "searchTerm",
  "pattern",
  "globPattern",
  "glob_pattern",
  "glob",
  "url",
  "path",
  "file_path",
  "filePath",
  "filename",
  "fileName",
  "target_file",
  "targetFile",
  "relative_workspace_path",
  "relativeWorkspacePath",
  "file",
  "targetDirectory",
  "target_directory",
] as const;

const MAX_DETAIL = 160;

export function toolDetail(args: unknown, cwd: string, toolName = ""): string {
  const record = flatten(asRecord(args));
  if (isMcp(toolName, record)) {
    const label = mcpLabel(record);
    if (label !== "") return clip(label, MAX_DETAIL);
  }
  const text = firstText(record ?? args).replace(/\s+/g, " ").trim();
  if (text === "") return "";
  return clip(relativeTo(text, cwd), MAX_DETAIL);
}

/** "Draft skill: name" for a propose_instruction call. Any other call gives null. */
export function proposalLabel(toolName: string, args: unknown): string | null {
  const record = flatten(asRecord(args));
  const wrapped = record === null ? "" : textAt(record, ["toolName", "tool"]);
  const isPropose = [toolName, wrapped].some((value) =>
    normalizeToolName(value).includes("propose_instruction"),
  );
  if (!isPropose) return null;
  const kind = record === null ? "" : textAt(record, ["kind"]);
  if (kind !== "skill" && kind !== "rule") return "Draft";
  const name = record === null ? "" : textAt(record, ["name"]);
  return clip(name === "" ? `Draft ${kind}` : `Draft ${kind}: ${name}`, MAX_DETAIL);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry): entry is string =>
        typeof entry === "string" && entry.trim() !== "",
    )
    .map((entry) => entry.trim());
}

function toolNames(
  toolName: string,
  record: Record<string, unknown> | null,
): string[] {
  const wrapped =
    record === null ? "" : textAt(record, ["toolName", "tool", "name"]);
  return [toolName, wrapped].map((value) => normalizeToolName(value));
}

/** The detail line for run_group, remove_worktree, run_repo, remove_group, and clear_repo_chat. Any other call gives null. */
export function delegateLabel(toolName: string, args: unknown): string | null {
  const record = flatten(asRecord(args));
  if (record === null) return null;
  const names = toolNames(toolName, record);
  const hit = (needle: string) => names.some((value) => value.includes(needle));
  if (hit("run_group")) {
    const repos = stringList(record.repos);
    const branch = textAt(record, ["branch"]);
    if (repos.length === 0) return null;
    const line = `${repos.join(" + ")} · ${branch === "" ? "current checkouts" : branch}`;
    return clip(line, MAX_DETAIL);
  }
  if (hit("remove_worktree")) {
    const worktree = textAt(record, ["worktree"]);
    return worktree === "" ? null : clip(worktree, MAX_DETAIL);
  }
  if (hit("run_repo")) {
    const repo = textAt(record, ["repo"]);
    const branch = textAt(record, ["branch"]);
    if (repo === "") return null;
    return clip(branch === "" ? repo : `${repo} · ${branch}`, MAX_DETAIL);
  }
  if (hit("remove_group")) {
    const group = textAt(record, ["group"]);
    return group === "" ? null : clip(group, MAX_DETAIL);
  }
  if (hit("clear_repo_chat")) {
    const repo = textAt(record, ["repo"]);
    return repo === "" ? null : clip(repo, MAX_DETAIL);
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
    try {
      return asRecord(JSON.parse(trimmed) as unknown);
    } catch {
      return null;
    }
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** The SDK sometimes wraps the call as `{ args: { path } }`. Outer fields win over the inner bag. */
function flatten(record: Record<string, unknown> | null): Record<string, unknown> | null {
  if (record === null) return null;
  const inner = asRecord(record.args);
  if (inner === null) return record;
  return { ...inner, ...record };
}

function isMcp(toolName: string, record: Record<string, unknown> | null): boolean {
  if (toolName.toLowerCase().includes("mcp")) return true;
  if (record === null) return false;
  return typeof record.providerIdentifier === "string" || typeof record.serverIdentifier === "string";
}

function mcpLabel(record: Record<string, unknown> | null): string {
  if (record === null) return "";
  const server = textAt(record, ["providerIdentifier", "serverIdentifier", "serverName", "server"]);
  const tool = textAt(record, ["toolName"]);
  const named = textAt(record, ["name"]);
  const serverLabel = server !== "" ? server : named !== "" && named !== tool ? named : "";
  if (serverLabel !== "" && tool !== "" && serverLabel !== tool) return `${serverLabel} ${tool}`;
  if (tool !== "") return tool;
  return serverLabel;
}

function textAt(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const item = record[key];
    if (typeof item === "string" && item.trim() !== "") return item.trim();
  }
  return "";
}

function firstText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "";
  const record = value as Record<string, unknown>;
  for (const key of KEYS) {
    const item = record[key];
    if (typeof item === "string" && item.trim() !== "") return item;
  }
  const paths = record["paths"];
  if (Array.isArray(paths)) {
    const names = paths.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
    const first = names[0];
    if (first !== undefined) return names.length > 1 ? `${first} +${names.length - 1}` : first;
  }
  return "";
}

function relativeTo(text: string, cwd: string): string {
  if (cwd === "") return text;
  if (text === cwd) return ".";
  const prefix = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

const DESCRIPTION_MAX = 200;
const MODEL_MAX = 120;

/** The title and model of a Task call. The prompt stays off the card. */
export function taskFields(args: unknown): { description: string; model?: string } | null {
  const record = flatten(asRecord(args));
  if (record === null) return null;
  const description = textAt(record, ["description"]).replace(/\s+/g, " ").trim();
  if (description === "") return null;
  const model = textAt(record, ["model"]).replace(/\s+/g, " ").trim();
  return {
    description: clip(description, DESCRIPTION_MAX),
    ...(model === "" ? {} : { model: clip(model, MODEL_MAX) }),
  };
}

const TOOL_LABEL: Record<string, string> = {
  read: "Read",
  edit: "Edit",
  write: "Write",
  delete: "Delete",
  shell: "Shell",
  grep: "Grep",
  glob: "Glob",
  ls: "List",
  semSearch: "Search",
  mcp: "MCP",
  createPlan: "Plan",
  updateTodos: "Todos",
  task: "Subagent",
};

export type TaskActivity = { callId: string; line: string; replace: boolean };

/**
 * One line for the subagent card, from a nested `tool-call-delta`.
 * `replace` is false for "Thinking", so a tool line already on the card stays.
 * The public run stream drops these nested updates, so the caller listens on `send({ onDelta })`.
 */
export function taskActivity(
  update: { type: string; callId?: string; taskUpdate?: { type: string; toolCall?: { type?: string; args?: unknown } } },
  cwd: string,
): TaskActivity | null {
  if (update.type !== "tool-call-delta") return null;
  const callId = update.callId?.trim() ?? "";
  if (callId === "") return null;
  const nested = update.taskUpdate;
  if (nested === undefined) return null;
  if (nested.type === "thinking-delta") return { callId, line: "Thinking", replace: false };
  if (nested.type !== "tool-call-started" && nested.type !== "partial-tool-call" && nested.type !== "tool-call-completed") {
    return null;
  }
  const kind = nested.toolCall?.type?.trim() ?? "";
  if (kind === "") return null;
  const detail = toolDetail(nested.toolCall?.args, cwd, kind);
  const title = TOOL_LABEL[kind] ?? kind;
  return { callId, line: clip(detail === "" ? title : `${title} ${detail}`, MAX_DETAIL), replace: true };
}
