// Spike: read your ClickUp data with a personal API token. Read-only. No Electron, no dependency.
//   npm run spike:clickup
//   npm run spike:clickup -- --team <workspaceId> --raw
//
// Needs CLICKUP_API_TOKEN (a personal token, starts with pk_). Put it in .env (gitignored) or export it.
// Get one in ClickUp: avatar > Settings > Apps > API Token.
// The token is sent only to https://api.clickup.com and is never printed.
//
// What it answers for the ClickUp pane plan:
//   1. Does GET /user and GET /team work with the token (auth header, no "Bearer")?
//   2. How many workspaces does the token see, and what are their ids?
//   3. Does GET /team/{id}/task?assignees[]=me return my open tasks, and how does paging behave?
//   4. Which status.type values appear (open, custom, done, closed), so the board columns can be mapped?
//   5. What does a task look like (id, custom_id, url, list, space, date_updated)?
//
// Flags:
//   --team <id>   use this workspace instead of the first one
//   --pages <n>   fetch at most n pages of tasks (default 2)
//   --raw         also print the first task as full JSON (task content, never the token)
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

const API = "https://api.clickup.com/api/v2";
const TIMEOUT_MS = 20_000;

const UserSchema = z.object({
  user: z.object({ id: z.number(), username: z.string().nullish(), email: z.string().nullish() }),
});
const TeamsSchema = z.object({
  teams: z.array(z.object({ id: z.string(), name: z.string() })),
});
const TaskSchema = z
  .object({
    id: z.string(),
    custom_id: z.string().nullish(),
    name: z.string().nullish(),
    url: z.string().nullish(),
    date_updated: z.string().nullish(),
    status: z.object({ status: z.string(), type: z.string().nullish() }).nullish(),
    list: z.object({ name: z.string().nullish() }).nullish(),
    space: z.object({ id: z.string().nullish() }).nullish(),
  })
  .passthrough();
const TasksSchema = z.object({
  tasks: z.array(z.unknown()),
  last_page: z.boolean().nullish(),
});

type Task = z.infer<typeof TaskSchema>;

function loadDotEnv(): void {
  const file = path.resolve(".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[name] === undefined) process.env[name] = value;
  }
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function get(token: string, pathAndQuery: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API}${pathAndQuery}`, {
      headers: { Authorization: token, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    fail(`Could not reach ClickUp: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 401) fail("HTTP 401: ClickUp rejected the token. Use a personal token (pk_...), sent without 'Bearer'.");
  if (response.status === 429) fail("HTTP 429: ClickUp rate limit. Wait a minute and run again.");
  if (!response.ok) fail(`HTTP ${response.status} for GET ${pathAndQuery.split("?")[0]}`);
  try {
    return (await response.json()) as unknown;
  } catch {
    fail(`GET ${pathAndQuery.split("?")[0]} did not return JSON.`);
  }
}

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) fail(`${what} had an unexpected shape: ${parsed.error.issues.map((issue) => issue.path.join(".") + " " + issue.message).join("; ")}`);
  return parsed.data;
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function date(ms: string | null | undefined): string {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString().slice(0, 16).replace("T", " ") : "";
}

async function main(): Promise<void> {
  loadDotEnv();
  const token = process.env.CLICKUP_API_TOKEN?.trim();
  if (!token) fail("Set CLICKUP_API_TOKEN in .env, or export it. It is a personal token that starts with pk_.");
  if (!token.startsWith("pk_")) console.warn("Note: a personal token normally starts with pk_. Trying anyway.");

  console.log("1. GET /user");
  const me = parse(UserSchema, await get(token, "/user"), "/user").user;
  console.log(`   id ${me.id}, ${me.username ?? "(no username)"}, ${me.email ?? "(no email)"}`);

  console.log("2. GET /team (workspaces)");
  const teams = parse(TeamsSchema, await get(token, "/team"), "/team").teams;
  if (teams.length === 0) fail("   The token sees no workspaces.");
  for (const team of teams) console.log(`   ${team.id}  ${team.name}`);
  const wanted = arg("--team");
  const team = wanted === undefined ? teams[0] : teams.find((item) => item.id === wanted);
  if (team === undefined) fail(`   --team ${wanted} is not one of the workspaces above.`);
  console.log(`   using ${team.id} (${team.name})${teams.length > 1 && wanted === undefined ? ", the first of several. Pass --team to pick another." : ""}`);

  const maxPages = Math.max(1, Number(arg("--pages") ?? "2") || 2);
  console.log(`3. GET /team/${team.id}/task assigned to you, open only, newest update first (up to ${maxPages} pages)`);
  const tasks: Task[] = [];
  let skipped = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const query = new URLSearchParams({
      include_closed: "false",
      subtasks: "true",
      order_by: "updated",
      reverse: "true",
      page: String(page),
    });
    query.append("assignees[]", String(me.id));
    const body = parse(TasksSchema, await get(token, `/team/${team.id}/task?${query.toString()}`), "task list");
    for (const raw of body.tasks) {
      const row = TaskSchema.safeParse(raw);
      if (row.success) tasks.push(row.data);
      else skipped += 1;
    }
    console.log(`   page ${page}: ${body.tasks.length} tasks, last_page=${String(body.last_page ?? "(missing)")}`);
    if (body.last_page === true || body.tasks.length === 0) break;
  }
  if (skipped > 0) console.log(`   ${skipped} rows did not parse and were skipped`);

  console.log(`\n${tasks.length} tasks`);
  for (const task of tasks) {
    const status = task.status?.status ?? "";
    const type = task.status?.type ?? "";
    console.log(
      `   ${task.id.padEnd(10)} ${clip(status, 18).padEnd(18)} ${type.padEnd(7)} ${date(task.date_updated).padEnd(16)} ${clip(task.name ?? "", 60)}`,
    );
  }

  console.log("\n4. status.type values seen (name -> type)");
  const seen = new Map<string, Set<string>>();
  for (const task of tasks) {
    const type = task.status?.type ?? "(none)";
    const names = seen.get(type) ?? new Set<string>();
    names.add(task.status?.status ?? "(none)");
    seen.set(type, names);
  }
  for (const [type, names] of seen) console.log(`   ${type}: ${[...names].join(", ")}`);

  const first = tasks[0];
  if (first !== undefined) {
    console.log("\n5. First task");
    console.log(`   url: ${first.url ?? "(none)"}`);
    console.log(`   custom_id: ${first.custom_id ?? "(none)"}`);
    console.log(`   list: ${first.list?.name ?? "(none)"}, space: ${first.space?.id ?? "(none)"}`);
    console.log(`   top-level keys: ${Object.keys(first).join(", ")}`);
    if (process.argv.includes("--raw")) console.log(JSON.stringify(first, null, 2));
  }
}

await main();
