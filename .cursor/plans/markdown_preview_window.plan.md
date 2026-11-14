# Clickable markdown files in a preview window

## Overview

A path written in a chat, such as `.cursor/plans/jira_github_button_icons.plan.md`, becomes a button. Clicking it opens one extra Mango window that renders that file with the same markdown view the chat already uses (tables, lists, mermaid). Main reads only a `.md` file whose real path stays inside that chat's repo, and sends the window the text and the repo-relative path, never an absolute path. The chat words, the panes, the tokens, and the existing IPC commands do not change.

**Out of scope:** opening `http(s)` links (still [D-14](../../docs/decisions.md): they stay styled text), non-markdown files, paths inside fenced code, paths in tool-strip rows, paths with spaces, the GitHub **See review** action (it still opens the system app), and editing the file from the preview. The preview is read-only.

**Implements / relates to:** a new decision D-21 in `docs/decisions.md`. Narrows the "Still open" line of D-14 so it applies to `http(s)` links only. Builds on D-1 (renderer holds no authority), D-9 (commands return a `Result`), and the security bullets in `docs/architecture.md`.

**Deviation from the draft in `~/.cursor/plans/markdown_preview_window_45fa70ed.plan.md`:** the draft passed `onOpenFile` down through `BlockView` and `PlanCard`. This plan uses a React context (`OpenFileProvider`) instead, so `BlockView.tsx` and `PlanCard.tsx` stay unchanged. Chat and the side thread each provide it once around their thread.

## Amendment: workspace-first lookup (answer to the open question, Valentin, 2026-11-07)

Answer: a path clicked in a chat is tried **first relative to the workspace folder, then relative to the chat's repo**. A hit must stay inside **one repo of the workspace** (a repo from `store.listRepos(folder)`); the preview opens with **that file's own repo name** and repo-relative path. This overrides the parts of Steps 2, 3, and 7 below that say "the chat's repo is the only root". Everything not named here is unchanged.

Scope of the rule: only `flow:markdown.open` (a click in a chat or side thread). `flow:markdown.read` is unchanged: a link inside the preview is tried from the open file's folder, then from the repo root, inside the repo the preview was opened on. A link in a preview that points into another repo shows "No file at that path." (accepted).

Facts the code relies on: `listRepos` returns either one repo named `.` (the workspace folder itself is a git repo) or sibling child repos, with real paths. Repos never nest, so a real path belongs to at most one repo. When the workspace folder is the repo, workspace-first and repo-first are the same lookup.

**A. `src/main/markdown/read-repo-markdown.ts` (Step 2): add after `resolveRepoMarkdown`**
```ts
export type WorkspaceRepo = { name: string; path: string };

export type LocatedMarkdown = {
  /** The repo that owns the file. May differ from the chat's repo. */
  repo: string;
  /** Path from that repo's root, with `/` separators. */
  relativePath: string;
};

function owner(repos: readonly WorkspaceRepo[], real: string): WorkspaceRepo | null {
  for (const repo of repos) {
    let root: string;
    try {
      root = realpathSync(repo.path);
    } catch {
      continue;
    }
    const relative = path.relative(root, real);
    if (relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) return repo;
  }
  return null;
}

/**
 * Finds the file for a path clicked in a chat. Tries the path from the workspace root first, then from
 * the chat's repo. A candidate that does not exist is skipped. One that exists but belongs to no
 * workspace repo is refused at once, as are the cases `resolveRepoMarkdown` refuses.
 */
export function locateWorkspaceMarkdown(
  workspace: { root: string; repos: readonly WorkspaceRepo[] },
  chatRepoPath: string,
  request: { path: string },
): LocatedMarkdown {
  const list = path.isAbsolute(request.path)
    ? [request.path]
    : [path.resolve(workspace.root, request.path), path.resolve(chatRepoPath, request.path)];
  for (const candidate of new Set(list)) {
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    const found = owner(workspace.repos, real);
    if (found === null) throw new MarkdownError("not_allowed", NOT_MARKDOWN);
    const resolved = resolveRepoMarkdown(found.path, { path: real });
    return { repo: found.name, relativePath: resolved.relativePath };
  }
  throw new MarkdownError("not_found", NOT_FOUND);
}
```
Review fix: the containment test is one `isInside`. A candidate that exists but belongs to no workspace repo throws `not_allowed` with "That file is outside the workspace's repos." The lookup still refuses at once and does not try the next candidate. `owner` still `realpath`s each repo path: the check script's temp dirs sit under a symlinked `/var`, and dropping the `realpath` failed `check:markdown`.
Tests to add to `scripts/markdown-open-check.ts` (Step 2), using the existing temp tree: `root` is the workspace root, `repo` is the one repo named `repo`; add a second repo `root/other` with `other/docs/c.md`, then assert: `locateWorkspaceMarkdown({ root, repos: [{ name: "repo", path: repo }, { name: "other", path: other }] }, repo, { path: "other/docs/c.md" })` gives `{ repo: "other", relativePath: "docs/c.md" }`; `{ path: "repo/docs/a.md" }` gives `{ repo: "repo", relativePath: "docs/a.md" }`; `{ path: "docs/a.md" }` (repo-relative, second candidate) gives `{ repo: "repo", relativePath: "docs/a.md" }`; an absolute path into `other` gives `other`; `../outside/secret.md`, `link.md`, `linkdir/secret.md`, and an absolute path to `outside/secret.md` throw `MarkdownError` `not_allowed`; `docs/missing.md` throws `not_found`; `notes.txt` (and `repo/notes.txt`) throws `not_allowed`.

**B. `src/main/chat/session-manager.ts` (Step 3): add to the `SessionManager` type and the returned object**
```ts
  /** The workspace root (real path) and its repos, for a path lookup across repos. */
  workspace(): { root: string; repos: RepoRecord[] };
```
```ts
    workspace() {
      const current = store.view();
      if (current.folder === null) throw new SessionError("not_ready", "Choose a folder first", false);
      if (current.folderMissing) throw new SessionError("not_ready", "That folder is missing.", false);
      let root: string;
      try {
        root = realpathSync(current.folder);
      } catch {
        throw new SessionError("not_ready", "That folder is missing.", false);
      }
      return { root, repos: store.listRepos(current.folder) };
    },
```
with `import { realpathSync } from "node:fs";` added to that file.

**C. `src/main/ipc.ts` (Step 3): the `"flow:markdown.open"` case becomes**
```ts
    case "flow:markdown.open": {
      const body = input as InputOf<"flow:markdown.open">;
      const found = locateWorkspaceMarkdown(manager.workspace(), manager.repoPath(body.repo), { path: body.path });
      host.openPreview(found.repo, found.relativePath);
      return {} as OutputOf<C>;
    }
```
and the import line becomes `import { locateWorkspaceMarkdown, MarkdownError, readRepoMarkdown } from "./markdown/read-repo-markdown.js";` (`resolveRepoMarkdown` is no longer used in `ipc.ts`).

**D. Docs (Step 7):** in the D-21 text, the architecture security bullet, and `docs/ipc-contract.md` row for `flow:markdown.open`, say "a real path inside one repo of the workspace, tried from the workspace folder first and then from the chat's repo" instead of "inside that repo". `flow:markdown.read` text keeps "inside that repo". In D-21 delete the "Still open: a path relative to the workspace folder" sentence. Add to the D-21 trade-off: "a path in a preview that points into another repo is not found". In the D-21 **Rejected** line add "trying the workspace only after the repo (a workspace path such as `flowFE/docs/a.md` is the more specific spelling, so it goes first)".

## Pros / Cons

**Pros**
- A file mentioned in a reply is one click from a parsed, scrollable view, with diagrams, and the chat stays in place.
- The read is bounded in main: real path inside the repo, `.md` only, 1 000 000 byte cap. The window never gets a path to misuse.
- No new dependency. The markdown view, mermaid, and styles are reused.
- The second window cannot call the agent, the key, Jira, or GitHub commands: the sender policy gives it two commands.
- Pure pieces (path grammar, reader, sender policy, preview target) are covered by a check script that needs no Electron.

