// Registers commands. Checks the sender, parses the input, and returns a Result.
import { dialog, ipcMain, type BrowserWindow } from "electron";
import { ZodError } from "zod";
import { COMMANDS, failure, type CommandChannel, type FlowEvent, type InputOf, type OutputOf, type Result } from "../shared/ipc.js";
import type { SessionManager } from "./chat/session-manager.js";
import { SessionError } from "./chat/chat-session.js";
import { GithubError, type GithubService } from "./github/github-service.js";
import { CursorOpenError, openCursor, openCursorFile } from "./cursor/cursor-open.js";
import { ClickupError, type ClickupService } from "./clickup/clickup-service.js";
import { JiraError, type JiraService } from "./jira/jira-service.js";
import type { RulesSkills } from "./instructions/rules-skills-service.js";
import { FilesError } from "./instructions/rules-skills-service.js";
import { locateWorkspaceMarkdown, MarkdownError, readRepoMarkdown } from "./markdown/read-repo-markdown.js";
import { senderAllowed } from "./sender-policy.js";

export type IpcHost = {
  window: BrowserWindow | null;
  senderId: number;
  /** webContents id of the markdown preview window, or -1 when none is open. */
  previewSenderId: number;
  /** Opens the preview window (or focuses it) on a repo-relative markdown path main already checked. */
  openPreview(repo: string, relativePath: string): void;
};

export function registerIpc(
  host: IpcHost,
  manager: SessionManager,
  files: RulesSkills,
  jira: JiraService,
  clickup: ClickupService,
  github: GithubService,
): void {
  const channels = Object.keys(COMMANDS) as CommandChannel[];
  for (const channel of channels) {
    ipcMain.handle(channel, async (event, input: unknown): Promise<Result<OutputOf<typeof channel>>> => {
      const ids = { window: host.window !== null, mainId: host.senderId, previewId: host.previewSenderId };
      if (!senderAllowed(channel, event.sender.id, ids)) {
        return failure("not_allowed", "Wrong sender", false);
      }
      const parsed = COMMANDS[channel].input.safeParse(input);
      if (!parsed.success) return failure("invalid_input", issueMessage(parsed.error), false);
      try {
        const value = await run(channel, parsed.data, host, manager, files, jira, clickup, github);
        const checked = COMMANDS[channel].output.safeParse(value);
        if (!checked.success) return failure("io_error", "The app sent a bad response", false);
        return { ok: true, value: checked.data };
      } catch (error) {
        if (error instanceof SessionError) return failure(error.code, error.message, error.retryable);
        if (error instanceof FilesError) return failure(error.code, error.message, error.retryable);
        if (error instanceof JiraError) return failure(error.code, error.message, error.retryable);
        if (error instanceof ClickupError) return failure(error.code, error.message, error.retryable);
        if (error instanceof GithubError) return failure(error.code, error.message, error.retryable);
        if (error instanceof CursorOpenError) return failure(error.code, error.message, error.retryable);
        if (error instanceof MarkdownError) return failure(error.code, error.message, error.retryable);
        return failure("io_error", "Something went wrong", false);
      }
    });
  }
}

export function publish(host: IpcHost, event: FlowEvent): void {
  const window = host.window;
  if (window === null || window.isDestroyed()) return;
  window.webContents.send("flow:event", event);
}

