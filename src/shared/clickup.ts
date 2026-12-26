// Pure ClickUp checks shared by main, the window, and the check script. No I/O.

import { TICKET_COLUMNS, ticketColumn, type TicketColumn } from "./jira.js";

/** A task id as the API returns it, letters and digits. The task URL is built only from a match. */
export const CLICKUP_TASK_ID = /^[A-Za-z0-9]{3,40}$/;

/** A workspace (team) id. ClickUp sends it as a string of digits. */
export const CLICKUP_WORKSPACE_ID = /^[0-9]{1,20}$/;

/** A personal API token. Only the shape is checked here. ClickUp decides whether it is valid. */
export const CLICKUP_TOKEN = /^pk_[A-Za-z0-9_]{6,200}$/;

/** The page number sent back to turn the page. ClickUp pages start at 0. */
export const CLICKUP_PAGE = /^[0-9]{1,2}$/;

/** ClickUp returns at most 100 tasks per page. */
export const CLICKUP_PAGE_SIZE = 100;

/** The last page Mango asks for: 100 pages of 100 tasks. */
export const CLICKUP_MAX_PAGE = 99;

/** The browse URL for a task id that already matched `CLICKUP_TASK_ID`. */
export function clickupTaskUrlFor(id: string): string {
  return `https://app.clickup.com/t/${id}`;
}

/** The browse URL for one task, or null when the id is not acceptable. */
export function clickupTaskUrl(id: string): string | null {
  return CLICKUP_TASK_ID.test(id) ? clickupTaskUrlFor(id) : null;
}

export type ClickupStatusLike = {
  tokenSet: boolean;
  workspaces: { id: string; name: string }[];
  workspaceId: string | null;
};

/** True when a token is saved and the chosen workspace is one of the saved ones. The pane loads tasks only then. */
export function clickupReady(status: ClickupStatusLike | null): boolean {
  if (status === null || !status.tokenSet || status.workspaceId === null) return false;
  return status.workspaces.some((workspace) => workspace.id === status.workspaceId);
}

/** The workspace name shown in the pane header. Empty when none is chosen. */
export function workspaceLabel(status: ClickupStatusLike | null): string {
  if (status === null || status.workspaceId === null) return "";
  return status.workspaces.find((workspace) => workspace.id === status.workspaceId)?.name ?? "";
}

/** A ClickUp status type of `done` or `closed` means the task is finished. */
export function isFinishedStatusType(type: string | null | undefined): boolean {
  return type === "done" || type === "closed";
}

/**
 * The Jira-style category `ticketColumn` expects.
 * Type `open` is To Do. A missing type is empty, so the status name decides. Any other type is In Progress.
 */
export function clickupStatusCategory(type: string | null | undefined): string {
  if (type === undefined || type === null || type === "") return "";
  return type === "open" ? "To Do" : "In Progress";
}

export type ClickupColumn = TicketColumn | "testing" | "qaPassed";

/** The Jira columns, then the two ClickUp has on top of them. */
export const CLICKUP_COLUMNS: readonly { id: ClickupColumn; label: string }[] =
  [
    ...TICKET_COLUMNS,
    { id: "testing", label: "Testing" },
    { id: "qaPassed", label: "QA Passed" },
  ];

/** Column for one task. `testing` and `qa passed` are matched by name. Every other status follows `ticketColumn`. */
export function clickupColumn(
  status: string,
  statusCategory: string,
): ClickupColumn {
  const name = status.trim().toLowerCase();
  if (name === "testing") return "testing";
  if (name === "qa passed") return "qaPassed";
  return ticketColumn(status, statusCategory);
}