**Cons**
- A bare path in text is matched by a grammar, so a few words that look like `name.md` become buttons. Clicking one that does not exist shows "No file at that path." in the chat.
- A path with a space is not matched (the agent's backticked paths almost never have one).
- A second window and one more sender in the IPC check: a small widening of the boundary, recorded as D-21.
- The preview is a snapshot. A second click on the same file reloads it; there is no file watcher.

## How It Works

The agent's text is parsed as markdown. A small remark plugin turns two things into link nodes: a bare path to a `.md` file in the text, and an inline code span that is exactly such a path. The `Markdown` component draws a link whose `href` is a local markdown path as a `<button>`; every other link stays a dotted `span`. The button calls the function from `OpenFileProvider`. In the chat, that function invokes `flow:markdown.open` with the chat's repo and the path. Main resolves and validates the file (a not-found or refused file comes back as a failure and is shown as a notice in the chat), then opens or reuses the preview window and loads `index.html` with `?view=markdown&repo=…&path=…`. The preview page calls `flow:markdown.read` and paints the text with `Markdown`. A link inside the previewed file calls `read` again with `from` set to the open file, so `../../docs/architecture.md` resolves from that file's folder first and from the repo root second.

### Flow: open from the chat
1. The user clicks the button made from `.cursor/plans/foo.plan.md` in a reply.
2. `useOpenMarkdown(repo).open(path)` invokes `flow:markdown.open`. The sender is the main window, so it passes `senderAllowed`.
3. Main runs `resolveRepoMarkdown(manager.repoPath(repo), { path })` and calls `host.openPreview(repo, relativePath)`.
4. The preview window is created (or reused and focused) and loads the page. On failure the invoke returns `not_found`, `not_allowed`, or `invalid_input` with a fixed sentence, shown under the thread.

### Flow: read in the preview
1. `MarkdownPreview` mounts, sets the theme from `flow:settings.get`, then calls `flow:markdown.read` with the query's `repo` and `path`.
2. The sender is the preview window, which `senderAllowed` accepts only for `flow:markdown.read` and `flow:settings.get`.
3. Main returns `{ text, relativePath }`. The page paints it and sets the page title (so the window title) to `relativePath`.
4. Failure shows the sentence in the preview header area and keeps the file that was already open.

```mermaid
sequenceDiagram
    actor User
    participant Chat as "Chat (Markdown, OpenFileProvider)"
    participant Main as "Main (ipc.ts, read-repo-markdown.ts)"
    participant Win as "Preview window (MarkdownPreview)"
    User->>Chat: click .cursor/plans/foo.plan.md
    Chat->>Main: flow:markdown.open { repo, path }
    Main->>Main: senderAllowed, parse, resolveRepoMarkdown
    Main->>Win: openPreview loads index.html?view=markdown
    Win->>Main: flow:markdown.read { repo, path }
    Main->>Main: senderAllowed (preview), readRepoMarkdown
    Main-->>Win: { text, relativePath }
    Win-->>User: parsed markdown
    User->>Win: click ../docs/a.md
    Win->>Main: flow:markdown.read { repo, path, from }
    Main-->>Win: { text, relativePath }
```

**Example:** the reply says "Full text: .cursor/plans/jira_github_button_icons.plan.md". The text after "Full text: " is a button. Clicking it opens a window titled `.cursor/plans/jira_github_button_icons.plan.md` with the plan rendered, tables and fences included. Inside it, `[architecture](../../docs/architecture.md)` opens `docs/architecture.md` in the same window, and Back returns to the plan.

**Before:** a path in a reply is plain text; a markdown link is a dotted `span`.
**After:** a local `.md` path or link is a button that opens the preview; an `http(s)` link is still a dotted `span`.

## Current State Analysis

**✅ Exists**
- `src/renderer/markdown/Markdown.tsx`: `react-markdown` with `remark-gfm`, mermaid blocks, and an `a` override that draws every link as `span.md-link`.
- `src/renderer/markdown/markdown-config.ts`: shared options (`remarkPlugins: [remarkGfm]`), also imported by `scripts/plan-check.ts`.
- `src/main/window.ts`: `createMainWindow` with `contextIsolation`, no Node, `sandbox`, and refused `window.open`, navigation, and webviews.
- `src/main/ipc.ts`: the single registration loop, sender check, `COMMANDS[channel].input.safeParse`, result envelope, and `assertNever` over every channel.
- `src/main/index.ts`: composition root, `host: IpcHost`, `attach`.
- `src/preload/index.ts`: exposes `invoke` and `onEvent` for any window that loads the preload.
- `manager.repoPath(repo)` resolves a repo name (`.` or a child folder) to its real path or throws `not_found` / `not_ready`.
- `src/main/github/pr-review-file.ts` (`existingReviewFile`): the same `realpath` plus prefix check this plan generalizes.
- `.thread`, `.notice`, `.btn`, `.md`, `.md-link`, `.app`, `.stripe`, `.loading` in `styles.css`.
- ✅ A path grammar shared by the window and the checks. COMPLETED in Step 1
- ✅ A repo-bounded markdown reader and a sender policy. COMPLETED in Step 2
- ✅ `flow:markdown.open` and `flow:markdown.read`, the preview window, and the host hook. COMPLETED in Step 3
- ✅ The remark plugin, the open-file context, and the button in `Markdown`. COMPLETED in Step 4
- ✅ The hook and providers in `Chat.tsx` and `SideThread.tsx`. COMPLETED in Step 5
- ✅ `MarkdownPreview`, the query parser, `main.tsx` routing, and styles. COMPLETED in Step 6
- ✅ A check script and the `check:markdown` npm script. COMPLETED in Step 6
- ✅ D-21 and the doc updates. COMPLETED in Step 7

**❌ Missing Components**
- None.

## Implementation Steps

### ✅ Step 1: Path grammar and `check:markdown`

Landed: `src/shared/local-markdown.ts` (`isLocalMarkdownPath`, `markdownPathFromHref`, `splitLocalMarkdown`), the grammar tests in `scripts/markdown-open-check.ts`, and `check:markdown` in `package.json`.
- **Files:** `src/shared/local-markdown.ts` (new), `scripts/markdown-open-check.ts` (new), `package.json`
- **Change:** One place defines which text is a path to a local markdown file, for the plugin, the button, and the checks. No I/O, so `shared/` stays pure.

**Code**

`src/shared/local-markdown.ts` (new file)
```ts
// Which text is a path to a local markdown file. Shared by the window and the checks. No I/O.

export const MARKDOWN_PATH_MAX = 1_024;

// A segment has no space. `.` and `..` are segments too; main refuses any path that leaves the repo.
const SEGMENT = "[A-Za-z0-9._@-]+";
// Absolute (`/a/b.md`) or relative with optional `./` and `../` prefixes, ending in `.md`.
const PATH = `(?:/|(?:\\.{1,2}/)*)(?:${SEGMENT}/)*${SEGMENT}\\.md`;
// Not preceded by a character that would make it the tail of a URL or a longer word.
const BEFORE = "(?<![A-Za-z0-9_@./:~-])";
// Not followed by more name (`a.mdx`) or an extension (`a.md.bak`). A final `.` is fine.
const AFTER = "(?![A-Za-z0-9_@/-]|\\.[A-Za-z0-9])";

const WHOLE = new RegExp(`^${PATH}$`);

export type TextPart = { kind: "text" | "path"; value: string };

/** True when `value` is, as a whole, a path to a `.md` file. */
export function isLocalMarkdownPath(value: string): boolean {
  return value.length <= MARKDOWN_PATH_MAX && WHOLE.test(value);
}

/** The path of a link `href` (a `#fragment` or `?query` is dropped), or null when it is not one. */
export function markdownPathFromHref(href: string): string | null {
  const end = href.search(/[#?]/);
  const target = end === -1 ? href : href.slice(0, end);
  return isLocalMarkdownPath(target) ? target : null;
}

/** Cuts `text` into plain text and markdown paths, in order. Joined, the parts give `text` back. */
export function splitLocalMarkdown(text: string): TextPart[] {
  const pattern = new RegExp(`${BEFORE}(${PATH})${AFTER}`, "g");
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const found = match[1];
    if (found === undefined || found.length > MARKDOWN_PATH_MAX) continue;
    if (match.index > last) parts.push({ kind: "text", value: text.slice(last, match.index) });
    parts.push({ kind: "path", value: found });
    last = match.index + found.length;
  }
  if (last < text.length) parts.push({ kind: "text", value: text.slice(last) });
  return parts;
}
```

`scripts/markdown-open-check.ts` (new file)
```ts
// Checks the markdown preview pieces. No Electron and no network.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/markdown-open-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { isLocalMarkdownPath, markdownPathFromHref, splitLocalMarkdown } from "../src/shared/local-markdown.ts";

test("a path after plain words becomes a path part", () => {
  assert.deepEqual(splitLocalMarkdown("Full text: .cursor/plans/jira_github_button_icons.plan.md this links"), [
    { kind: "text", value: "Full text: " },
    { kind: "path", value: ".cursor/plans/jira_github_button_icons.plan.md" },
    { kind: "text", value: " this links" },
  ]);
});

test("relative, dotted, parent, single-name, and absolute paths all match", () => {
  for (const path of ["docs/a.md", "./a.md", "../a.md", "../../docs/a.md", "README.md", "/tmp/repo/docs/a.md"]) {
    assert.deepEqual(splitLocalMarkdown(`see ${path} now`), [
      { kind: "text", value: "see " },
      { kind: "path", value: path },
      { kind: "text", value: " now" },
    ]);
  }
});

test("a trailing full stop, comma, and bracket are not part of the path", () => {
  assert.deepEqual(splitLocalMarkdown("See docs/a.md."), [
    { kind: "text", value: "See " },
    { kind: "path", value: "docs/a.md" },
    { kind: "text", value: "." },
  ]);
  assert.deepEqual(splitLocalMarkdown("(docs/a.md), then"), [
    { kind: "text", value: "(" },
    { kind: "path", value: "docs/a.md" },
    { kind: "text", value: "), then" },
  ]);
});

test("a URL, a longer extension, and a partial path are not matched", () => {
  for (const text of [
    "see https://example.com/docs/a.md now",
    "a.mdx",
    "notes.md.bak",
    "docs/a.m",
    "docs/a.",
    "two words.md",
  ]) {
    const matched = splitLocalMarkdown(text).filter((part) => part.kind === "path");
    assert.deepEqual(matched, text === "two words.md" ? [{ kind: "path", value: "words.md" }] : [], text);
  }
});

test("the parts joined give the text back", () => {
  const text = "a docs/a.md b `x` ./b.md.";
  assert.equal(splitLocalMarkdown(text).map((part) => part.value).join(""), text);
});

test("only a whole markdown path, or a link to one, is a path", () => {
  assert.equal(isLocalMarkdownPath("docs/a.md"), true);
  assert.equal(isLocalMarkdownPath("docs/a.txt"), false);
  assert.equal(isLocalMarkdownPath("docs/a.md extra"), false);
  assert.equal(isLocalMarkdownPath(""), false);
  assert.equal(isLocalMarkdownPath(`${"a/".repeat(600)}b.md`), false);
  assert.equal(markdownPathFromHref("docs/a.md#section"), "docs/a.md");
  assert.equal(markdownPathFromHref("../a.md?x=1"), "../a.md");
  assert.equal(markdownPathFromHref("https://example.com/a.md"), null);
  assert.equal(markdownPathFromHref("//example.com/a.md"), null);
  assert.equal(markdownPathFromHref("javascript:alert(1)"), null);
  assert.equal(markdownPathFromHref("docs/a.txt"), null);
});
```

`package.json` (modify `scripts`: add after `check:cursor`)

Before
```json
    "check:cursor": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/cursor-open-check.ts",
```
After
```json
    "check:cursor": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/cursor-open-check.ts",
    "check:markdown": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/markdown-open-check.ts",
```

Run `npm run typecheck && npm run check:markdown`.

### ✅ Step 2: The repo-bounded reader and the sender policy

Landed: `src/main/markdown/read-repo-markdown.ts` (`resolveRepoMarkdown`, `readRepoMarkdown`, plus Amendment A `WorkspaceRepo`, `LocatedMarkdown`, `owner`, `locateWorkspaceMarkdown` after `resolveRepoMarkdown`), `src/main/sender-policy.ts` (`senderAllowed`), and the reader, sender, and workspace-lookup tests in `scripts/markdown-open-check.ts` (second repo `other`, `locateWorkspaceMarkdown` import).
Review fix: `check` and `owner` share `isInside`. A file that exists outside every workspace repo is `not_allowed` with "That file is outside the workspace's repos." (`stray.md` at the workspace root, and `shadow.md` there hiding `repo/shadow.md`). `owner` still `realpath`s repo paths.
- **Files:** `src/main/markdown/read-repo-markdown.ts` (new), `src/main/sender-policy.ts` (new), `scripts/markdown-open-check.ts`
- **Change:** `resolveRepoMarkdown` and `readRepoMarkdown` are the only code that touches the disk for the preview. `senderAllowed` decides which window may call which command. Neither imports `electron`.

**Code**

`src/main/markdown/read-repo-markdown.ts` (new file)
```ts
// Reads one markdown file that lives inside one repo. Main process only.
// The window sends a path as written in the chat. This file decides whether it may be read.
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { ErrorCode } from "../../shared/ipc.js";

export const MARKDOWN_MAX_BYTES = 1_000_000;

const NOT_FOUND = "No file at that path.";
const NOT_MARKDOWN = "That file is not a markdown file in this repo.";
const TOO_BIG = "This file is too big to open here.";
const UNREADABLE = "That file could not be read.";

export class MarkdownError extends Error {
  readonly code: ErrorCode;
  readonly retryable = false;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "MarkdownError";
    this.code = code;
  }
}

export type MarkdownRequest = {
  /** A path as written in the chat or in a link: relative, or absolute. */
  path: string;
  /** The repo-relative path of the file that holds the link. Tried first for a relative `path`. */
  from?: string;
};

export type ResolvedMarkdown = {
  /** Real path of the file. Never leaves main. */
  file: string;
  /** Path from the repo root, with `/` separators. */
  relativePath: string;
};

function candidates(root: string, request: MarkdownRequest): string[] {
  if (path.isAbsolute(request.path)) return [request.path];
  const list: string[] = [];
  if (request.from !== undefined) list.push(path.resolve(root, path.dirname(request.from), request.path));
  list.push(path.resolve(root, request.path));
  return list;
}

function check(root: string, candidate: string): ResolvedMarkdown {
  let real: string;
  try {
    real = realpathSync(candidate);
  } catch {
    throw new MarkdownError("not_found", NOT_FOUND);
  }
  const relative = path.relative(root, real);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  }
  if (path.extname(real).toLowerCase() !== ".md") throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  let size: number;
  try {
    const stat = statSync(real);
    if (!stat.isFile()) throw new MarkdownError("not_allowed", NOT_MARKDOWN);
    size = stat.size;
  } catch (error) {
    if (error instanceof MarkdownError) throw error;
    throw new MarkdownError("io_error", UNREADABLE);
  }
  if (size > MARKDOWN_MAX_BYTES) throw new MarkdownError("invalid_input", TOO_BIG);
  return { file: real, relativePath: relative.split(path.sep).join("/") };
}

