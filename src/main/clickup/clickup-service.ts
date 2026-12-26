// ClickUp tasks for the signed-in account. Main process only.
// clickup.bin holds the personal API token, the user, and the workspaces, encrypted with safeStorage.
// Requests go to https://api.clickup.com and nowhere else. The window never sees the token.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  CLICKUP_MAX_PAGE,
  CLICKUP_PAGE_SIZE,
  CLICKUP_TASK_ID,
  CLICKUP_WORKSPACE_ID,
  clickupColumn,
  clickupStatusCategory,
  clickupTaskUrl,
  clickupTaskUrlFor,
  isFinishedStatusType,
} from "../../shared/clickup.js";
import { writeAtomic } from "../store/atomic-write.js";
import type { ClickupStatus, ClickupTask, ClickupTasksResult, ErrorCode } from "../../shared/ipc.js";
import { TICKET_LIMITS, type TicketContext } from "../../shared/implement.js";
import type { SecretBox } from "../store/settings-store.js";

export class ClickupError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "ClickupError";
    this.code = code;
    this.retryable = retryable;
  }
}

const API = "https://api.clickup.com/api/v2";
const REQUEST_TIMEOUT_MS = 20_000;

const WorkspaceSchema = z.object({
  id: z.string().regex(CLICKUP_WORKSPACE_ID),
  name: z.string(),
});

const ClickupDataSchema = z.object({
  token: z.string().nullable(),
  userId: z.number().int().positive().nullable(),
  userName: z.string().nullable(),
  workspaces: z.array(WorkspaceSchema),
  workspaceId: z.string().regex(CLICKUP_WORKSPACE_ID).nullable(),
});
type ClickupData = z.infer<typeof ClickupDataSchema>;

const EMPTY_DATA: ClickupData = {
  token: null,
  userId: null,
  userName: null,
  workspaces: [],
  workspaceId: null,
};

const UserResponseSchema = z.object({
  user: z.object({
    id: z.number().int().positive(),
    username: z.string().nullish(),
    email: z.string().nullish(),
  }),
});

const TeamsResponseSchema = z.object({ teams: z.array(z.unknown()) });
const ApiTeamSchema = z.object({
  id: z.string().regex(CLICKUP_WORKSPACE_ID),
  name: z.string().nullish(),
});

const ApiTaskSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  date_updated: z.string().nullish(),
  status: z
    .object({
      status: z.string(),
      type: z.string().nullish(),
    })
    .nullish(),
  list: z.object({ name: z.string().nullish() }).nullish(),
});

const TasksResponseSchema = z.object({
  tasks: z.array(z.unknown()),
  last_page: z.boolean().nullish(),
});

const ApiTaskDetailSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  markdown_description: z.string().nullish(),
  text_content: z.string().nullish(),
  status: z.object({ status: z.string() }).nullish(),
  priority: z.object({ priority: z.string().nullish() }).nullish(),
  tags: z.array(z.object({ name: z.string() })).nullish(),
  assignees: z.array(z.object({ username: z.string().nullish() })).nullish(),
  subtasks: z.array(z.unknown()).nullish(),
});
const ApiSubtaskSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  status: z.object({ status: z.string() }).nullish(),
});
const CommentsResponseSchema = z.object({ comments: z.array(z.unknown()) });
const ApiCommentSchema = z.object({
  comment_text: z.string().nullish(),
  user: z.object({ username: z.string().nullish() }).nullish(),
  date: z.string().nullish(),
});

export type ClickupService = {
  status(): ClickupStatus;
  /** Checks the token with ClickUp, then saves it with the user and the workspaces. A bad token writes nothing. */
  saveToken(token: string): Promise<ClickupStatus>;
  /** Writes an empty record over the file. */
  clear(): ClickupStatus;
  selectWorkspace(id: string): ClickupStatus;
  tasks(input: { page?: string | undefined }): Promise<ClickupTasksResult>;
  open(id: string): Promise<void>;
  /** The full task for the Implement prompt. Comments that cannot be read are left out. */
  ticket(id: string): Promise<TicketContext>;
};

