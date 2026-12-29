// Registers commands. Checks the sender, parses the input, and returns a Result.
import { dialog, ipcMain, type BrowserWindow } from "electron";
import { ZodError } from "zod";
import { isAgentChatId } from "../shared/custom-agents.js";
import { isBuilderId } from "../shared/instruction-draft.js";
import { COMMANDS, failure, isWorktreeId, type CommandChannel, type FlowEvent, type InputOf, type OutputOf, type Result } from "../shared/ipc.js";
import type { SessionManager } from "./chat/manager/types.js";
import type { SettingsPatch } from "./store/settings-store.js";
import { SessionError } from "./chat/session/session-error.js";
import { AgentStoreError, type CustomAgentStore } from "./store/agent-store.js";
import { implementState } from "./store/implement-state.js";
import { ImplementStoreError, type ImplementStore } from "./store/implement-store.js";
import { GithubError, type GithubService } from "./github/github-service.js";
import { reviewDir } from "./github/pr-review-file.js";
import { CursorOpenError, openCursor, openCursorFile } from "./cursor/cursor-open.js";
import { ClickupError, type ClickupService } from "./clickup/clickup-service.js";
import { JiraError, type JiraService } from "./jira/jira-service.js";
import { treesFor } from "./instructions/instruction-index.js";
import { instructionRoot, markWorkspaceDirty } from "./instructions/instruction-scope.js";
import type { RulesSkills } from "./instructions/rules-skills-service.js";
import { FilesError } from "./instructions/rules-skills-service.js";
import { locateWorkspaceMarkdown, MarkdownError, markdownSource, readRepoMarkdown } from "./markdown/read-repo-markdown.js";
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
  customAgents: CustomAgentStore,
  implement: ImplementStore,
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
        const value = await run(channel, parsed.data, host, manager, files, jira, clickup, github, customAgents, implement);
        const checked = COMMANDS[channel].output.safeParse(value);
        if (!checked.success) return failure("io_error", "The app sent a bad response", false);
        return { ok: true, value: checked.data };
      } catch (error) {
        if (error instanceof SessionError) return failure(error.code, error.message, error.retryable);
        if (error instanceof AgentStoreError) return failure(error.code, error.message, error.retryable);
        if (error instanceof FilesError) return failure(error.code, error.message, error.retryable);
        if (error instanceof JiraError) return failure(error.code, error.message, error.retryable);
        if (error instanceof ClickupError) return failure(error.code, error.message, error.retryable);
        if (error instanceof GithubError) return failure(error.code, error.message, error.retryable);
        if (error instanceof CursorOpenError) return failure(error.code, error.message, error.retryable);
        if (error instanceof MarkdownError) return failure(error.code, error.message, error.retryable);
        if (error instanceof ImplementStoreError) return failure(error.code, error.message, error.retryable);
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
  customAgents: CustomAgentStore,
  implement: ImplementStore,
): Promise<OutputOf<C>> {
  switch (channel) {
    case "flow:settings.get":
      return manager.view() as OutputOf<C>;
    case "flow:settings.save":
      return manager.save(saveInput(input as InputOf<"flow:settings.save">)) as Promise<OutputOf<C>>;
    case "flow:key.set":
      await manager.setKey((input as InputOf<"flow:key.set">).key, (input as InputOf<"flow:key.set">).provider);
      return {} as OutputOf<C>;
    case "flow:key.clear":
      await manager.clearKey((input as InputOf<"flow:key.clear">).provider);
      return {} as OutputOf<C>;
    case "flow:folder.pick":
      return pickFolder(host) as Promise<OutputOf<C>>;
    case "flow:models.list":
      return { models: await manager.listModels((input as InputOf<"flow:models.list">).provider) } as OutputOf<C>;
    case "flow:repos.list":
      return { repos: manager.repos() } as OutputOf<C>;
    case "flow:worktree.branches":
      return manager.branches((input as InputOf<"flow:worktree.branches">).repo) as Promise<OutputOf<C>>;
    case "flow:worktree.add": {
      const body = input as InputOf<"flow:worktree.add">;
      return manager.addWorktree(body.repo, body.branch, body.create, {
        ...(body.base === undefined ? {} : { base: body.base }),
        ...(body.reuse === undefined ? {} : { reuse: body.reuse }),
      }) as Promise<OutputOf<C>>;
    }
    case "flow:worktree.addGroup": {
      const body = input as InputOf<"flow:worktree.addGroup">;
      return manager.addWorktreeGroup(body.repos, body.branch) as Promise<OutputOf<C>>;
    }
    case "flow:worktree.addInPlace": {
      const body = input as InputOf<"flow:worktree.addInPlace">;
      return manager.addInPlaceGroup(body.repos) as Promise<OutputOf<C>>;
    }
    case "flow:worktree.remove":
      await manager.removeWorktree((input as InputOf<"flow:worktree.remove">).repo);
      return {} as OutputOf<C>;
    case "flow:worktree.cleanupScan":
      return manager.cleanupScan() as Promise<OutputOf<C>>;
    case "flow:worktree.cleanup": {
      const body = input as InputOf<"flow:worktree.cleanup">;
      return manager.cleanup(body.ids) as Promise<OutputOf<C>>;
    }
    case "flow:chat.send": {
      const body = input as InputOf<"flow:chat.send">;
      return manager.send(body.repo, body.text, body.provider, body.model) as Promise<OutputOf<C>>;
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
    case "flow:rules.list": {
      const body = input as InputOf<"flow:rules.list">;
      return files.listRules(instructionRoot(manager, body.repo, body.scope), body.tool) as OutputOf<C>;
    }
    case "flow:rules.read": {
      const body = input as InputOf<"flow:rules.read">;
      return files.readRule(instructionRoot(manager, body.repo, body.scope), body.name, body.tool) as OutputOf<C>;
    }
    case "flow:rules.write": {
      const body = input as InputOf<"flow:rules.write">;
      const saved = files.writeRule(
        instructionRoot(manager, body.repo, body.scope),
        {
          name: body.name,
          description: body.description,
          alwaysApply: body.alwaysApply,
          globs: body.globs,
          body: body.body,
        },
        body.preserveFrontMatter === true,
        body.tool,
        { opened: body.opened, copy: body.copy === true },
      );
      markWorkspaceDirty(manager, files, body.scope);
      return saved as OutputOf<C>;
    }
    case "flow:rules.copyCheck": {
      const body = input as InputOf<"flow:rules.copyCheck">;
      const root = instructionRoot(manager, body.repo, body.scope);
      return { replaces: files.ruleCopyReplaces(root, body, body.tool, body.was) } as OutputOf<C>;
    }
    case "flow:rules.delete": {
      const body = input as InputOf<"flow:rules.delete">;
      files.deleteRule(instructionRoot(manager, body.repo, body.scope), body.name, body.tool);
      markWorkspaceDirty(manager, files, body.scope);
      return {} as OutputOf<C>;
    }
    case "flow:skills.list": {
      const body = input as InputOf<"flow:skills.list">;
      return files.listSkills(instructionRoot(manager, body.repo, body.scope), body.tool) as OutputOf<C>;
    }
    case "flow:skills.read": {
      const body = input as InputOf<"flow:skills.read">;
      return files.readSkill(instructionRoot(manager, body.repo, body.scope), body.name, body.tool) as OutputOf<C>;
    }
    case "flow:skills.write": {
      const body = input as InputOf<"flow:skills.write">;
      const saved = files.writeSkill(
        instructionRoot(manager, body.repo, body.scope),
        {
          name: body.name,
          description: body.description,
          body: body.body,
        },
        body.preserveFrontMatter === true,
        body.tool,
      );
      markWorkspaceDirty(manager, files, body.scope);
      return saved as OutputOf<C>;
    }
    case "flow:skills.copyCheck": {
      const body = input as InputOf<"flow:skills.copyCheck">;
      const root = instructionRoot(manager, body.repo, body.scope);
      return { replaces: files.skillCopyReplaces(root, body, body.tool, body.was) } as OutputOf<C>;
    }
    case "flow:skills.delete": {
      const body = input as InputOf<"flow:skills.delete">;
      files.deleteSkill(instructionRoot(manager, body.repo, body.scope), body.name, body.tool);
      markWorkspaceDirty(manager, files, body.scope);
      return {} as OutputOf<C>;
    }
    case "flow:skills.menu": {
      const body = input as InputOf<"flow:skills.menu">;
      return { skills: manager.skillMenu(body.chats, body.provider) } as OutputOf<C>;
    }
    case "flow:builder.start": {
      const body = input as InputOf<"flow:builder.start">;
      return manager.startBuilder(body.repo, body.kind, body.edit, body.tool) as OutputOf<C>;
    }
    case "flow:builder.discard":
      await manager.discardBuilder((input as InputOf<"flow:builder.discard">).name);
      return {} as OutputOf<C>;
    case "flow:builder.model": {
      const body = input as InputOf<"flow:builder.model">;
      manager.setBuilderModel(body.name, body.model);
      return {} as OutputOf<C>;
    }
    case "flow:agentsmd.read": {
      const body = input as InputOf<"flow:agentsmd.read">;
      return files.readAgents(manager.repoPath(body.repo), body.tool) as OutputOf<C>;
    }
    case "flow:agentsmd.write": {
      const body = input as InputOf<"flow:agentsmd.write">;
      return files.writeAgents(manager.repoPath(body.repo), body.body, body.tool) as OutputOf<C>;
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
    case "flow:jira.ticket":
      return (await jira.ticket((input as InputOf<"flow:jira.ticket">).key)) as OutputOf<C>;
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
    case "flow:clickup.ticket":
      return (await clickup.ticket((input as InputOf<"flow:clickup.ticket">).id)) as OutputOf<C>;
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
    case "flow:github.ticket":
      return (await github.ticket(input as InputOf<"flow:github.ticket">)) as OutputOf<C>;
    case "flow:github.openReview":
      await github.openReview(input as InputOf<"flow:github.openReview">);
      return {} as OutputOf<C>;
    case "flow:github.reviewReady":
      return github.reviewReady(input as InputOf<"flow:github.reviewReady">) as OutputOf<C>;
    case "flow:github.openTokenPage":
      await github.openTokenPage(input as InputOf<"flow:github.openTokenPage">);
      return {} as OutputOf<C>;
    case "flow:github.pickReviewsDir": {
      const { folder } = await pickFolder(host, "Choose the reviews folder");
      return (folder === null ? github.status() : github.setReviewsDir({ dir: folder })) as OutputOf<C>;
    }
    case "flow:github.resetReviewsDir":
      return github.setReviewsDir({ dir: null }) as OutputOf<C>;
    case "flow:cursor.open": {
      const body = input as InputOf<"flow:cursor.open">;
      await openCursor(body.target, manager.repoPath(body.repo));
      return {} as OutputOf<C>;
    }
    case "flow:cursor.openFile": {
      const body = input as InputOf<"flow:cursor.openFile">;
      const workspace = manager.workspace();
      const root = chatRoot(manager, workspace, body.repo);
      const owners = { root: workspace.root, repos: chatOwners(manager, workspace, body.repo) };
      await openCursorFile(owners, root, {
        path: body.path,
        ...(body.line !== undefined ? { line: body.line } : {}),
        ...(body.col !== undefined ? { col: body.col } : {}),
      });
      return {} as OutputOf<C>;
    }
    case "flow:markdown.open": {
      const body = input as InputOf<"flow:markdown.open">;
      const workspace = manager.workspace();
      const root = chatRoot(manager, workspace, body.repo);
      const repos = withReviews(chatOwners(manager, workspace, body.repo), github.status().reviewsDir);
      const found = locateWorkspaceMarkdown({ root: workspace.root, repos }, root, { path: body.path });
      host.openPreview(found.repo, found.relativePath);
      return {} as OutputOf<C>;
    }
    case "flow:markdown.read": {
      const body = input as InputOf<"flow:markdown.read">;
      const source = markdownSource(body.repo, manager.workspace, manager.repoPath);
      return readRepoMarkdown(
        source.root,
        { path: body.path, ...(body.from !== undefined ? { from: body.from } : {}) },
        source.hasReviews ? reviewDir(source.root, github.status().reviewsDir) : undefined,
      ) as OutputOf<C>;
    }
    case "flow:customAgents.list":
      return {
        agents: customAgents.list().map((agent) => ({ id: agent.id, name: agent.name })),
      } as OutputOf<C>;
    case "flow:customAgents.read":
      return customAgents.read((input as InputOf<"flow:customAgents.read">).id) as OutputOf<C>;
    case "flow:customAgents.save": {
      const body = input as InputOf<"flow:customAgents.save">;
      return customAgents.save({
        ...(body.id === undefined ? {} : { id: body.id }),
        name: body.name,
        prompt: body.prompt,
        ...(body.model === undefined ? {} : { model: body.model }),
        ...(body.provider === undefined ? {} : { provider: body.provider }),
        picks: body.picks,
      }) as OutputOf<C>;
    }
    case "flow:customAgents.delete":
      // Through the manager: it also deletes the agent's closed chats and their files.
      manager.deleteAgent((input as InputOf<"flow:customAgents.delete">).id);
      return {} as OutputOf<C>;
    case "flow:customAgents.skillChoices": {
      const { provider } = input as InputOf<"flow:customAgents.skillChoices">;
      return {
        skills: customAgents.skillChoices(
          manager.workspace().root,
          provider === undefined ? undefined : treesFor(provider),
        ),
      } as OutputOf<C>;
    }
    case "flow:customAgents.skillList":
      return { skills: customAgents.listSkills((input as InputOf<"flow:customAgents.skillList">).id) } as OutputOf<C>;
    case "flow:customAgents.skillRead": {
      const body = input as InputOf<"flow:customAgents.skillRead">;
      return customAgents.readSkill(body.id, body.name) as OutputOf<C>;
    }
    case "flow:customAgents.skillWrite": {
      const body = input as InputOf<"flow:customAgents.skillWrite">;
      return customAgents.writeSkill(body.id, {
        name: body.name,
        description: body.description,
        body: body.body,
      }) as OutputOf<C>;
    }
    case "flow:customAgents.skillDelete": {
      const body = input as InputOf<"flow:customAgents.skillDelete">;
      customAgents.deleteSkill(body.id, body.name);
      return {} as OutputOf<C>;
    }
    case "flow:customAgents.start":
      return manager.startAgent((input as InputOf<"flow:customAgents.start">).id) as OutputOf<C>;
    case "flow:customAgents.closeChat":
      await manager.closeAgentChat((input as InputOf<"flow:customAgents.closeChat">).repo);
      return {} as OutputOf<C>;
    case "flow:customAgents.reopenChat":
      return manager.reopenAgentChat((input as InputOf<"flow:customAgents.reopenChat">).repo) as OutputOf<C>;
    case "flow:customAgents.deleteChat":
      await manager.deleteAgentChat((input as InputOf<"flow:customAgents.deleteChat">).repo);
      return {} as OutputOf<C>;
    case "flow:customAgents.chats":
      return { chats: manager.agentChats((input as InputOf<"flow:customAgents.chats">).id) } as OutputOf<C>;
    case "flow:customAgents.memoryRead":
      return { text: customAgents.readMemory((input as InputOf<"flow:customAgents.memoryRead">).id) } as OutputOf<C>;
    case "flow:customAgents.memoryWrite": {
      const body = input as InputOf<"flow:customAgents.memoryWrite">;
      return { text: customAgents.writeMemory(body.id, body.text) } as OutputOf<C>;
    }
    case "flow:implement.get":
      return implementState(manager, customAgents, implement.get()) as OutputOf<C>;
    case "flow:implement.save": {
      const next = input as InputOf<"flow:implement.save">;
      const checked = implementState(manager, customAgents, next);
      if (checked.notices.length > 0) {
        throw new ImplementStoreError("invalid_input", checked.notices[0] ?? "That agent or skill is gone.");
      }
      return { config: implement.save(next), notices: [] } as OutputOf<C>;
    }
    default:
      return assertNever(channel);
  }
}

/** Agent chat, builder chat, or worktree id → the folder it works in. Any other name → that repo's folder. */
function chatRoot(manager: SessionManager, workspace: ReturnType<SessionManager["workspace"]>, repo: string): string {
  const root =
    isAgentChatId(repo) || isBuilderId(repo) || isWorktreeId(repo)
      ? manager.repoPath(repo)
      : workspace.repos.find((entry) => entry.name === repo)?.path;
  if (root === undefined) throw new SessionError("not_found", "Unknown repo", false);
  return root;
}

function chatOwners(
  manager: SessionManager,
  workspace: ReturnType<SessionManager["workspace"]>,
  repo: string,
): { name: string; path: string }[] {
  const extra = manager.chatCheckouts(repo);
  return extra.length === 0 ? [...workspace.repos] : [...workspace.repos, ...extra];
}

/** Each owner with the folder its saved PR reviews are in, so a review path in a chat can open. */
function withReviews(
  owners: readonly { name: string; path: string }[],
  selected: string | null,
): { name: string; path: string; reviews: string }[] {
  return owners.map((owner) => ({
    ...owner,
    reviews: reviewDir(owner.path, selected),
  }));
}

async function pickFolder(
  host: IpcHost,
  title = "Choose a folder",
): Promise<{ folder: string | null }> {
  const window = host.window;
  if (window === null) return { folder: null };
  const result = await dialog.showOpenDialog(window, {
    title,
    properties: ["openDirectory", "createDirectory"],
  });
  const folder = result.filePaths[0];
  if (result.canceled || folder === undefined) return { folder: null };
  return { folder };
}

function issueMessage(error: ZodError): string {
  return error.issues[0]?.message ?? "Invalid input";
}

function saveInput(input: InputOf<"flow:settings.save">): SettingsPatch {
  const partial: SettingsPatch = {};
  if (input.folder !== undefined) partial.folder = input.folder;
  if (input.model !== undefined) partial.model = input.model;
  if (input.mode !== undefined) partial.mode = input.mode;
  if (input.theme !== undefined) partial.theme = input.theme;
  if (input.provider !== undefined) partial.provider = input.provider;
  if (input.modelProvider !== undefined) partial.modelProvider = input.modelProvider;
  return partial;
}

function assertNever(value: never): never {
  throw new Error(`Unknown command ${String(value)}`);
}