/**
 * The real file for `request` inside `repoPath`. A candidate that does not exist is skipped.
 * A candidate that exists but is outside the repo, not a regular `.md` file, or too big is refused at once.
 */
export function resolveRepoMarkdown(repoPath: string, request: MarkdownRequest): ResolvedMarkdown {
  let root: string;
  try {
    root = realpathSync(repoPath);
  } catch {
    throw new MarkdownError("not_found", NOT_FOUND);
  }
  for (const candidate of candidates(root, request)) {
    try {
      return check(root, candidate);
    } catch (error) {
      if (error instanceof MarkdownError && error.code === "not_found") continue;
      throw error;
    }
  }
  throw new MarkdownError("not_found", NOT_FOUND);
}

export function readRepoMarkdown(repoPath: string, request: MarkdownRequest): { text: string; relativePath: string } {
  const resolved = resolveRepoMarkdown(repoPath, request);
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved.file);
  } catch {
    throw new MarkdownError("io_error", UNREADABLE);
  }
  if (bytes.includes(0)) throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  return { text: bytes.toString("utf8"), relativePath: resolved.relativePath };
}
```

`src/main/sender-policy.ts` (new file)
```ts
// Which window may call which command. No Electron import, so a check can run it.
import type { CommandChannel } from "../shared/ipc.js";

/** The only commands the markdown preview window may call. */
export const PREVIEW_CHANNELS: ReadonlySet<CommandChannel> = new Set<CommandChannel>([
  "flow:markdown.read",
  "flow:settings.get",
]);

export type SenderIds = {
  /** The main window exists. */
  window: boolean;
  mainId: number;
  /** -1 when no preview window is open. */
  previewId: number;
};

export function senderAllowed(channel: CommandChannel, senderId: number, ids: SenderIds): boolean {
  if (!ids.window) return false;
  if (senderId === ids.mainId) return true;
  return ids.previewId !== -1 && senderId === ids.previewId && PREVIEW_CHANNELS.has(channel);
}
```

`scripts/markdown-open-check.ts` (modify: add to the import block at the top)
```ts
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  MARKDOWN_MAX_BYTES,
  MarkdownError,
  readRepoMarkdown,
  resolveRepoMarkdown,
  type MarkdownRequest,
} from "../src/main/markdown/read-repo-markdown.ts";
import { senderAllowed } from "../src/main/sender-policy.ts";
```
and change the existing `import test from "node:test";` to
```ts
import test, { after } from "node:test";
```

`scripts/markdown-open-check.ts` (append to the end of the file)
```ts
const root = mkdtempSync(path.join(tmpdir(), "mango-md-"));
const repo = path.join(root, "repo");
const outside = path.join(root, "outside");
mkdirSync(path.join(repo, "docs"), { recursive: true });
mkdirSync(path.join(repo, ".cursor", "plans"), { recursive: true });
mkdirSync(outside);
writeFileSync(path.join(repo, "docs", "a.md"), "# A\n");
writeFileSync(path.join(repo, "docs", "b.md"), "# B\n");
writeFileSync(path.join(repo, ".cursor", "plans", "p.plan.md"), "# Plan\n");
writeFileSync(path.join(repo, "notes.txt"), "text\n");
writeFileSync(path.join(repo, "big.md"), Buffer.alloc(MARKDOWN_MAX_BYTES + 1, 97));
writeFileSync(path.join(repo, "binary.md"), Buffer.from([35, 32, 0, 10]));
writeFileSync(path.join(outside, "secret.md"), "# Secret\n");
symlinkSync(path.join(outside, "secret.md"), path.join(repo, "link.md"));
symlinkSync(outside, path.join(repo, "linkdir"));
symlinkSync(path.join(repo, "notes.txt"), path.join(repo, "notes-link.md"));

after(() => rmSync(root, { recursive: true, force: true }));

function refused(request: MarkdownRequest, code: string): void {
  assert.throws(
    () => readRepoMarkdown(repo, request),
    (error: unknown) => error instanceof MarkdownError && error.code === code && error.retryable === false,
    `${request.path} should be ${code}`,
  );
}

test("a repo-relative path reads and returns the repo-relative path", () => {
  assert.deepEqual(readRepoMarkdown(repo, { path: ".cursor/plans/p.plan.md" }), {
    text: "# Plan\n",
    relativePath: ".cursor/plans/p.plan.md",
  });
  assert.deepEqual(readRepoMarkdown(repo, { path: "./docs/a.md" }).relativePath, "docs/a.md");
});

test("a link is tried from the open file's folder first, then from the repo root", () => {
  assert.equal(readRepoMarkdown(repo, { path: "b.md", from: "docs/a.md" }).relativePath, "docs/b.md");
  assert.equal(readRepoMarkdown(repo, { path: "docs/b.md", from: "docs/a.md" }).relativePath, "docs/b.md");
  assert.equal(readRepoMarkdown(repo, { path: "../../docs/b.md", from: ".cursor/plans/p.plan.md" }).relativePath, "docs/b.md");
});

test("an absolute path inside the repo reads, and the window gets only the relative path", () => {
  const result = readRepoMarkdown(repo, { path: path.join(repo, "docs", "a.md") });
  assert.equal(result.relativePath, "docs/a.md");
  assert.equal(resolveRepoMarkdown(repo, { path: path.join(realpathSync(repo), "docs", "a.md") }).relativePath, "docs/a.md");
});

test("a path that leaves the repo is refused, by dots, by absolute path, and by symlink", () => {
  refused({ path: "../outside/secret.md" }, "not_allowed");
  refused({ path: path.join(outside, "secret.md") }, "not_allowed");
  refused({ path: "link.md" }, "not_allowed");
  refused({ path: "linkdir/secret.md" }, "not_allowed");
  refused({ path: "../outside/secret.md", from: "docs/a.md" }, "not_allowed");
});

test("a file that is not markdown, a directory, a symlink to text, big, or binary is refused", () => {
  refused({ path: "notes.txt" }, "not_allowed");
  refused({ path: "notes-link.md" }, "not_allowed");
  refused({ path: "docs" }, "not_allowed");
  refused({ path: "big.md" }, "invalid_input");
  refused({ path: "binary.md" }, "not_allowed");
});