export type ClickupOptions = {
  userDataDir: string;
  secrets: SecretBox;
  openExternal(url: string): Promise<void>;
  fetch?: typeof globalThis.fetch;
};

/**
 * Reads a task-list response. A row that does not parse, whose id is odd, or whose status
 * type is done or closed is skipped, except a `qa passed` task. `lastPage` falls back to
 * "fewer than a full page".
 */
export function parseTasksResponse(
  body: unknown,
): { tasks: ClickupTask[]; lastPage: boolean } | null {
  const parsed = TasksResponseSchema.safeParse(body);
  if (!parsed.success) return null;
  const tasks: ClickupTask[] = [];
  for (const raw of parsed.data.tasks) {
    const row = ApiTaskSchema.safeParse(raw);
    if (!row.success || !CLICKUP_TASK_ID.test(row.data.id)) continue;
    const type = row.data.status?.type;
    const status = row.data.status?.status ?? "";
    if (isFinishedStatusType(type) && clickupColumn(status, "") !== "qaPassed")
      continue;
    tasks.push({
      id: row.data.id,
      name: clip(row.data.name ?? "", 500),
      status: clip(status, 100),
      statusCategory: clickupStatusCategory(type),
      list: clip(row.data.list?.name ?? "", 200),
      updated: isoFromMillis(row.data.date_updated),
    });
  }
  const lastPage = parsed.data.last_page ?? parsed.data.tasks.length < CLICKUP_PAGE_SIZE;
  return { tasks, lastPage };
}

/** Reads one task and its comment answer. A comments answer that does not parse gives no comments. */
export function parseTaskDetail(task: unknown, comments: unknown): TicketContext | null {
  const parsed = ApiTaskDetailSchema.safeParse(task);
  if (!parsed.success || !CLICKUP_TASK_ID.test(parsed.data.id)) return null;
  const row = parsed.data;
  const list = CommentsResponseSchema.safeParse(comments);
  const kept = (list.success ? list.data.comments : [])
    .flatMap((raw) => {
      const comment = ApiCommentSchema.safeParse(raw);
      return comment.success ? [comment.data] : [];
    })
    .sort((a, b) => (Number(a.date) || 0) - (Number(b.date) || 0))
    .slice(-TICKET_LIMITS.recentComments)
    .map((comment) => ({
      author: clip(comment.user?.username ?? "", TICKET_LIMITS.commentAuthor),
      at: isoFromMillis(comment.date).slice(0, 10),
      text: clip(comment.comment_text ?? "", TICKET_LIMITS.comment),
    }));
  const subtasks = (row.subtasks ?? []).flatMap((raw) => {
    const sub = ApiSubtaskSchema.safeParse(raw);
    if (!sub.success || !CLICKUP_TASK_ID.test(sub.data.id)) return [];
    return [{
      key: sub.data.id,
      title: clip(sub.data.name ?? "", TICKET_LIMITS.subtaskTitle),
      status: clip(sub.data.status?.status ?? "", TICKET_LIMITS.subtaskStatus),
    }];
  });
  return {
    source: "clickup",
    key: row.id,
    url: clickupTaskUrlFor(row.id),
    title: clip(row.name ?? "", TICKET_LIMITS.title),
    type: "Task",
    status: clip(row.status?.status ?? "", TICKET_LIMITS.status),
    priority: clip(row.priority?.priority ?? "", TICKET_LIMITS.priority),
    assignee: clip((row.assignees ?? []).map((user) => user.username ?? "").filter(Boolean).join(", "), TICKET_LIMITS.assignee),
    labels: (row.tags ?? []).slice(0, TICKET_LIMITS.labels).map((tag) => clip(tag.name, TICKET_LIMITS.label)),
    description: clip(row.markdown_description || row.text_content || "", TICKET_LIMITS.description),
    comments: kept,
    subtasks: subtasks.slice(0, TICKET_LIMITS.subtasks),
  };
}

