// Electron main process entry. Do not await app.whenReady() at the top level: Electron loads this
// module before it emits ready, so that await never finishes and the app hangs with no window.
import { app, BrowserWindow, nativeImage, safeStorage, shell } from "electron";
import { existsSync, renameSync } from "node:fs";
import path from "node:path";
import { createProviderRegistry } from "./chat/agent/registry.js";
import { createGithubService } from "./github/github-service.js";
import {
  existingReviewFile,
  localRepoName,
  localRepoPath,
} from "./github/pr-review-file.js";
import { publish, registerIpc, type IpcHost } from "./ipc.js";
import { createClickupService } from "./clickup/clickup-service.js";
import { createJiraService } from "./jira/jira-service.js";
import { buildInstructionIndex } from "./instructions/instruction-index.js";
import { createRulesSkills } from "./instructions/rules-skills-service.js";
import { createSessionManager } from "./chat/manager/session-manager.js";
import { createCustomAgentStore } from "./store/agent-store.js";
import { createImplementStore } from "./store/implement-store.js";
import { createSettingsStore } from "./store/settings-store.js";
import { createAgentRepoStore } from "./store/agent-repo-store.js";
import { createWorktreeStore } from "./store/worktree-store.js";
import { createMainWindow, createPreviewWindow, loadPreview, previewQuery } from "./window.js";

const distDir = path.resolve(import.meta.dirname, "..");
// The one markdown preview window, or null. Reused by every click.
let preview: BrowserWindow | null = null;
const host: IpcHost = { window: null, senderId: -1, previewSenderId: -1, openPreview };

function attach(window: BrowserWindow): void {
  host.window = window;
  host.senderId = window.webContents.id;
  window.on("closed", () => {
    if (host.window === window) {
      host.window = null;
      host.senderId = -1;
      if (preview !== null && !preview.isDestroyed()) preview.close();
    }
  });
}

function clearPreview(): void {
  preview = null;
  host.previewSenderId = -1;
}

// Only a repo name and a repo-relative path main already checked reach this function.
function openPreview(repo: string, relativePath: string): void {
  const query = previewQuery(repo, relativePath);
  if (preview !== null && !preview.isDestroyed()) {
    void loadPreview(preview, distDir, query);
    if (preview.isMinimized()) preview.restore();
    preview.focus();
    return;
  }
  const created = createPreviewWindow(distDir, query);
  const senderId = created.webContents.id;
  preview = created;
  host.previewSenderId = senderId;
  created.on("closed", () => {
    if (preview !== created) return;
    clearPreview();
  });
}

function applyDockIcon(): void {
  if (process.platform !== "darwin" || app.isPackaged || app.dock === undefined) return;
  const iconPath = path.join(app.getAppPath(), "build", "icon.png");
  if (!existsSync(iconPath)) return;
  const image = nativeImage.createFromPath(iconPath);
  if (!image.isEmpty()) app.dock.setIcon(image);
}

function adoptLegacyData(): void {
  // productName is Mango, so this launch stores data in Application Support/Mango.
  // Builds before the rename used Application Support/flowfe.
  const next = path.join(app.getPath("appData"), "Mango");
  const previous = path.join(app.getPath("appData"), "flowfe");
  if (existsSync(next) || !existsSync(previous)) return;
  try {
    renameSync(previous, next);
  } catch {
    // The older app may still have that folder open. This launch starts empty.
  }
}

function start(): void {
  applyDockIcon();
  const store = createSettingsStore({ userDataDir: app.getPath("userData"), secrets: safeStorage });
  const files = createRulesSkills();
  const workspaceRepos = () => {
    const current = store.view();
    if (current.folder === null || current.folderMissing) return [];
    return store.listRepos(current.folder);
  };
  const jira = createJiraService({
    userDataDir: app.getPath("userData"),
    secrets: safeStorage,
    // Only https://<site>.atlassian.net/browse/<KEY>, built in jira-service, reaches this function.
    openExternal: (url) => shell.openExternal(url),
  });
  const clickup = createClickupService({
    userDataDir: app.getPath("userData"),
    secrets: safeStorage,
    // Only https://app.clickup.com/t/<id>, built in clickup-service from an id that matches a strict pattern, reaches this function.
    openExternal: (url) => shell.openExternal(url),
  });
  const github = createGithubService({
    userDataDir: app.getPath("userData"),
    secrets: safeStorage,
    // Only https://github.com/settings/tokens/new?... (a fixed table) and
    // https://github.com/<owner>/<repo>/(pull|issues)/<n>, both built in github-service, reach this function.
    openExternal: (url) => shell.openExternal(url),
    // reviewFile only returns <reviews folder>/<repo>/gh/<number>.md for a workspace checkout.
    reviewFile: (repo, number, reviewsDir) => {
      const checkout = localRepoPath(repo, workspaceRepos());
      if (checkout === null) return null;
      return existingReviewFile(checkout, number, reviewsDir);
    },
    // Only the repo name (`.` or a child folder) reaches the main window. It never gets a path.
    localRepoName: (repo) => localRepoName(repo, workspaceRepos()),
    openMarkdown: (repo, file) => {
      const root = workspaceRepos().find((entry) => entry.name === repo)?.path;
      if (root === undefined) throw new Error("Unknown repo");
      // The preview gets a path relative to the checkout, never an absolute one (D-21).
      host.openPreview(repo, path.relative(root, file));
    },
  });
  const providers = createProviderRegistry();
  const worktrees = createWorktreeStore({ userDataDir: app.getPath("userData") });
  const agentRepos = createAgentRepoStore({
    userDataDir: app.getPath("userData"),
  });
  const customAgents = createCustomAgentStore({
    userDataDir: app.getPath("userData"),
  });
  const implement = createImplementStore({ userDataDir: app.getPath("userData") });
  const manager = createSessionManager({
    store,
    worktrees,
    agentRepos,
    files,
    emit: (event) => publish(host, event),
    listModels: (provider, key) => providers.listModels(provider, key),
    createAgents: (ask, delegates, provider) => providers.create(provider, { ask, ...delegates }),
    customAgents,
    index: (root, tools) => buildInstructionIndex(files, root, tools),
    reviewsDir: () => github.status().reviewsDir,
  });
  registerIpc(host, manager, files, jira, clickup, github, customAgents, implement);
  attach(createMainWindow(distDir));
  app.on("activate", () => {
    if (host.window === null) attach(createMainWindow(distDir));
  });
  app.on("before-quit", (event) => {
    if (manager.isShuttingDown()) return;
    event.preventDefault();
    void manager.shutdown().finally(() => app.quit());
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

adoptLegacyData();
void app.whenReady().then(start);