test("a missing file and a missing repo are not_found", () => {
  refused({ path: "docs/missing.md" }, "not_found");
  assert.throws(
    () => readRepoMarkdown(path.join(root, "no-such-repo"), { path: "docs/a.md" }),
    (error: unknown) => error instanceof MarkdownError && error.code === "not_found",
  );
});

test("the main window may call anything, the preview only the two reads, and nobody without a window", () => {
  const ids = { window: true, mainId: 1, previewId: 2 };
  assert.equal(senderAllowed("flow:chat.send", 1, ids), true);
  assert.equal(senderAllowed("flow:markdown.open", 1, ids), true);
  assert.equal(senderAllowed("flow:markdown.read", 2, ids), true);
  assert.equal(senderAllowed("flow:settings.get", 2, ids), true);
  for (const channel of ["flow:markdown.open", "flow:chat.send", "flow:key.set", "flow:jira.issues", "flow:github.prs", "flow:cursor.open"] as const) {
    assert.equal(senderAllowed(channel, 2, ids), false, channel);
  }
  assert.equal(senderAllowed("flow:markdown.read", 3, ids), false);
  assert.equal(senderAllowed("flow:markdown.read", -1, { window: true, mainId: 1, previewId: -1 }), false);
  assert.equal(senderAllowed("flow:chat.send", 1, { window: false, mainId: 1, previewId: 2 }), false);
});
```

This step type-checks only after Step 3 adds `flow:markdown.*` to `COMMANDS`, because the last test names those channels. If you run Step 2 alone, run `npm run check:markdown` after Step 3.

### ✅ Step 3: Commands, the second window, and the host hook

Landed: `flow:markdown.open` and `flow:markdown.read` in `src/shared/ipc.ts`; sender check through `senderAllowed` and `MarkdownError` mapping in `src/main/ipc.ts`; preview window helpers in `src/main/window.ts`; `openPreview` in `src/main/index.ts`; Amendment B `workspace()` on `SessionManager` in `src/main/chat/session-manager.ts` (`import { realpathSync } from "node:fs"`); Amendment C `flow:markdown.open` uses `locateWorkspaceMarkdown(manager.workspace(), manager.repoPath(body.repo), { path: body.path })` and `host.openPreview(found.repo, found.relativePath)` (import is `locateWorkspaceMarkdown`, `MarkdownError`, `readRepoMarkdown`). Command schema test appended to `scripts/markdown-open-check.ts`. No other `IpcHost` object or `SessionManager` stand-in existed (`src/main/index.ts` was the only `IpcHost`).
Review fix: `resolve` and `workspace` share `chosenFolder()`. `flow:markdown.open` takes the chat repo from that one `workspace().repos` scan and throws `SessionError` `not_found` ("Unknown repo") when the name is missing. `loadPreview` ignores only `ERR_ABORTED` and closes the window on any other load failure. `clearPreview()` clears the preview window and `previewSenderId` together.
- **Files:** `src/shared/ipc.ts`, `src/main/ipc.ts`, `src/main/window.ts`, `src/main/index.ts`, `src/main/chat/session-manager.ts`, `scripts/markdown-open-check.ts`
- **Change:** Add the two commands, handle them in `run`, route the sender check through `senderAllowed`, and let `index.ts` create or reuse one preview window. `flow:markdown.open` is main-window only because it is not in `PREVIEW_CHANNELS`.

**Code**

`src/shared/ipc.ts` (modify: add an import with the other `./` imports at the top)
```ts
import { MARKDOWN_PATH_MAX } from "./local-markdown.js";
```

`src/shared/ipc.ts` (modify: add above `export const COMMANDS = {`, next to the other schema constants)
```ts
const MarkdownPathSchema = z
  .string()
  .min(1)
  .max(MARKDOWN_PATH_MAX)
  .refine((value) => !value.includes("\0"), "Bad path");
```

`src/shared/ipc.ts` (modify: add to `COMMANDS`, after `"flow:cursor.open"`)

Before
```ts
  "flow:cursor.open": {
    input: z.object({ repo: RepoNameSchema, target: z.enum(["agent", "editor"]) }).strict(),
    output: None,
  },
} as const;
```
After
```ts
  "flow:cursor.open": {
    input: z.object({ repo: RepoNameSchema, target: z.enum(["agent", "editor"]) }).strict(),
    output: None,
  },
  "flow:markdown.open": {
    input: z.object({ repo: RepoNameSchema, path: MarkdownPathSchema }).strict(),
    output: None,
  },
  "flow:markdown.read": {
    input: z
      .object({ repo: RepoNameSchema, path: MarkdownPathSchema, from: MarkdownPathSchema.optional() })
      .strict(),
    output: z.object({ text: z.string(), relativePath: z.string().min(1) }),
  },
} as const;
```

`src/main/ipc.ts` (modify: imports)

Before
```ts
import { CursorOpenError, openCursor } from "./cursor/cursor-open.js";
import { JiraError, type JiraService } from "./jira/jira-service.js";
import type { RulesSkills } from "./instructions/rules-skills-service.js";
import { FilesError } from "./instructions/rules-skills-service.js";

export type IpcHost = {
  window: BrowserWindow | null;
  senderId: number;
};
```
After
```ts
import { CursorOpenError, openCursor } from "./cursor/cursor-open.js";
import { JiraError, type JiraService } from "./jira/jira-service.js";
import type { RulesSkills } from "./instructions/rules-skills-service.js";
import { FilesError } from "./instructions/rules-skills-service.js";
import { MarkdownError, readRepoMarkdown, resolveRepoMarkdown } from "./markdown/read-repo-markdown.js";
import { senderAllowed } from "./sender-policy.js";

export type IpcHost = {
  window: BrowserWindow | null;
  senderId: number;
  /** webContents id of the markdown preview window, or -1 when none is open. */
  previewSenderId: number;
  /** Opens the preview window (or focuses it) on a repo-relative markdown path main already checked. */
  openPreview(repo: string, relativePath: string): void;
};
```

`src/main/ipc.ts` (modify: the sender check and the error mapping inside `registerIpc`)

Before
```ts
      if (host.window === null || event.sender.id !== host.senderId) {
        return failure("not_allowed", "Wrong sender", false);
      }
```
After
```ts
      const ids = { window: host.window !== null, mainId: host.senderId, previewId: host.previewSenderId };
      if (!senderAllowed(channel, event.sender.id, ids)) {
        return failure("not_allowed", "Wrong sender", false);
      }
```

Before
```ts
        if (error instanceof CursorOpenError) return failure(error.code, error.message, error.retryable);
        return failure("io_error", "Something went wrong", false);
```
After
```ts
        if (error instanceof CursorOpenError) return failure(error.code, error.message, error.retryable);
        if (error instanceof MarkdownError) return failure(error.code, error.message, error.retryable);
        return failure("io_error", "Something went wrong", false);
```

`src/main/ipc.ts` (modify: `run`, add two cases after `"flow:cursor.open"`)

Before
```ts
    case "flow:cursor.open": {
      const body = input as InputOf<"flow:cursor.open">;
      await openCursor(body.target, manager.repoPath(body.repo));
      return {} as OutputOf<C>;
    }
    default:
```
After
```ts
    case "flow:cursor.open": {
      const body = input as InputOf<"flow:cursor.open">;
      await openCursor(body.target, manager.repoPath(body.repo));
      return {} as OutputOf<C>;
    }
    case "flow:markdown.open": {
      const body = input as InputOf<"flow:markdown.open">;
      const found = resolveRepoMarkdown(manager.repoPath(body.repo), { path: body.path });
      host.openPreview(body.repo, found.relativePath);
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
```

`src/main/window.ts` (replace the whole file)
```ts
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

/** Loads the app page with a query. Main calls this, so `will-navigate` is not involved. */
export function loadPreview(window: BrowserWindow, distDir: string, query: Record<string, string>): Promise<void> {
  return window.loadFile(path.join(distDir, "renderer", "index.html"), { query }).catch(() => undefined);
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
```

`src/main/index.ts` (modify: the window import)

Before
```ts
import { createMainWindow } from "./window.js";
```
After
```ts
import { createMainWindow, createPreviewWindow, loadPreview, previewQuery } from "./window.js";
```

`src/main/index.ts` (modify: `host` and `attach`, and add `openPreview` after `attach`)

Before
```ts
const distDir = path.resolve(import.meta.dirname, "..");
const host: IpcHost = { window: null, senderId: -1 };

function attach(window: BrowserWindow): void {
  host.window = window;
  host.senderId = window.webContents.id;
  window.on("closed", () => {
    if (host.window === window) {
      host.window = null;
      host.senderId = -1;
    }
  });
}
```
After
```ts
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
    preview = null;
    host.previewSenderId = -1;
  });
}
```

`scripts/markdown-open-check.ts` (modify: add to the import block, then append the test)
```ts
import { COMMANDS } from "../src/shared/ipc.ts";
import { MARKDOWN_PATH_MAX } from "../src/shared/local-markdown.ts";
```
```ts
test("the commands take a repo and a path, never more, and the read returns no absolute path field", () => {
  const open = COMMANDS["flow:markdown.open"];
  const read = COMMANDS["flow:markdown.read"];
  assert.deepEqual(open.input.parse({ repo: "web", path: "docs/a.md" }), { repo: "web", path: "docs/a.md" });
  assert.deepEqual(open.input.parse({ repo: ".", path: "/tmp/a.md" }), { repo: ".", path: "/tmp/a.md" });
  assert.equal(open.input.safeParse({ repo: "web", path: "a.md", folder: "/tmp" }).success, false);
  assert.equal(open.input.safeParse({ repo: "../up", path: "a.md" }).success, false);
  assert.equal(open.input.safeParse({ repo: "web", path: "" }).success, false);
  assert.equal(open.input.safeParse({ repo: "web", path: "a\0.md" }).success, false);
  assert.equal(open.input.safeParse({ repo: "web", path: "a".repeat(MARKDOWN_PATH_MAX + 1) }).success, false);
  assert.deepEqual(open.output.parse({}), {});
  assert.deepEqual(read.input.parse({ repo: "web", path: "a.md", from: "docs/b.md" }), {
    repo: "web",
    path: "a.md",
    from: "docs/b.md",
  });
  assert.equal(read.input.safeParse({ repo: "web", path: "a.md", from: "" }).success, false);
  assert.deepEqual(read.output.parse({ text: "# A", relativePath: "docs/a.md" }), { text: "# A", relativePath: "docs/a.md" });
  assert.equal(read.output.safeParse({ text: "# A", relativePath: "" }).success, false);
});
```

Run `npm run typecheck && npm run check:markdown`.

### ✅ Step 4: The remark plugin, the open-file context, and the button

Landed: `src/renderer/markdown/local-file-links.ts` (`remarkLocalFiles`), `src/renderer/markdown/open-file-context.tsx` (`OpenFileProvider`, `useOpenFile`), `remarkLocalFiles` on `markdownOptions` in `markdown-config.ts`, `Markdown.tsx` button for a local markdown href, `button.md-link` in `styles.css`, `check:plan` now loads through `scripts/repos-check-resolve.mjs`, and the remark-output tests appended to `scripts/markdown-open-check.ts`.
Review fix: `button.md-link` is `display: inline` with `overflow-wrap: anywhere`, so a long path wraps.
- **Files:** `src/renderer/markdown/local-file-links.ts` (new), `src/renderer/markdown/open-file-context.tsx` (new), `src/renderer/markdown/markdown-config.ts`, `src/renderer/markdown/Markdown.tsx`, `src/renderer/styles.css`, `package.json`, `scripts/markdown-open-check.ts`
- **Change:** Bare and inline-code paths become link nodes. `Markdown` draws a link whose `href` is a local markdown path as a button that calls the function from context, and draws every other link as before.

**Code**

`src/renderer/markdown/local-file-links.ts` (new file)
```ts
// A remark plugin. A bare path to a markdown file in text, and an inline code span that is exactly such
// a path, become link nodes. Fenced code, existing links, and link text are left alone.
import { isLocalMarkdownPath, splitLocalMarkdown } from "../../shared/local-markdown.js";

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

