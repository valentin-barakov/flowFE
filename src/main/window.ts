// The main-process file that builds windows: the app window and the markdown preview window.
// Both: context isolation on, Node integration off, sandbox on, no remote URL.
// Navigation and window.open are refused. Every permission request is denied.
import { BrowserWindow, session, type WebPreferences } from "electron";
import path from "node:path";

function webPreferences(distDir: string): WebPreferences {
  return {
    preload: path.join(distDir, "preload", "index.cjs"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
  };
}

function lockDown(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
}

export function createMainWindow(distDir: string): BrowserWindow {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    title: "Mango",
    backgroundColor: "#f6efe4",
    minWidth: 720,
    minHeight: 560,
    webPreferences: webPreferences(distDir),
  });

  lockDown(window);
  window.once("ready-to-show", () => window.show());

  void window.loadFile(path.join(distDir, "renderer", "index.html"));
  return window;
}

/** The query the preview page reads. `path` is repo-relative. */
export function previewQuery(repo: string, relativePath: string): Record<string, string> {
  return { view: "markdown", repo, path: relativePath };
}

function isAbortedNavigation(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ERR_ABORTED";
}

/** Loads the app page with a query. Main calls this, so `will-navigate` is not involved. */
export function loadPreview(window: BrowserWindow, distDir: string, query: Record<string, string>): Promise<void> {
  return window.loadFile(path.join(distDir, "renderer", "index.html"), { query }).catch((error: unknown) => {
    if (isAbortedNavigation(error)) return;
    if (!window.isDestroyed()) window.close();
  });
}

export function createPreviewWindow(distDir: string, query: Record<string, string>): BrowserWindow {
  const window = new BrowserWindow({
    width: 880,
    height: 720,
    show: false,
    title: "Mango preview",
    backgroundColor: "#f6efe4",
    minWidth: 480,
    minHeight: 360,
    webPreferences: webPreferences(distDir),
  });

  lockDown(window);
  window.once("ready-to-show", () => window.show());

  void loadPreview(window, distDir, query);
  return window;
}