async function run<C extends CommandChannel>(
  channel: C,
  input: InputOf<C>,
  host: IpcHost,
  manager: SessionManager,
  files: RulesSkills,
  jira: JiraService,
  clickup: ClickupService,
  github: GithubService,
): Promise<OutputOf<C>> {
  switch (channel) {
    case "flow:settings.get":
      return manager.view() as OutputOf<C>;
    case "flow:settings.save":
      return manager.save(saveInput(input as InputOf<"flow:settings.save">)) as Promise<OutputOf<C>>;
    case "flow:key.set":
      await manager.setKey((input as InputOf<"flow:key.set">).key);
      return {} as OutputOf<C>;
    case "flow:key.clear":
      await manager.clearKey();
      return {} as OutputOf<C>;
    case "flow:folder.pick":
      return pickFolder(host) as Promise<OutputOf<C>>;
    case "flow:models.list":
      return { models: await manager.listModels() } as OutputOf<C>;
    case "flow:repos.list":
      return { repos: manager.repos() } as OutputOf<C>;
    case "flow:worktree.branches":
      return manager.branches((input as InputOf<"flow:worktree.branches">).repo) as Promise<OutputOf<C>>;
    case "flow:worktree.add": {
      const body = input as InputOf<"flow:worktree.add">;
      return manager.addWorktree(body.repo, body.branch, body.create) as Promise<OutputOf<C>>;
    }
    case "flow:worktree.remove":
      await manager.removeWorktree((input as InputOf<"flow:worktree.remove">).repo);
      return {} as OutputOf<C>;
    case "flow:chat.send": {
      const body = input as InputOf<"flow:chat.send">;
      return manager.send(body.repo, body.text) as Promise<OutputOf<C>>;
    }
    case "flow:chat.stop":
      await manager.stop((input as InputOf<"flow:chat.stop">).repo);
      return {} as OutputOf<C>;
    case "flow:chat.history":
      return manager.history((input as InputOf<"flow:chat.history">).repo) as OutputOf<C>;
    case "flow:chat.reset":
      await manager.reset((input as InputOf<"flow:chat.reset">).repo);
      return {} as OutputOf<C>;
    case "flow:chat.state":
      return manager.state((input as InputOf<"flow:chat.state">).repo) as OutputOf<C>;
    case "flow:question.answer": {
      const body = input as InputOf<"flow:question.answer">;
      manager.answer(body.repo, body.questionId, body.answers);
      return {} as OutputOf<C>;
    }
    case "flow:question.skip": {
      const body = input as InputOf<"flow:question.skip">;
      manager.skip(body.repo, body.questionId);
      return {} as OutputOf<C>;
    }
    case "flow:rules.list":
      return files.listRules(manager.repoPath((input as InputOf<"flow:rules.list">).repo)) as OutputOf<C>;
    case "flow:rules.read": {
      const body = input as InputOf<"flow:rules.read">;
      return files.readRule(manager.repoPath(body.repo), body.name) as OutputOf<C>;
    }
    case "flow:rules.write": {
      const body = input as InputOf<"flow:rules.write">;
      return files.writeRule(manager.repoPath(body.repo), {
        name: body.name,
        description: body.description,
        alwaysApply: body.alwaysApply,
        globs: body.globs,
        body: body.body,
      }) as OutputOf<C>;
    }
    case "flow:rules.delete": {
      const body = input as InputOf<"flow:rules.delete">;
      files.deleteRule(manager.repoPath(body.repo), body.name);
      return {} as OutputOf<C>;
    }
    case "flow:skills.list":
      return files.listSkills(manager.repoPath((input as InputOf<"flow:skills.list">).repo)) as OutputOf<C>;
    case "flow:skills.read": {
      const body = input as InputOf<"flow:skills.read">;
      return files.readSkill(manager.repoPath(body.repo), body.name) as OutputOf<C>;
    }
    case "flow:skills.write": {
      const body = input as InputOf<"flow:skills.write">;
      return files.writeSkill(manager.repoPath(body.repo), {
        name: body.name,
        description: body.description,
        body: body.body,
      }) as OutputOf<C>;
    }
    case "flow:skills.delete": {
      const body = input as InputOf<"flow:skills.delete">;
      files.deleteSkill(manager.repoPath(body.repo), body.name);
      return {} as OutputOf<C>;
    }
    case "flow:agentsmd.read":
      return files.readAgents(manager.repoPath((input as InputOf<"flow:agentsmd.read">).repo)) as OutputOf<C>;
    case "flow:agentsmd.write": {
      const body = input as InputOf<"flow:agentsmd.write">;
      return files.writeAgents(manager.repoPath(body.repo), body.body) as OutputOf<C>;
    }
    case "flow:jira.status":
      return jira.status() as OutputOf<C>;
    case "flow:jira.save": {
      const body = input as InputOf<"flow:jira.save">;
      return jira.saveAccount({
        email: body.email,
        site: body.site,
        ...(body.token !== undefined ? { token: body.token } : {}),
      }) as OutputOf<C>;
    }
    case "flow:jira.clear":
      return jira.clear() as OutputOf<C>;
    case "flow:jira.issues":
      return (await jira.issues(input as InputOf<"flow:jira.issues">)) as OutputOf<C>;
    case "flow:jira.open":
      await jira.open((input as InputOf<"flow:jira.open">).key);
      return {} as OutputOf<C>;
    case "flow:clickup.status":
      return clickup.status() as OutputOf<C>;
    case "flow:clickup.saveToken":
      return (await clickup.saveToken((input as InputOf<"flow:clickup.saveToken">).token)) as OutputOf<C>;
    case "flow:clickup.clear":
      return clickup.clear() as OutputOf<C>;
    case "flow:clickup.selectWorkspace":
      return clickup.selectWorkspace((input as InputOf<"flow:clickup.selectWorkspace">).id) as OutputOf<C>;
    case "flow:clickup.tasks":
      return (await clickup.tasks(input as InputOf<"flow:clickup.tasks">)) as OutputOf<C>;
    case "flow:clickup.open":
      await clickup.open((input as InputOf<"flow:clickup.open">).id);
      return {} as OutputOf<C>;
    case "flow:github.status":
      return github.status() as OutputOf<C>;
    case "flow:github.saveRepoToken":
      return (await github.saveRepoToken(input as InputOf<"flow:github.saveRepoToken">)) as OutputOf<C>;
    case "flow:github.clearRepoToken":
      return github.clearRepoToken() as OutputOf<C>;
    case "flow:github.saveProjectToken":
      return (await github.saveProjectToken(input as InputOf<"flow:github.saveProjectToken">)) as OutputOf<C>;
    case "flow:github.clearProjectToken":
      return github.clearProjectToken() as OutputOf<C>;
    case "flow:github.repos":
      return (await github.repos()) as OutputOf<C>;
    case "flow:github.selectRepos":
      return github.selectRepos(input as InputOf<"flow:github.selectRepos">) as OutputOf<C>;
    case "flow:github.prs":
      return (await github.prs(input as InputOf<"flow:github.prs">)) as OutputOf<C>;
    case "flow:github.projects":
      return (await github.projects()) as OutputOf<C>;
    case "flow:github.selectProjects":
      return github.selectProjects(input as InputOf<"flow:github.selectProjects">) as OutputOf<C>;
    case "flow:github.projectItems": {
      const body = input as InputOf<"flow:github.projectItems">;
      return (await github.projectItems({
        projectId: body.projectId,
        ...(body.cursor !== undefined ? { cursor: body.cursor } : {}),
      })) as OutputOf<C>;
    }
    case "flow:github.open":
      await github.open(input as InputOf<"flow:github.open">);
      return {} as OutputOf<C>;
    case "flow:github.openReview":
      await github.openReview(input as InputOf<"flow:github.openReview">);
      return {} as OutputOf<C>;
    case "flow:github.reviewReady":
      return github.reviewReady(input as InputOf<"flow:github.reviewReady">) as OutputOf<C>;
    case "flow:github.openTokenPage":
      await github.openTokenPage(input as InputOf<"flow:github.openTokenPage">);
      return {} as OutputOf<C>;
    case "flow:cursor.open": {
      const body = input as InputOf<"flow:cursor.open">;
      await openCursor(body.target, manager.repoPath(body.repo));
      return {} as OutputOf<C>;
    }
    case "flow:cursor.openFile": {
      const body = input as InputOf<"flow:cursor.openFile">;
      const workspace = manager.workspace();
      const chatRepo = workspace.repos.find((repo) => repo.name === body.repo);
      if (chatRepo === undefined) throw new SessionError("not_found", "Unknown repo", false);
      await openCursorFile(workspace, chatRepo.path, {
        path: body.path,
        ...(body.line !== undefined ? { line: body.line } : {}),
        ...(body.col !== undefined ? { col: body.col } : {}),
      });
      return {} as OutputOf<C>;
    }
    case "flow:markdown.open": {
      const body = input as InputOf<"flow:markdown.open">;
      const workspace = manager.workspace();
      const chatRepo = workspace.repos.find((repo) => repo.name === body.repo);
      if (chatRepo === undefined) throw new SessionError("not_found", "Unknown repo", false);
      const found = locateWorkspaceMarkdown(workspace, chatRepo.path, { path: body.path });
      host.openPreview(found.repo, found.relativePath);
      return {} as OutputOf<C>;
    }
    case "flow:markdown.read": {
      const body = input as InputOf<"flow:markdown.read">;
      return readRepoMarkdown(manager.repoPath(body.repo), {
        path: body.path,
        ...(body.from !== undefined ? { from: body.from } : {}),
      }) as OutputOf<C>;
    }
    default:
      return assertNever(channel);
  }
}

async function pickFolder(host: IpcHost): Promise<{ folder: string | null }> {
  const window = host.window;
  if (window === null) return { folder: null };
  const result = await dialog.showOpenDialog(window, {
    title: "Choose a folder",
    properties: ["openDirectory", "createDirectory"],
  });
  const folder = result.filePaths[0];
  if (result.canceled || folder === undefined) return { folder: null };
  return { folder };
}

function issueMessage(error: ZodError): string {
  return error.issues[0]?.message ?? "Invalid input";
}

function saveInput(input: InputOf<"flow:settings.save">): { folder?: string; model?: string; mode?: "agent" | "plan"; theme?: "system" | "light" | "dark" } {
  const partial: { folder?: string; model?: string; mode?: "agent" | "plan"; theme?: "system" | "light" | "dark" } = {};
  if (input.folder !== undefined) partial.folder = input.folder;
  if (input.model !== undefined) partial.model = input.model;
  if (input.mode !== undefined) partial.mode = input.mode;
  if (input.theme !== undefined) partial.theme = input.theme;
  return partial;
}

function assertNever(value: never): never {
  throw new Error(`Unknown command ${String(value)}`);
}