function linkTo(path: string, children: MdNode[]): MdNode {
  return { type: "link", url: path, children };
}

function rewrite(node: MdNode): void {
  const children = node.children;
  if (children === undefined) return;
  const next: MdNode[] = [];
  for (const child of children) {
    if (child.type === "text" && child.value !== undefined) {
      const parts = splitLocalMarkdown(child.value);
      if (parts.length === 0 || (parts.length === 1 && parts[0]?.kind === "text")) {
        next.push(child);
        continue;
      }
      for (const part of parts) {
        const text: MdNode = { type: "text", value: part.value };
        next.push(part.kind === "path" ? linkTo(part.value, [text]) : text);
      }
      continue;
    }
    if (child.type === "inlineCode" && child.value !== undefined && isLocalMarkdownPath(child.value)) {
      next.push(linkTo(child.value, [child]));
      continue;
    }
    if (child.type !== "link" && child.type !== "linkReference") rewrite(child);
    next.push(child);
  }
  node.children = next;
}

export function remarkLocalFiles() {
  return (tree: unknown): void => {
    rewrite(tree as MdNode);
  };
}
```

`src/renderer/markdown/open-file-context.tsx` (new file)
```tsx
// The function a markdown file button calls. Null means a path is not clickable here.
import { createContext, useContext, type ReactNode } from "react";

export type OpenFile = (path: string) => void;

const OpenFileContext = createContext<OpenFile | null>(null);

export function OpenFileProvider({ onOpenFile, children }: { onOpenFile: OpenFile; children: ReactNode }) {
  return <OpenFileContext.Provider value={onOpenFile}>{children}</OpenFileContext.Provider>;
}

export function useOpenFile(): OpenFile | null {
  return useContext(OpenFileContext);
}
```

`src/renderer/markdown/markdown-config.ts` (modify)

Before
```ts
import type { Options } from "react-markdown";
import remarkGfm from "remark-gfm";