export function createClickupService(options: ClickupOptions): ClickupService {
  const file = path.join(options.userDataDir, "clickup.bin");
  const doFetch = options.fetch ?? globalThis.fetch;
  let cache: ClickupData | null = null;

  function load(): ClickupData {
    if (cache === null) cache = readData();
    return cache;
  }

  function readData(): ClickupData {
    if (!existsSync(file) || !options.secrets.isEncryptionAvailable()) return EMPTY_DATA;
    try {
      const parsed = ClickupDataSchema.safeParse(
        JSON.parse(options.secrets.decryptString(readFileSync(file))) as unknown,
      );
      if (!parsed.success) return EMPTY_DATA;
      const data = parsed.data;
      if (data.token !== null && data.userId === null) return EMPTY_DATA;
      if (
        data.workspaceId !== null &&
        !data.workspaces.some((workspace) => workspace.id === data.workspaceId)
      )
        return EMPTY_DATA;
      return data;
    } catch {
      return EMPTY_DATA;
    }
  }

  function assertCanSave(): void {
    if (!options.secrets.isEncryptionAvailable()) {
      throw new ClickupError(
        "io_error",
        "This Mac cannot encrypt the ClickUp token right now.",
        false,
      );
    }
  }

  function save(next: ClickupData): void {
    assertCanSave();
    try {
      writeAtomic(file, options.secrets.encryptString(JSON.stringify(next)));
    } catch {
      throw new ClickupError("io_error", "Could not save the ClickUp settings.", false);
    }
    cache = next;
  }

  function status(): ClickupStatus {
    const data = load();
    return {
      tokenSet: data.token !== null,
      userName: data.userName,
      workspaces: data.workspaces,
      workspaceId: data.workspaceId,
    };
  }

  async function get(
    token: string,
    pathAndQuery: string,
    notFoundMessage?: string,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(`${API}${pathAndQuery}`, {
        method: "GET",
        headers: { Authorization: token, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ClickupError(
        "io_error",
        "Could not reach ClickUp. Check the connection and try again.",
        true,
      );
    }
    if (!response.ok) throw httpFailure(response.status, notFoundMessage);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw unreadable();
    }
  }

  async function saveToken(token: string): Promise<ClickupStatus> {
    assertCanSave();
    const me = UserResponseSchema.safeParse(await get(token, "/user"));
    if (!me.success) throw unreadable();
    const teams = readTeams(await get(token, "/team"));
    if (teams === null) throw unreadable();
    if (teams.length === 0) {
      throw new ClickupError("not_found", "ClickUp shows no workspace for this token.", false);
    }
    const kept = load().workspaceId;
    const only = teams.length === 1 ? teams[0] : undefined;
    const workspaceId =
      only !== undefined
        ? only.id
        : teams.some((team) => team.id === kept)
          ? kept
          : null;
    const name = clip(me.data.user.username ?? me.data.user.email ?? "", 200);
    save({
      token,
      userId: me.data.user.id,
      userName: name === "" ? null : name,
      workspaces: teams,
      workspaceId,
    });
    return status();
  }

  function clear(): ClickupStatus {
    if (!existsSync(file)) {
      cache = EMPTY_DATA;
      return status();
    }
    save(EMPTY_DATA);
    return status();
  }

  function selectWorkspace(id: string): ClickupStatus {
    const data = load();
    if (data.token === null) {
      throw new ClickupError("not_ready", "Save a ClickUp token first.", false);
    }
    if (!data.workspaces.some((workspace) => workspace.id === id)) {
      throw new ClickupError(
        "invalid_input",
        "Unknown workspace. Save the token again to refresh the list.",
        false,
      );
    }
    save({ ...data, workspaceId: id });
    return status();
  }

  function requireWorkspace(): { token: string; userId: number; workspaceId: string } {
    const { token, userId, workspaceId } = load();
    if (token === null || userId === null || workspaceId === null) {
      throw new ClickupError(
        "not_ready",
        "Add your ClickUp token and choose a workspace in Setup.",
        false,
      );
    }
    return { token, userId, workspaceId };
  }

  async function tasks(input: { page?: string | undefined }): Promise<ClickupTasksResult> {
    const data = requireWorkspace();
    const page = input.page === undefined ? 0 : Number(input.page);
    if (!Number.isInteger(page) || page < 0 || page > CLICKUP_MAX_PAGE) {
      throw new ClickupError("invalid_input", "Unknown page.", false);
    }
    // Every value here is a validated number or a fixed word, so the brackets stay as ClickUp documents them.
    const query =
      `assignees[]=${data.userId}&include_closed=false&subtasks=true` +
      `&order_by=updated&reverse=true&page=${page}`;
    const body = await get(
      data.token,
      `/team/${data.workspaceId}/task?${query}`,
      "ClickUp could not find that workspace. Choose it again in Setup.",
    );
    const parsed = parseTasksResponse(body);
    if (parsed === null) throw unreadable();
    const next = parsed.lastPage || page >= CLICKUP_MAX_PAGE ? null : String(page + 1);
    return {
      tasks: parsed.tasks,
      ...(next !== null ? { nextPage: next } : {}),
    };
  }

  async function open(id: string): Promise<void> {
    requireWorkspace();
    const url = clickupTaskUrl(id);
    if (url === null) throw new ClickupError("invalid_input", "Unknown task id.", false);
    try {
      await options.openExternal(url);
    } catch {
      throw new ClickupError("io_error", "Could not open the browser.", true);
    }
  }

  async function ticket(id: string): Promise<TicketContext> {
    const data = requireWorkspace();
    if (clickupTaskUrl(id) === null) throw new ClickupError("invalid_input", "Unknown task id.", false);
    const task = await get(
      data.token,
      `/task/${id}?include_markdown_description=true&include_subtasks=true`,
      "ClickUp could not find that task.",
    );
    let comments: unknown = { comments: [] };
    try {
      comments = await get(data.token, `/task/${id}/comment`);
    } catch {
      // A task whose comments cannot be read still gives a prompt.
    }
    const detail = parseTaskDetail(task, comments);
    if (detail === null) throw unreadable();
    return detail;
  }

  return { status, saveToken, clear, selectWorkspace, tasks, open, ticket };
}

function readTeams(body: unknown): { id: string; name: string }[] | null {
  const parsed = TeamsResponseSchema.safeParse(body);
  if (!parsed.success) return null;
  const teams: { id: string; name: string }[] = [];
  for (const raw of parsed.data.teams) {
    const row = ApiTeamSchema.safeParse(raw);
    if (!row.success) continue;
    teams.push({ id: row.data.id, name: clip(row.data.name ?? row.data.id, 200) });
  }
  return teams;
}

function isoFromMillis(value: string | null | undefined): string {
  const millis = Number(value);
  if (!Number.isFinite(millis) || millis <= 0) return "";
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function unreadable(): ClickupError {
  return new ClickupError("io_error", "ClickUp sent an answer the app could not read.", true);
}

function httpFailure(status: number, notFoundMessage?: string): ClickupError {
  if (status === 401)
    return new ClickupError("auth", "ClickUp rejected the token. Check it in Setup.", false);
  if (status === 403)
    return new ClickupError("auth", "ClickUp refused this request for that token.", false);
  if (status === 404)
    return new ClickupError("not_found", notFoundMessage ?? "ClickUp could not find that.", false);
  if (status === 429)
    return new ClickupError("io_error", "ClickUp is busy. Try again in a moment.", true);
  if (status >= 500)
    return new ClickupError(
      "io_error",
      `ClickUp had a problem (HTTP ${status}). Try again.`,
      true,
    );
  return new ClickupError("io_error", `ClickUp refused the request (HTTP ${status}).`, false);
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}