export const markdownOptions = {
  remarkPlugins: [remarkGfm],
```
After
```ts
import type { Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkLocalFiles } from "./local-file-links.js";

export const markdownOptions = {
  remarkPlugins: [remarkGfm, remarkLocalFiles],
```

`src/renderer/markdown/Markdown.tsx` (replace the whole file)
```tsx
import { Children, isValidElement, memo, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { markdownPathFromHref } from "../../shared/local-markdown.js";
import { markdownOptions, mermaidSource } from "./markdown-config.js";
import { MermaidBlock } from "./MermaidBlock.js";
import { useOpenFile, type OpenFile } from "./open-file-context.js";

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

// The window refuses navigation and has no open-external command, so an http(s) link is styled text.
// A link to a local markdown file is a button that opens the preview window (D-21).
function makeComponents(live: boolean, openFile: OpenFile | null): Components {
  return {
    a({ href, children }) {
      const target = href === undefined ? null : markdownPathFromHref(href);
      if (target === null || openFile === null) {
        return (
          <span className="md-link" title={href}>
            {children}
          </span>
        );
      }
      return (
        <button type="button" className="md-link" title={`Open ${target}`} onClick={() => openFile(target)}>
          {children}
        </button>
      );
    },
    table({ children }) {
      return (
        <div className="md-table">
          <table>{children}</table>
        </div>
      );
    },
    pre({ children }) {
      const child = Children.toArray(children)[0];
      if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
        const source = mermaidSource(child.props.className, textOf(child.props.children));
        if (source !== null) return <MermaidBlock code={source} live={live} />;
      }
      return <pre>{children}</pre>;
    },
  };
}

export const Markdown = memo(function Markdown({ text, live = false }: { text: string; live?: boolean }) {
  const openFile = useOpenFile();
  const components = useMemo(() => makeComponents(live, openFile), [live, openFile]);
  return (
    <div className={live ? "md md-live" : "md"}>
      <ReactMarkdown {...markdownOptions} components={{ ...markdownOptions.components, ...components }}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
```

`src/renderer/styles.css` (modify: add after the `.md-link` line)

Before
```css
.md-link { color: var(--info); text-decoration: underline dotted; }
```
After
```css
.md-link { color: var(--info); text-decoration: underline dotted; }
button.md-link {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  text-align: inherit;
  cursor: pointer;
}
button.md-link:hover { text-decoration-style: solid; }
```

`package.json` (modify: `check:plan` now loads the app's `.js` specifiers through the resolver, because `markdown-config.ts` imports `./local-file-links.js`)

Before
```json
    "check:plan": "node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/plan-check.ts",
```
After
```json
    "check:plan": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/plan-check.ts",
```

`scripts/markdown-open-check.ts` (modify: add to the import block, then append the tests)
```ts
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { markdownOptions } from "../src/renderer/markdown/markdown-config.ts";
```
```ts
function render(text: string): string {
  return renderToStaticMarkup(createElement(ReactMarkdown, { ...markdownOptions, children: text }));
}

test("a bare path and an inline code path become links, with the path as the href", () => {
  const bare = render("Full text: .cursor/plans/jira_github_button_icons.plan.md this links");
  assert.match(bare, /<a href="\.cursor\/plans\/jira_github_button_icons\.plan\.md">\.cursor\/plans\/jira_github_button_icons\.plan\.md<\/a>/);
  assert.match(bare, /Full text: /);
  const code = render("Open `docs/a.md` now");
  assert.match(code, /<a href="docs\/a\.md"><code>docs\/a\.md<\/code><\/a>/);
});

test("a path in a list item, a heading, and a table cell becomes a link", () => {
  assert.match(render("- docs/a.md\n"), /<li><a href="docs\/a\.md">/);
  assert.match(render("## See docs/a.md\n"), /<h2>See <a href="docs\/a\.md">/);
  assert.match(render("| a |\n|---|\n| docs/a.md |\n"), /<td><a href="docs\/a\.md">/);
});

test("a fenced block, an https link, and text inside a link are not rewritten", () => {
  assert.doesNotMatch(render("```\n.cursor/plans/x.plan.md\n```\n"), /<a /);
  const https = render("[x](https://example.com/a.md)");
  assert.equal((https.match(/<a /g) ?? []).length, 1);
  assert.match(https, /href="https:\/\/example\.com\/a\.md"/);
  assert.equal((render("[see docs/a.md](https://example.com)").match(/<a /g) ?? []).length, 1);
  assert.equal((render("`not a path` and `docs/a.txt`").match(/<a /g) ?? []).length, 0);
});
```

Run `npm run typecheck && npm run check:markdown && npm run check:plan`.

### ✅ Step 5: Open from the chat and the side thread

Landed: `src/renderer/markdown/use-open-markdown.ts` (`useOpenMarkdown`), `OpenFileProvider` around the thread in `Chat.tsx` and `SideThread.tsx`, and the failure sentence under each thread.
Review fix: a rejected `flow:markdown.open` invoke sets "Could not open that file."
- **Files:** `src/renderer/markdown/use-open-markdown.ts` (new), `src/renderer/chat/Chat.tsx`, `src/renderer/chat/SideThread.tsx`
- **Change:** A hook calls `flow:markdown.open` for a repo and keeps one failure sentence. Chat and the side thread wrap their thread in `OpenFileProvider` and show that sentence under it. `BlockView.tsx` and `PlanCard.tsx` need no change: their `Markdown` reads the context.

**Code**

`src/renderer/markdown/use-open-markdown.ts` (new file)
```ts
// Opens a markdown path from a chat in the preview window. Keeps the last failure sentence.
import { useCallback, useState } from "react";

export function useOpenMarkdown(repo: string): { open: (path: string) => void; message: string | null } {
  const [message, setMessage] = useState<string | null>(null);
  const open = useCallback(
    (path: string) => {
      setMessage(null);
      void window.flow.invoke("flow:markdown.open", { repo, path }).then((result) => {
        if (!result.ok) setMessage(result.error.message);
      });
    },
    [repo],
  );
  return { open, message };
}
```

`src/renderer/chat/Chat.tsx` (modify: imports)

Before
```ts
import { JiraIcon } from "./JiraIcon.js";
import type { ChatFruit } from "./fruits.js";
```
After
```ts
import { JiraIcon } from "./JiraIcon.js";
import { OpenFileProvider } from "../markdown/open-file-context.js";
import { useOpenMarkdown } from "../markdown/use-open-markdown.js";
import type { ChatFruit } from "./fruits.js";
```

`src/renderer/chat/Chat.tsx` (modify: hook, after `confirmReset`)

Before
```ts
  const [confirmReset, setConfirmReset] = useState(false);
  const choices = modelChoices(props.models, props.model === "" ? null : props.model);
```
After
```ts
  const [confirmReset, setConfirmReset] = useState(false);
  const markdown = useOpenMarkdown(props.repoName);
  const choices = modelChoices(props.models, props.model === "" ? null : props.model);
```

`src/renderer/chat/Chat.tsx` (modify: the thread, wrapped in the provider)

Before
```tsx
      <div
        className="thread"
        ref={threadRef}
        aria-label="Conversation"
        onScroll={onScroll}
      >
        {props.items.length === 0 ? (
          <div className="empty">
            <Bot kind="agent" fruit={props.fruit} large />
            <h2>No messages yet</h2>
            <p>Messages start here. The agent works in this repo.</p>
          </div>
        ) : (
          blocks.map((block) => (
            <BlockView
              key={block.key}
              block={block}
              liveId={liveId}
              models={props.models}
              selectedModel={props.model}
              stopping={props.chatState === "stopping"}
              waiting={waiting}
              fruit={props.fruit}
              onAnswer={props.onAnswer}
              onSkip={props.onSkip}
            />
          ))
        )}
      </div>
      {waiting ? <p className="notice">The agent is waiting for an answer.</p> : null}
```
After
```tsx
      <OpenFileProvider onOpenFile={markdown.open}>
        <div
          className="thread"
          ref={threadRef}
          aria-label="Conversation"
          onScroll={onScroll}
        >
          {props.items.length === 0 ? (
            <div className="empty">
              <Bot kind="agent" fruit={props.fruit} large />
              <h2>No messages yet</h2>
              <p>Messages start here. The agent works in this repo.</p>
            </div>
          ) : (
            blocks.map((block) => (
              <BlockView
                key={block.key}
                block={block}
                liveId={liveId}
                models={props.models}
                selectedModel={props.model}
                stopping={props.chatState === "stopping"}
                waiting={waiting}
                fruit={props.fruit}
                onAnswer={props.onAnswer}
                onSkip={props.onSkip}
              />
            ))
          )}
        </div>
      </OpenFileProvider>
      {markdown.message !== null ? (
        <p className="notice" role="status" data-testid="markdown-open-notice">
          {markdown.message}
        </p>
      ) : null}
      {waiting ? <p className="notice">The agent is waiting for an answer.</p> : null}
```

`src/renderer/chat/SideThread.tsx` (modify: imports and the component body)

Before
```tsx
import { useMemo } from "react";
import { SIDE_AGENT_ID, type Item, type SideRole } from "../state.js";
import { BlockView } from "./BlockView.js";
```
After
```tsx
import { useMemo } from "react";
import { OpenFileProvider } from "../markdown/open-file-context.js";
import { useOpenMarkdown } from "../markdown/use-open-markdown.js";
import { SIDE_AGENT_ID, type Item, type SideRole } from "../state.js";
import { BlockView } from "./BlockView.js";
```

Before
```tsx
  const title = props.role === "review" ? "Reviewer" : "Architect";

  return (
```
After
```tsx
  const title = props.role === "review" ? "Reviewer" : "Architect";
  const markdown = useOpenMarkdown(props.repoName);

  return (
```

Before
```tsx
      <div className="thread" ref={threadRef} aria-label={`${title} transcript`} onScroll={onScroll}>
        {blocks.map((block) => (
          <BlockView
            key={block.key}
            block={block}
            liveId={SIDE_AGENT_ID}
            models={[]}
            selectedModel=""
            stopping={props.stopping}
            waiting={false}
            fruit={props.fruit}
            speaker={title}
          />
        ))}
      </div>
    </section>
```
After
```tsx
      <OpenFileProvider onOpenFile={markdown.open}>
        <div className="thread" ref={threadRef} aria-label={`${title} transcript`} onScroll={onScroll}>
          {blocks.map((block) => (
            <BlockView
              key={block.key}
              block={block}
              liveId={SIDE_AGENT_ID}
              models={[]}
              selectedModel=""
              stopping={props.stopping}
              waiting={false}
              fruit={props.fruit}
              speaker={title}
            />
          ))}
        </div>
      </OpenFileProvider>
      {markdown.message !== null ? (
        <p className="notice" role="status" data-testid="markdown-open-notice">
          {markdown.message}
        </p>
      ) : null}
    </section>
```

There is no jsdom or renderer test runner in this repo. The behavior is covered by the manual checks in the Testing Checklist. The pure parts the click depends on are covered in Steps 1 and 4.

Run `npm run typecheck`.

### ✅ Step 6: The preview page

Landed: `src/renderer/markdown/preview-target.ts` (`previewTarget`), `src/renderer/markdown/MarkdownPreview.tsx`, `main.tsx` routing on `view=markdown`, preview styles appended to `styles.css`, and the preview-target test appended after the remark tests in `scripts/markdown-open-check.ts`.
Review fix: `{ current, trail, error }` is one reducer, and a request counter drops any read that is not the latest, so a stale response cannot change the file, the trail, or the error. The header path is a `div.preview-path`, not an `h1`.
- **Files:** `src/renderer/markdown/preview-target.ts` (new), `src/renderer/markdown/MarkdownPreview.tsx` (new), `src/renderer/main.tsx`, `src/renderer/styles.css`, `scripts/markdown-open-check.ts`
- **Change:** `main.tsx` renders `MarkdownPreview` when the URL says `view=markdown`, and `App` otherwise. The preview sets the theme, reads the file, draws it with `Markdown`, follows links inside it, and has a Back button.

**Code**

`src/renderer/markdown/preview-target.ts` (new file)
```ts
// What the preview page is asked to show: the query main puts on the page URL.
export type PreviewTarget = { repo: string; path: string };

export function previewTarget(search: string): PreviewTarget | null {
  const params = new URLSearchParams(search);
  const repo = params.get("repo");
  const path = params.get("path");
  if (params.get("view") !== "markdown" || repo === null || repo === "" || path === null || path === "") return null;
  return { repo, path };
}
```

`src/renderer/markdown/MarkdownPreview.tsx` (new file)
```tsx
// The second window: one markdown file, read through flow:markdown.read, with links to other files.
import { useCallback, useEffect, useRef, useState } from "react";
import { Markdown } from "./Markdown.js";
import { OpenFileProvider } from "./open-file-context.js";

type Loaded = { relativePath: string; text: string };

export function MarkdownPreview({ repo, path }: { repo: string; path: string }) {
  const [current, setCurrent] = useState<Loaded | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const read = useCallback(
    async (target: string, from: string | null): Promise<Loaded | null> => {
      const result = await window.flow.invoke("flow:markdown.read", {
        repo,
        path: target,
        ...(from !== null ? { from } : {}),
      });
      if (!result.ok) {
        setError(result.error.message);
        return null;
      }
      setError(null);
      return result.value;
    },
    [repo],
  );

  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:settings.get", {}).then((result) => {
      if (cancelled) return;
      const chosen = result.ok ? result.value.theme : "system";
      document.documentElement.style.colorScheme = chosen === "system" ? "light dark" : chosen;
      document.documentElement.dataset.theme = chosen;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void read(path, null).then((loaded) => {
      if (!cancelled && loaded !== null) setCurrent(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [read, path]);

  useEffect(() => {
    document.title = current === null ? "Mango preview" : current.relativePath;
    bodyRef.current?.scrollTo({ top: 0 });
  }, [current]);

  const handleOpenFile = useCallback(
    (target: string) => {
      void read(target, current === null ? null : current.relativePath).then((loaded) => {
        if (loaded === null) return;
        setTrail((previous) => (current === null ? previous : [...previous, current.relativePath]));
        setCurrent(loaded);
      });
    },
    [read, current],
  );

  const handleBack = useCallback(() => {
    const previous = trail[trail.length - 1];
    if (previous === undefined) return;
    void read(previous, null).then((loaded) => {
      if (loaded === null) return;
      setTrail((items) => items.slice(0, -1));
      setCurrent(loaded);
    });
  }, [read, trail]);

  const shownPath = current === null ? path : current.relativePath;
  const isLoading = current === null && error === null;

  return (
    <div className="app preview">
      <div className="stripe" />
      <header className="preview-head">
        <button type="button" className="btn" disabled={trail.length === 0} onClick={handleBack}>
          Back
        </button>
        <h1 className="preview-path" title={shownPath} data-testid="preview-path">
          {shownPath}
        </h1>
        {repo === "." ? null : <span className="meta">{repo}</span>}
      </header>
      {error !== null ? (
        <p className="notice preview-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="preview-body" ref={bodyRef}>
        {isLoading ? <p className="loading">Opening…</p> : null}
        {current === null ? null : (
          <OpenFileProvider onOpenFile={handleOpenFile}>
            <Markdown text={current.text} />
          </OpenFileProvider>
        )}
      </div>
    </div>
  );
}
```

`src/renderer/main.tsx` (replace the whole file)
```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { MarkdownPreview } from "./markdown/MarkdownPreview.js";
import { previewTarget } from "./markdown/preview-target.js";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) throw new Error("Missing #root element");
// The preview window loads this same page with ?view=markdown. The app window has no query.
const target = previewTarget(window.location.search);
createRoot(container).render(
  <StrictMode>{target === null ? <App /> : <MarkdownPreview repo={target.repo} path={target.path} />}</StrictMode>,
);
```

`src/renderer/styles.css` (append to the end of the file)
```css
.preview-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--line);
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 14%, transparent), transparent 72%);
}
.preview-path {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-error { padding-top: 8px; color: var(--danger); }
.preview-body { flex: 1; min-height: 0; overflow: auto; padding: 20px 24px 32px; }
.preview-body .md { max-width: 860px; margin: 0 auto; font-size: 14px; line-height: 1.55; }
.preview-body .md p { white-space: normal; }
.preview-body .md h1 { font-size: 22px; }
.preview-body .md h2 { font-size: 18px; }
```

`scripts/markdown-open-check.ts` (modify: add to the import block, then append the test)
```ts
import { previewTarget } from "../src/renderer/markdown/preview-target.ts";
```
```ts
test("the preview page reads its target from the query and nothing else", () => {
  assert.deepEqual(previewTarget("?view=markdown&repo=web&path=.cursor%2Fplans%2Fp.plan.md"), {
    repo: "web",
    path: ".cursor/plans/p.plan.md",
  });
  assert.deepEqual(previewTarget("?view=markdown&repo=.&path=docs%2Fa.md"), { repo: ".", path: "docs/a.md" });
  assert.equal(previewTarget(""), null);
  assert.equal(previewTarget("?repo=web&path=a.md"), null);
  assert.equal(previewTarget("?view=other&repo=web&path=a.md"), null);
  assert.equal(previewTarget("?view=markdown&repo=web"), null);
  assert.equal(previewTarget("?view=markdown&repo=&path=a.md"), null);
  assert.equal(previewTarget("?view=markdown&repo=web&path="), null);
});
```

Run `npm run typecheck && npm run check:markdown`, then `npm start` for the manual checks.

### ✅ Step 7: Update Documentation (always the last step)

Landed: D-21 and the D-14 narrowing in `docs/decisions.md`, the architecture, IPC contract, and README updates, with the workspace-first lookup on `flow:markdown.open`.

See "Documentation Update" below. It is the last step and nothing follows it.

## Edge Cases

- **Partial path while streaming.** A path matches only after `.md` plus a boundary, so `docs/a.m` is text. `docs/a.md` followed by `x` in the next delta first shows a button, then turns back into text when `docs/a.mdx` arrives. Accepted: the button is harmless and the text settles when the message ends.
- **A word that looks like a path** (`e.g.md`, `v1.2.md`) becomes a button. Clicking it shows "No file at that path." in the chat. Accepted.
- **A path with a space** is not matched. A markdown link whose `href` has a space is not a button either. Accepted.
- **A path relative to the workspace folder, not the repo.** Answered (Valentin, 2026-11-07): tried first, then the chat's repo. See "Amendment: workspace-first lookup". `flowFE/docs/a.md` from the `mango` chat opens in a preview on the `flowFE` repo. A path that exists in the workspace but belongs to no repo is refused at once with `not_allowed` and the sentence "That file is outside the workspace's repos." The same relative path inside the chat repo is not tried after that (a `shadow.md` at the workspace root hides `repo/shadow.md`).
- **Absolute path inside the repo** (even through a symlinked repo path such as `/var` and `/private/var`) opens: both sides are `realpath`ed.
- **Symlink to outside the repo, `..` escape, a directory, a `.txt` target behind a `.md` symlink, a file over 1 000 000 bytes, a file with a NUL byte:** each is refused with a fixed sentence, and no path is echoed.
- **Existence is observable:** `not_found` versus `not_allowed` tells a user whether a file outside the repo exists. Accepted: it is their own Mac and their own app.
- **Link inside the preview** is tried from the open file's folder, then from the repo root. `Back` returns through the files opened in this window. A failed link keeps the file already open and shows the sentence in the header area.
- **A second click on any `.md` button** reloads the one preview window (same file included, so it picks up edits) and focuses it, restoring it when minimized. Back history is reset by the reload.
- **Main window closes** (including the macOS red button): the preview closes with it. Clicking the dock icon creates a new main window with no preview.
- **The preview closes first:** `previewSenderId` returns to -1, so a later click creates a new window.
- **The preview calls another command** (a bug or a compromised page): `senderAllowed` returns false and the handler returns `not_allowed` before parsing.
- **Theme:** the preview reads `theme` from `flow:settings.get` once on load. A theme change in the main window shows in the preview after the next open.
- **Mermaid in a previewed file** draws after load, as in chat. It loads from the app's own files, so the CSP is unchanged.
- **`flow:settings.get` returns the workspace folder path to the preview.** The main window already has it. Accepted and listed in the D-21 trade-off.
- **A message in a repo whose folder was removed:** `manager.repoPath` throws `not_ready` or `not_found`, shown in the chat notice.
- **The notice stays** until the next click on a markdown button (the hook clears it at the start of `open`).
- **Placeholders:** none. No open questions remain.

## Testing Checklist

- [x] `npm run typecheck` passes
- [x] `npm run check:markdown` passes: the grammar, the plugin output, the reader (relative, `from`, absolute, `..`, symlink, non-markdown, directory, big, binary, missing), `senderAllowed`, the two command schemas, and the preview target
- [x] `npm run check:plan` still passes (it now runs through the resolver)
- [x] `npm run check:cursor`, `npm run check:github`, and `npm run check:jira` still pass (the `COMMANDS` catalog grew)
- [ ] `npm start`: in a reply, `.cursor/plans/jira_github_button_icons.plan.md` after "Full text: " is a dotted-underline button; clicking opens a second window titled with that path and the plan drawn with tables and code
- [ ] An inline code path (`` `docs/architecture.md` ``) is a button; a path inside a fenced block is plain code
- [ ] An `https://…` link in a reply is still inert styled text
- [ ] A button for a missing file shows "No file at that path." under the thread, and no second window opens
- [ ] In the preview, clicking `[architecture](../../docs/architecture.md)` opens `docs/architecture.md` in the same window, and Back returns to the plan
- [ ] Clicking another `.md` button in the chat reuses and focuses the same preview window; closing the preview and clicking again opens a new one
- [ ] The same buttons work inside a plan card and in the reviewer or architect side thread
- [ ] Closing the main window closes the preview
- [ ] Light, dark, and system themes all show correctly in the preview
- [ ] The existing flows are unchanged: Jira and GitHub panes, **See review**, Cursor open icons, reset, and Stop

## Files to Modify

- ✅ `src/shared/local-markdown.ts` (new)
- ✅ `src/shared/ipc.ts`
- ✅ `src/main/markdown/read-repo-markdown.ts` (new)
- ✅ `src/main/sender-policy.ts` (new)
- ✅ `src/main/ipc.ts`
- ✅ `src/main/chat/session-manager.ts`
- ✅ `src/main/window.ts`
- ✅ `src/main/index.ts`
- ✅ `src/renderer/markdown/local-file-links.ts` (new)
- ✅ `src/renderer/markdown/open-file-context.tsx` (new)
- ✅ `src/renderer/markdown/use-open-markdown.ts` (new)
- ✅ `src/renderer/markdown/preview-target.ts` (new)
- ✅ `src/renderer/markdown/MarkdownPreview.tsx` (new)
- ✅ `src/renderer/markdown/markdown-config.ts`
- ✅ `src/renderer/markdown/Markdown.tsx`
- ✅ `src/renderer/chat/Chat.tsx`
- ✅ `src/renderer/chat/SideThread.tsx`
- ✅ `src/renderer/main.tsx`
- ✅ `src/renderer/styles.css`
- ✅ `scripts/markdown-open-check.ts` (new)
- ✅ `package.json`
- ✅ `docs/decisions.md`
- ✅ `docs/architecture.md`
- ✅ `docs/ipc-contract.md`
- ✅ `README.md`

## Implementation Order

1. Step 1: path grammar and `check:markdown`
2. Step 2: the reader and the sender policy (its last test needs Step 3's channels to type-check, so run the check after Step 3)
3. Step 3: commands, the second window, and the host hook
4. Step 4: the remark plugin, the context, and the button
5. Step 5: open from the chat and the side thread
6. Step 6: the preview page
7. Step 7: Update Documentation (always last)

## Documentation Update

### ✅ Step 7: Update Documentation (always the last step)

Landed: D-21 and the D-14 narrowing in `docs/decisions.md`, the architecture, IPC contract, and README updates, with the workspace-first lookup on `flow:markdown.open`.

**Affected documents**

| Document | What changes | Status |
|----------|--------------|--------|
| `docs/decisions.md` | Add D-21. Narrow D-14's text and "Still open" line to `http(s)` links | done |
| `docs/architecture.md` | Context and module diagrams, module table, a security bullet, the sender bullet, the chat and a new preview bullet in Renderer structure, the folder layout | done |
| `docs/ipc-contract.md` | Two commands in the table, the second sender, and the no-path rule | done |
| `README.md` | `npm run check:markdown` in the check list and a sentence about what it covers | done |

**Edits**

`docs/decisions.md` (modify D-14: the first paragraph's last clause and the "Still open" line)

Before
```markdown
Raw HTML is not enabled, images are dropped, and a link is shown as styled text because the window refuses navigation and has no open-external command.
```
After
```markdown
Raw HTML is not enabled, images are dropped, and an `http(s)` link is shown as styled text because the window refuses navigation and has no open-external command. A link to a local `.md` file is a button that opens the preview window (D-21).
```

Before
```markdown
**Still open:** clickable links need an IPC command that checks `http(s)` and calls `shell.openExternal` in main.
```
After
```markdown
**Still open:** clickable `http(s)` links need an IPC command that checks the URL and calls `shell.openExternal` in main. Local markdown paths are handled by D-21.
```

`docs/decisions.md` (add after D-20, before "## Open questions")
```markdown
### D-21: Local markdown paths in a chat open in a read-only preview window (accepted)

A bare path to a `.md` file in agent text, an inline code span that is exactly such a path, and a markdown link whose target is such a path are drawn as buttons (`markdown/local-file-links.ts`, `Markdown.tsx`, `shared/local-markdown.ts`). A click sends `flow:markdown.open` with `{ repo, path }`. Main resolves the path against `repoPath(repo)`, follows symlinks with `realpath`, and refuses a real path outside that repo, a file that is not a regular `.md` file, a file over 1 000 000 bytes, and a file with a NUL byte (`main/markdown/read-repo-markdown.ts`). On success main opens or reuses one second `BrowserWindow`, with the same lock as the main window, on the same page with `?view=markdown&repo=…&path=…`. The page reads the file through `flow:markdown.read` and draws it with the chat's markdown view. A link inside the file is tried from that file's folder, then from the repo root. The window gets only the text and the repo-relative path. `main/sender-policy.ts` lets that window call `flow:markdown.read` and `flow:settings.get` (for the theme) and nothing else, and it gets no events. No dependency is added.
**Reason:** Valentin, 2026-11-07. Replies point at plan and doc files such as `.cursor/plans/<name>.plan.md`, and the file should open parsed, with diagrams, in its own window, not as raw text in the system editor. The read has to be bounded in main because the path comes from agent text, which is untrusted input (D-1).
**Rejected:** `shell.openPath` (opens the system app, unparsed, and cannot show diagrams); a pane that replaces the chat (the user loses the thread they are reading); letting the preview window call every command (a second page would then hold the key, Jira, and GitHub authority); giving the window an absolute path or a file URL (D-1); reading any file type (a path in agent text could then pull any file into the window); a generic "open any URL" command (D-14 still wants a narrower one); a new dependency for markdown or windows (the existing view is reused).
**Accepted trade-off:** a bare path is matched by a grammar, so a word shaped like `name.md` becomes a button, and a path with a space is not matched. The preview is a snapshot with no file watcher: another click reloads it. `flow:settings.get` hands the preview the workspace folder path, which the main window already has. Whether a file outside the repo exists can be told from `not_found` versus `not_allowed`.
**Still open:** a path relative to the workspace folder (not the repo) is not tried. The live window is checked by hand, not by `npm run check:markdown`.
```

`docs/architecture.md` (Context diagram: add one line after the `Main -->|"cursor --glass or --classic"| CursorApp` line)
```markdown
    Main -->|"read-only .md inside one repo"| RepoMd["Repo markdown files"]
```

`docs/architecture.md` (Main-process modules diagram: add after `Ipc --> CursorOpen["cursor-open.ts: launch Cursor.app"]`)
```markdown
    Ipc --> Markdown["read-repo-markdown.ts: .md read inside one repo"]
    Ipc --> Policy["sender-policy.ts: which window may call which command"]
```

`docs/architecture.md` (Main-process modules table: add after the `cursor-open.ts` row)
```markdown
| `read-repo-markdown.ts` | Resolving a path against one repo's real path, and reading a regular `.md` file of at most 1 000 000 bytes inside it | Import `electron`, return an absolute path, or read a file outside the repo |
| `sender-policy.ts` | The commands the preview window may call (`flow:markdown.read`, `flow:settings.get`) and the rule that the main window may call all | Import `electron` |
```

`docs/architecture.md` (Security boundaries: replace the bullet that begins "Every handler checks that the sender is the app's own window")

Before
```markdown
- Every handler checks that the sender is the app's own window, then parses with the command's Zod `input`, then acts. Events are sent only to that window.
```
After
```markdown
- Every handler checks the sender with `senderAllowed`, then parses with the command's Zod `input`, then acts. The main window may call every command. The markdown preview window may call only `flow:markdown.read` and `flow:settings.get`. Events are sent only to the main window.
```

`docs/architecture.md` (Security boundaries: add after the Cursor.app bullet)
```markdown
- Markdown preview: `flow:markdown.open` and `flow:markdown.read` take `{ repo, path }` from agent text, so the path is untrusted (D-21). Main resolves it against `repoPath(repo)`, follows symlinks with `realpath`, and refuses a real path outside that repo, a file that is not a regular `.md` file, a file over 1 000 000 bytes, and a file with a NUL byte. The window gets the text and a repo-relative path, never an absolute one. The preview is a second `BrowserWindow` with the same lock as the main window (`contextIsolation`, no Node, `sandbox`, `window.open`, navigation, and webviews refused), the same preload, and the same page. It receives no events and may call only the two commands above. It closes when the main window closes.
```

`docs/architecture.md` (Renderer structure, Chat bullet: add this sentence after "Text and finished plans render as markdown through `markdown/Markdown.tsx` (D-14).")
```markdown
 A bare path to a `.md` file, an inline code path, or a link to one is a button (`markdown/local-file-links.ts` turns it into a link, `Markdown` draws it, and `Chat` and `SideThread` provide the open function through `markdown/open-file-context.tsx` and `markdown/use-open-markdown.ts`). A click opens the preview window (D-21). A failure shows one sentence under the thread.
```

`docs/architecture.md` (Renderer structure: add a bullet after the "GitHub Pull requests" bullet)
```markdown
- **Markdown preview** (`markdown/MarkdownPreview.tsx`): the second window. `main.tsx` renders it instead of `App` when the page URL has `view=markdown` (`markdown/preview-target.ts`). It sets the theme from `flow:settings.get`, reads the file with `flow:markdown.read`, and draws it with `Markdown`. A link to another `.md` file is read with `from` set to the open file. Back returns through the files opened in this window. It has no chat state and no event subscription.
```

`docs/architecture.md` (Folder layout: replace the matching lines)

Before
```text
              cursor/       cursor-open.ts
  preload/    index.ts, bridge.ts
  shared/     ipc.ts, jira.ts, github.ts, questions.ts, mention.ts, plan-markdown.ts (exports isCreatePlan only),
```
After
```text
              cursor/       cursor-open.ts
              markdown/     read-repo-markdown.ts
              sender-policy.ts
  preload/    index.ts, bridge.ts
  shared/     ipc.ts, jira.ts, github.ts, questions.ts, mention.ts, local-markdown.ts, plan-markdown.ts (exports isCreatePlan only),
```

Before
```text
              markdown/     Markdown.tsx, markdown-config.ts, MermaidBlock.tsx,
                            mermaid-config.ts, mermaid-render.ts, dark-mode.ts
```
After
```text
              markdown/     Markdown.tsx, markdown-config.ts, MermaidBlock.tsx,
                            mermaid-config.ts, mermaid-render.ts, dark-mode.ts,
                            local-file-links.ts, open-file-context.tsx, use-open-markdown.ts,
                            MarkdownPreview.tsx, preview-target.ts
```

Before
```text
              context-check.ts, cursor-open-check.ts, packaged-sdk-check.mjs, after-pack.cjs
```
After
```text
              context-check.ts, cursor-open-check.ts, markdown-open-check.ts, packaged-sdk-check.mjs, after-pack.cjs
```

`docs/ipc-contract.md` (Rules: add after the bullet that begins "Commands that touch a chat, a question, rules, skills")
```markdown
- Commands are accepted from the main window. The markdown preview window is a second sender and may call only `flow:markdown.read` and `flow:settings.get`; any other command from it returns `not_allowed` before the input is parsed. The preview window receives no events.
```

`docs/ipc-contract.md` (Commands table: add after the `flow:cursor.open` row)
```markdown
| `flow:markdown.open` | `{ repo, path }` | `{}` | `path` is 1 to 1 024 characters with no NUL, as written in the chat: relative to the repo, or absolute. Main resolves it against that repo's real path and opens or focuses the one preview window on the repo-relative path. `not_found` when no such file exists or the repo is unknown, `not_allowed` when the real path is outside the repo or the file is not a regular `.md` file, `invalid_input` when the file is over 1 000 000 bytes. Main window only. The window cannot get a path back |
| `flow:markdown.read` | `{ repo, path, from? }` | `{ text, relativePath }` | Same path rules and errors as `flow:markdown.open`. `from` is the repo-relative path of the file that holds the link; a relative `path` is tried from `from`'s folder first, then from the repo root. `text` is UTF-8; a file with a NUL byte is `not_allowed`. `relativePath` has `/` separators and is never absolute. Callable from the main window and the preview window |
```

`README.md` (check list: add after `npm run check:cursor`)
```bash
npm run check:markdown
```

`README.md` (add after the `check:cursor` sentence that ends "It does not launch Cursor.")
```markdown
`check:markdown` covers which text counts as a path to a markdown file, the remark plugin's output for a bare path, an inline code path, a fence, an https link, and link text, the repo-bounded reader (relative, `from`, absolute, `..`, symlink, non-markdown, directory, size, binary, missing), which window may call which command, the two command schemas, and the preview page's query. It does not open a window; the live preview is checked by hand. `check:plan` now loads the app's `.js` specifiers through `scripts/repos-check-resolve.mjs`.
```

**Not affected**
- `docs/session-and-questions.md`: no change to the chat state machine, runs, or questions. The preview does not touch a session.
- `docs/ai-service.md`: the agent, its tools, and its prompt are unchanged. The prompt is not told about the buttons.
- `docs/phase0-spike.md`: historical, no behavior change.
- `docs/README.md`: no new document is added.

**Open questions**
- None. Answered (Valentin, 2026-11-07): a workspace-relative path is tried first, then the chat's repo (see "Amendment: workspace-first lookup").
