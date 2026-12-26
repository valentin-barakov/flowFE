---
name: ""
overview: ""
todos: []
isProject: false
---

# Move PR reviews to a selectable folder

Source plan: `~/.cursor/plans/move_pr_review_files_465ca46c.plan.md`.

## Overview

A pull request review is saved at `<reviews folder>/<repo>/gh/<number>.md`, outside the repo. The reviews folder defaults to `pr-reviews` next to the repo's main checkout and can be picked on the Pull requests screen. The `pr-review` skill, the card lookup, the agent prompt, and the markdown preview all change to match.

**Out of scope:** migrating old reviews automatically, reviews from hosts other than GitHub, telling runs started from Cursor (outside Mango) about the picked folder, a per-repo folder setting, and clickable chat links for paths that contain a space.

**Also in this plan:** the ClickUp board gets **Testing** and **QA Passed** columns (Step 9). It does not depend on the review folder work. Mango stays read-only and does not change a task's status.

**Also in this plan:** **Edit with AI** for a saved rule or skill, beside **Create with AI** (Steps 10 and 11). It does not depend on the other work. `AGENTS.md`, the private skills of custom agents, and user skills in `~/.cursor` are out of scope.

**Also in this plan:** typing `/` in a message box lists the skills that chat can use, and a `/name` in the sent message points the agent at that skill's file (Steps 12 to 15). Skills only. Tools, plugin (marketplace) skills, Cursor's built-in skills in `~/.cursor/skills-cursor`, and the message box of a builder chat are out of scope. Step 14 needs Step 6 first.

**Implements / relates to:** D-17 (`github.bin`), D-18 (Review button), D-21 (markdown preview), D-24 (ClickUp pane), D-27 (AI builder). Adds D-35, D-36, and D-37, and extends D-27.

**Differences from the source plan**

- The prompt line is added in `sessions.ts`, `agent-chats.ts`, and `agent-prompt.ts`. `chat-session.ts` does not change, because repo chats already take extra lines through `shared` and agent chats build their own prompt.
- **See review** opens the preview on a `../…` path relative to the checkout, not on the absolute path. D-21 rejects giving a window an absolute path. A review file read by the preview comes back in the same form, so Back still works.
- Assumption: **Change** and **Reset** are disabled while the list loads or a review runs. A running review was already told the old folder.

## Pros / Cons

**Pros**

- Reviews no longer sit inside the repo, so no `.gitignore` edit is needed.
- A review made from a worktree survives removing that worktree and shows on the card.
- One folder can hold the reviews of every repo.

**Cons**

- Reviews already in `<repo>/pr-reviews/` stop showing until they are moved.
- Two repos whose main checkouts have the same folder name share one `<repo>` folder when a folder is picked.
- A review run from Cursor, outside Mango, uses the default folder even when another one is picked.
- The preview can now read one folder outside the repo.

## How It Works

Mango saves and reads each review in one place that does not depend on which checkout ran it. `<repo>` is the folder name of the repo's **main checkout** (the original clone, not a linked worktree). `<parent>` is the folder that holds it.

|                | Reviews folder                   | Example                                    |
| -------------- | -------------------------------- | ------------------------------------------ |
| Before         | inside the checkout              | `demo-player/pr-reviews/69.md`             |
| After, default | `<parent>/pr-reviews`            | `Projects/pr-reviews/demo-player/gh/69.md` |
| After, picked  | the picked folder, nothing added | `<picked>/demo-player/gh/69.md`            |

### Flow: run a review

1. The user clicks **Review** on a card. The window sends `review pr <url>`, unchanged.
2. Main builds the prompt. When a folder is picked it adds `Save pull request reviews under <folder>`.
3. The agent follows the `pr-review` skill, finds the main checkout, and writes `<reviews folder>/<repo>/gh/<number>.md`.
4. If no file appears (Plan mode, or the run failed), the pane says so.

### Flow: show and open a review

1. The window asks `flow:github.prs` or `flow:github.reviewReady`.
2. Main finds the checkout whose `origin` matches, works out its review folder, and looks for `<number>.md`. A symlink that leaves that folder is refused.
3. **See review** sends `{ repo, number }`. Main opens the preview on the found file.
4. The preview reads it through `flow:markdown.read`. Main allows a `.md` file inside the repo or inside that repo's review folder, and nothing else.

### Flow: click the saved path in a chat

1. The window sends `flow:markdown.open` with the path.
2. Main looks for the owning repo: first a repo that contains the file, then a repo whose review folder contains it.
3. The preview opens on that repo. Any other outside path is refused as before.

### Flow: change the folder

1. The user clicks **Change** on the Pull requests screen.
2. Main opens the native folder dialog. The window never sends a path.
3. Main stores the folder in `github.bin` and returns the status. The list reloads.
4. **Reset** stores null. A closed dialog changes nothing.

### Flow: ClickUp board

1. The pane asks `flow:clickup.tasks`. Main drops finished tasks, but keeps the ones in `qa passed`.
2. The window puts each task in a column by status name: `testing` in **Testing**, `qa passed` in **QA Passed**, and the rest as before.

**Example:** a task with status `QA Passed` was hidden or sat in **In Progress**. It now shows under **QA Passed**.

### Flow: edit a rule or skill with AI

1. The user opens a saved rule or skill and clicks **Edit with AI**.
2. The window sends `flow:builder.start` with `edit: { name, scope }`. Main checks that the file is there. The window never sends a path.
3. Each message tells the agent which file to read and that its draft replaces the whole file.
4. The draft shows in the preview. Main keeps its name equal to the file's name.
5. **Save** writes over the file, and the form behind the builder shows the new text.

**Example:** open the skill `release-note`, ask "make it shorter", and click **Save**. `.cursor/skills/release-note/SKILL.md` holds the shorter text.

```mermaid
sequenceDiagram
    actor User
    participant R as Renderer
    participant M as Main
    participant A as Agent
    participant D as Disk
    User->>R: Change
    R->>M: flow:github.pickReviewsDir
    M->>User: folder dialog
    M->>D: save reviewsDir in github.bin
    M-->>R: status with reviewsDir
    User->>R: Review
    R->>M: flow:chat.send "review pr {url}"
    M->>A: prompt plus reviews folder line
    A->>D: write {folder}/{repo}/gh/{number}.md
    R->>M: flow:github.reviewReady (every 2 s)
    M->>D: look for the file
    M-->>R: ready and verdict
    User->>R: See review
    R->>M: flow:github.openReview
    M->>M: open preview window on the file
```

**Example:** a worktree of `/Users/valentinbarakov/Projects/demo-player` reviews PR 69 with no folder picked. The file is `/Users/valentinbarakov/Projects/pr-reviews/demo-player/gh/69.md`, and the card for #69 shows **Yes** or **No** and **See review**.

### Flow: use a skill with /

A skill is a folder with a `SKILL.md` file that tells the agent how to do one kind of task.

1. The user types `/` at the start of a word. The window asks `flow:skills.menu` for that chat.
2. Main lists the names and descriptions. It never sends a file path to the window.
3. The user filters by typing, and picks with Enter, Tab, or a click. `/name ` goes into the text.
4. On send, main matches each `/name` to its `SKILL.md` and adds those paths to the prompt. The saved message stays as typed.
5. A `/name` that matches no skill is plain text. If the list cannot be read, the message is sent without the paths.

| Chat             | Skills listed. For a name found twice, the higher place wins                                        |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| Repo or worktree | that checkout, then the workspace folder, then `~/.cursor/skills`                                   |
| Several repos    | every member repo, then the workspace folder, then `~/.cursor/skills`                               |
| Custom agent     | the agent's own skills, then its picked workspace skills, then its picked user skills. Nothing else |
| New chat         | each `@` repo, then the workspace folder, then `~/.cursor/skills`                                   |

```mermaid
sequenceDiagram
    actor User
    participant R as Composer
    participant M as Main
    participant A as Agent
    User->>R: types /
    R->>M: flow:skills.menu {chats}
    M-->>R: names, descriptions, where from
    User->>R: picks and sends
    R->>M: flow:chat.send {repo, text}
    M->>A: prompt with the SKILL.md path, then the text
```

**Example:** in the `api` chat, `/pr-review 69` is saved as typed. The agent's prompt also holds `- /pr-review: /Users/valentinbarakov/.cursor/skills/pr-review/SKILL.md`.

## Current State Analysis

**✅ Exists**

- `src/main/github/pr-review-file.ts`: origin parsing, checkout lookup, verdict reading, and a symlink-safe lookup of `<checkout>/pr-reviews/<n>.md`.
- `src/main/github/github-service.ts`: `reviewFile` and `openMarkdown` callbacks, `prs`, `reviewReady`, `openReview`.
- `src/main/github/github-store.ts`: encrypted `github.bin` with a Zod schema.
- `src/main/markdown/read-repo-markdown.ts`: `.md` reader bounded to one repo, with size, type, and symlink checks.
- `src/main/chat/manager/sessions.ts`: `shared` adds extra prompt lines to repo chats.
- `src/main/ipc.ts`: `pickFolder` wraps the native folder dialog.
- `src/renderer/github/GitHubPrs.tsx`: card list, review polling, "ended without" notice.
- `src/renderer/jira/TicketBoard.tsx`: the three-column board that Jira, ClickUp, and GitHub Projects share.
- `src/main/clickup/clickup-service.ts`: `parseTasksResponse` drops `done` and `closed` status types.
- `src/main/chat/manager/builders.ts` and `src/main/instructions/builder-prompt.ts`: the builder chat that writes a new rule or skill (D-27).
- `src/renderer/instructions/`: the editors, `BuilderPane.tsx`, and **Create with AI**.
- `src/renderer/chat/MentionComposer.tsx`: the `@repo` popup on New chat. An open chat uses a plain textarea in `Chat.tsx`.
- `src/main/instructions/instruction-index.ts`: a folder's skills by name, description, and file.
- `src/main/store/agent-store.ts`: `resolveSkills` for a custom agent, and reading `~/.cursor/skills`.

**❌ Missing Components**

- ✅ `/name` parsing (Step 12). COMPLETED in Step 12.
- ✅ A list of the skills of one chat, and `flow:skills.menu` (Step 13). COMPLETED in Step 13.
- ✅ The referred skill's path in the prompt (Step 14). COMPLETED in Step 14.
- ✅ The `/` popup on New chat and in an open chat (Step 15). COMPLETED in Step 15.

- ✅ The skill writing to the new path (Step 1). COMPLETED in Step 1.
- ✅ A stored reviews folder and `setReviewsDir` (Step 2). COMPLETED in Step 2.
- ✅ `mainCheckoutPath` and `reviewDir` (Step 3). COMPLETED in Step 3.
- ✅ Preview access to the review folder (Step 4). COMPLETED in Step 4.
- ✅ `flow:github.pickReviewsDir` and `flow:github.resetReviewsDir` (Step 5). COMPLETED in Step 5.
- ✅ The prompt line (Step 6). COMPLETED in Step 6.
- ✅ The **Reviews folder** row (Step 7). COMPLETED in Step 7.
- ✅ The **Testing** and **QA Passed** columns on the ClickUp board (Step 9). COMPLETED in Step 9.
- ✅ A builder chat that starts from a saved file (Step 10). COMPLETED in Step 10.
- ✅ The **Edit with AI** button (Step 11). COMPLETED in Step 11.

## Implementation Steps

### ✅ Step 1: Point the review skill at the new path

Landed: `~/.cursor/skills/pr-review/SKILL.md` now saves to `<reviews folder>/<repo>/gh/<number>.md`, takes the folder from the prompt when given, and no longer edits `.gitignore`.

- **Files:** `~/.cursor/skills/pr-review/SKILL.md` (outside this repo, not part of the pull request)
- **Change:** Save outside the repo, take the folder from the prompt when given, and drop the `.gitignore` step.

**Code**

`~/.cursor/skills/pr-review/SKILL.md` (frontmatter, last two lines of `description`)

Before

```yaml
Prints the report in chat and saves it to pr-reviews/<number>.md in the
pull request's repo. Never comments on GitHub or submits a review.
```

After

```yaml
Prints the report in chat and saves it to
<reviews folder>/<repo>/gh/<number>.md, outside the pull request's repo.
Never comments on GitHub or submits a review.
```

`~/.cursor/skills/pr-review/SKILL.md` (section "Hard rules", second bullet)

```markdown
- The only write is the report file named in "Save the report", plus the folders that hold it. Only the parent writes it. Subagents write nothing. Do not stage, commit, checkout, stash, or push. Do not edit any other file.
```

`~/.cursor/skills/pr-review/SKILL.md` (replace all of section "## 7. Save the report", to the end of the file)

````markdown
## 7. Save the report

Write that same markdown to `<reviews folder>/<repo>/gh/<number>.md`.

1. Find the main checkout of the pull request's repo. From inside any checkout or worktree of that repo run:

   ```bash
   git rev-parse --path-format=absolute --git-common-dir
   ```

   When the answer ends in `/.git`, the main checkout is that path without `/.git`. Otherwise (a submodule or a separate git directory) use `git rev-parse --show-toplevel`.

2. `<repo>` is the folder name of the main checkout. `<parent>` is the folder that holds the main checkout.
3. `<reviews folder>` is the folder named in the prompt by the line `Save pull request reviews under <folder>`. With no such line it is `<parent>/pr-reviews`. Add nothing to a named folder except `<repo>/gh/`.
4. `<number>` is the pull request number (`<repo>/gh/69.md` for #69). Create missing folders. Overwrite the file when this PR was reviewed before.

When this machine has no checkout of the pull request's repo: with a named folder, use the GitHub repo name as `<repo>`. With none, print the report, do not save it, and say why.

Do not write the report inside the repo. Do not edit `.gitignore`. Do not stage or commit. The Pull requests card in Mango shows the verdict and **See review** when the file is there.

Reply with the report and the absolute saved path. Do not offer to fix or to post the review.
````

**Verification** (no test runner covers a skill file)

```bash
rg -n 'gitignore|pr-reviews/<number>' ~/.cursor/skills/pr-review/SKILL.md
git -C /Users/valentinbarakov/Projects/flowFE rev-parse --path-format=absolute --git-common-dir
```

The first command prints only the "Do not edit `.gitignore`" line. The second prints `/Users/valentinbarakov/Projects/flowFE/.git`.

### ✅ Step 2: Store the reviews folder

Landed: `github.bin` and GitHub status now carry `reviewsDir` (null by default), and `setReviewsDir` saves an absolute folder or null.

Review fix: the `github-store.ts` header now names the reviews folder.

- **Files:** `src/main/github/github-store.ts`, `src/shared/ipc.ts`, `src/main/github/github-service.ts`, `src/renderer/app/use-setup.ts`, `scripts/github-check.ts`
- **Change:** Keep the picked folder in `github.bin`, return it in the status, and add `setReviewsDir`. The default keeps an existing `github.bin` parsing, so tokens and picked repos survive.

**Code**

`src/main/github/github-store.ts` (modify: `GithubDataSchema` and `EMPTY_DATA`)

```ts
const GithubDataSchema = z.object({
  repoToken: z.string().nullable(),
  repoLogin: z.string().nullable(),
  projectToken: z.string().nullable(),
  projectLogin: z.string().nullable(),
  selectedRepos: z
    .array(z.string().refine(isRepoFullName))
    .max(MAX_SELECTED_REPOS),
  selectedProjects: z.array(ProjectRefSchema).max(MAX_SELECTED_PROJECTS),
  /** The folder picked for saved PR reviews. Null means `pr-reviews` next to each repo. */
  reviewsDir: z.string().nullable().default(null),
});

export type GithubData = z.infer<typeof GithubDataSchema>;

const EMPTY_DATA: GithubData = {
  repoToken: null,
  repoLogin: null,
  projectToken: null,
  projectLogin: null,
  selectedRepos: [],
  selectedProjects: [],
  reviewsDir: null,
};
```

`src/shared/ipc.ts` (modify: `GithubStatusSchema`, after the `projects` object)

```ts
export const GithubStatusSchema = z.object({
  repos: z.object({
    tokenSet: z.boolean(),
    login: z.string().nullable(),
    selected: z.array(RepoFullNameSchema),
  }),
  projects: z.object({
    tokenSet: z.boolean(),
    login: z.string().nullable(),
    selected: z.array(GithubProjectRefSchema),
  }),
  /** The folder picked for saved PR reviews. Null means `pr-reviews` next to each repo. */
  reviewsDir: z.string().nullable(),
});
```

`src/main/github/github-service.ts` (new import, at the top of the import list)

```ts
import path from "node:path";
```

`src/main/github/github-service.ts` (modify: `GithubService` type, after `selectRepos`)

```ts
  /** Saves the folder for PR reviews, or null for the default. Only main calls this with a path. */
  setReviewsDir(input: { dir: string | null }): GithubStatus;
```

`src/main/github/github-service.ts` (modify: `status()`, the returned object)

```ts
function status(): GithubStatus {
  const data = load();
  return {
    repos: {
      tokenSet: data.repoToken !== null,
      login: data.repoLogin,
      selected: [...data.selectedRepos],
    },
    projects: {
      tokenSet: data.projectToken !== null,
      login: data.projectLogin,
      selected: data.selectedProjects.map((project) => ({
        id: project.id,
        title: project.title,
      })),
    },
    reviewsDir: data.reviewsDir,
  };
}
```

`src/main/github/github-service.ts` (new function, after `selectRepos`)

```ts
function setReviewsDir(input: { dir: string | null }): GithubStatus {
  if (input.dir !== null && !path.isAbsolute(input.dir)) {
    throw new GithubError("invalid_input", "Choose a folder.", false);
  }
  save({ ...load(), reviewsDir: input.dir });
  return status();
}
```

`src/main/github/github-service.ts` (modify: the returned object, after `selectRepos,`)

```ts
    setReviewsDir,
```

`src/renderer/app/use-setup.ts` (modify: the failed `flow:github.status` fallback)

```ts
setGithub({
  repos: { tokenSet: false, login: null, selected: [] },
  projects: { tokenSet: false, login: null, selected: [] },
  reviewsDir: null,
});
```

**Tests**

`scripts/github-check.ts` (modify: three existing expected status objects)

In "a repos token is checked before it is kept":

```ts
assert.deepEqual(saved, {
  repos: { tokenSet: true, login: "mona", selected: [] },
  projects: { tokenSet: false, login: null, selected: [] },
  reviewsDir: null,
});
```

In "a bad github.bin reads as empty":

```ts
assert.deepEqual(corrupt.service.status(), {
  repos: { tokenSet: false, login: null, selected: [] },
  projects: { tokenSet: false, login: null, selected: [] },
  reviewsDir: null,
});
```

At the end of "the GitHub commands refuse input":

```ts
const status = {
  repos: { tokenSet: true, login: "mona", selected: ["octo/hello"] },
  projects: { tokenSet: false, login: null, selected: [] },
  reviewsDir: "/tmp/reviews",
};
assert.deepEqual(GithubStatusSchema.parse(status), status);
```

`scripts/github-check.ts` (new test, after "picked repos are checked, capped, kept after a restart")

```ts
test("the reviews folder is kept across restarts and token removal, and an old github.bin still loads", () => {
  const dir = tempDir();
  writeFileSync(
    path.join(dir, "github.bin"),
    box.encryptString(
      JSON.stringify({
        repoToken: REPO_TOKEN,
        repoLogin: "mona",
        projectToken: null,
        projectLogin: null,
        selectedRepos: ["octo/hello"],
        selectedProjects: [],
      }),
    ),
  );
  const old = makeService(dir, notFound);
  assert.equal(old.service.status().repos.tokenSet, true);
  assert.deepEqual(old.service.status().repos.selected, ["octo/hello"]);
  assert.equal(old.service.status().reviewsDir, null);

  assert.throws(
    () => old.service.setReviewsDir({ dir: "relative/folder" }),
    isError("invalid_input"),
  );
  assert.equal(
    old.service.setReviewsDir({ dir: "/tmp/reviews" }).reviewsDir,
    "/tmp/reviews",
  );
  old.service.clearRepoToken();
  assert.equal(
    makeService(dir, notFound).service.status().reviewsDir,
    "/tmp/reviews",
  );
  assert.equal(old.service.setReviewsDir({ dir: null }).reviewsDir, null);
  assert.equal(makeService(dir, notFound).service.status().reviewsDir, null);
});
```

Run: `npm run typecheck && npm run check:github`

### ✅ Step 3: Find the review in the reviews folder

Landed: lookup uses `mainCheckoutPath` and `reviewDir`, cards read `<reviews folder>/<repo>/gh/<number>.md`, and `openMarkdown` receives the found file so `index.ts` can pass a checkout-relative path to the preview.

Review fix: the `hasReview` comment in `src/shared/ipc.ts` now names `<reviews folder>/<repo>/gh/<number>.md`.

- **Files:** `src/main/github/pr-review-file.ts`, `src/main/github/github-service.ts`, `src/main/index.ts`, `scripts/github-check.ts`
- **Change:** Add `mainCheckoutPath` and `reviewDir`, point the lookup at them, and hand the found file to `openMarkdown`. `index.ts` turns it into a path relative to the checkout for the preview.

**Code**

`src/main/github/pr-review-file.ts` (modify: header, imports, constants, and `isSavedReviewPath`; replaces lines 1–13)

```ts
// The saved review for pull request N is <reviews folder>/<repo>/gh/N.md. Main process only.
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/** The default reviews folder's name. It sits next to the repo's main checkout. */
const PR_REVIEW_DIR = "pr-reviews";
/** The folder under `<repo>` that holds reviews of GitHub pull requests. */
const PR_REVIEW_HOST_DIR = "gh";

/** True when `file` is an absolute `gh/<number>.md`. */
export function isSavedReviewPath(file: string, number: number): boolean {
  if (!path.isAbsolute(file)) return false;
  if (!Number.isInteger(number) || number < 1) return false;
  const resolved = path.resolve(file);
  return (
    path.basename(resolved) === `${number}.md` &&
    path.basename(path.dirname(resolved)) === PR_REVIEW_HOST_DIR
  );
}
```

`src/main/github/pr-review-file.ts` (new functions, after `localRepoName`; also delete the old "Absolute path of `pr-reviews/<number>.md`" comment that sits above the `readReviewVerdict` comment)

```ts
/**
 * The real path of the main checkout that `repoPath` belongs to. A linked worktree answers with the
 * original clone. A submodule, or a folder that is not a checkout, answers with itself.
 */
export function mainCheckoutPath(repoPath: string): string {
  const root = realPathOr(repoPath, path.resolve(repoPath));
  const gitDir = gitDirOf(root);
  if (gitDir === null) return root;
  const common = readText(path.join(gitDir, "commondir"));
  const commonDir =
    common === null ? gitDir : path.resolve(gitDir, common.trim());
  if (path.basename(commonDir) !== ".git") return root;
  return realPathOr(path.dirname(commonDir), root);
}

/**
 * The folder that holds the reviews of `repoPath`: `<base>/<repo>/gh`. `selected` is the folder picked
 * on the Pull requests screen, or null for `pr-reviews` next to the main checkout.
 */
export function reviewDir(repoPath: string, selected: string | null): string {
  const main = mainCheckoutPath(repoPath);
  const base = selected ?? path.join(path.dirname(main), PR_REVIEW_DIR);
  return path.join(base, path.basename(main), PR_REVIEW_HOST_DIR);
}
```

`src/main/github/pr-review-file.ts` (replace `existingReviewFile` with this, comment included)

```ts
/**
 * Absolute path of `<number>.md` in the review folder of `repoPath` when it is a regular file there.
 * A symlink that leaves that folder is refused.
 */
export function existingReviewFile(
  repoPath: string,
  number: number,
  selected: string | null,
): string | null {
  if (!Number.isInteger(number) || number < 1) return null;
  const dir = reviewDir(repoPath, selected);
  const file = path.join(dir, `${number}.md`);
  let realDir: string;
  let realFile: string;
  try {
    realDir = realpathSync(dir);
    if (!statSync(file).isFile()) return null;
    realFile = realpathSync(file);
  } catch {
    return null;
  }
  if (path.dirname(realFile) !== realDir) return null;
  if (!isSavedReviewPath(realFile, number)) return null;
  return realFile;
}
```

`src/main/github/pr-review-file.ts` (replace `readGitConfig` and add the two helpers beside `readText`)

```ts
/** `.git` itself, or the folder a linked worktree's `.git` file points to. */
function gitDirOf(repoPath: string): string | null {
  const gitPath = path.join(repoPath, ".git");
  try {
    if (statSync(gitPath).isDirectory()) return gitPath;
    const pointer = readFileSync(gitPath, "utf8").match(/^gitdir:\s*(.+)$/m);
    return pointer === null ? null : path.resolve(repoPath, pointer[1].trim());
  } catch {
    return null;
  }
}

function readGitConfig(repoPath: string): string | null {
  const gitDir = gitDirOf(repoPath);
  if (gitDir === null) return null;
  const own = readText(path.join(gitDir, "config"));
  if (own !== null && own.includes('[remote "origin"]')) return own;
  const common = readText(path.join(gitDir, "commondir"));
  if (common === null) return own;
  return readText(path.join(path.resolve(gitDir, common.trim()), "config"));
}

function realPathOr(target: string, fallback: string): string {
  try {
    return realpathSync(target);
  } catch {
    return fallback;
  }
}
```

`src/main/github/github-service.ts` (modify: the `pr-review-file.js` import)

```ts
import { isSavedReviewPath, readReviewVerdict } from "./pr-review-file.js";
```

`src/main/github/github-service.ts` (modify: `GithubService` comments for `openReview` and `reviewReady`)

```ts
  /** Opens the saved review in the markdown preview. */
  openReview(input: { repo: string; number: number }): Promise<void>;
  /** True when the review is saved in the reviews folder. Reads the disk only, never GitHub. */
  reviewReady(input: { repo: string; number: number }): {
    ready: boolean;
    verdict: "yes" | "no" | null;
  };
```

`src/main/github/github-service.ts` (modify: `GithubOptions`, the `reviewFile` and `openMarkdown` members)

```ts
  /** Absolute path of the saved review, or null when there is none. `reviewsDir` is the picked folder. */
  reviewFile?(repo: string, number: number, reviewsDir: string | null): string | null;
  /** The workspace repo name whose origin is `repo`, or null when the workspace has no such checkout. */
  localRepoName?(repo: string): string | null;
  /**
   * Opens the saved review in the markdown preview.
   * `repo` is the workspace checkout name. `file` is the absolute path `reviewFile` found.
   */
  openMarkdown?(repo: string, file: string): void;
```

`src/main/github/github-service.ts` (modify: the return of `prs`)

```ts
const reviewsDir = load().reviewsDir;
return {
  total: page.total,
  checkout: options.localRepoName?.(input.repo) ?? null,
  prs: page.prs.map((pr) => {
    const file =
      options.reviewFile?.(input.repo, pr.number, reviewsDir) ?? null;
    const mark = reviewMark(file, pr.number);
    return { ...pr, hasReview: mark.hasReview, verdict: mark.verdict };
  }),
};
```

`src/main/github/github-service.ts` (modify: `openReview` and `reviewReady`)

```ts
async function openReview(input: {
  repo: string;
  number: number;
}): Promise<void> {
  if (
    !isRepoFullName(input.repo) ||
    !load().selectedRepos.includes(input.repo)
  ) {
    throw new GithubError(
      "invalid_input",
      "Pick that repository in Setup first.",
      false,
    );
  }
  const file =
    options.reviewFile?.(input.repo, input.number, load().reviewsDir) ?? null;
  const checkout = options.localRepoName?.(input.repo) ?? null;
  if (
    file === null ||
    checkout === null ||
    !savedReview(file, input.number) ||
    options.openMarkdown === undefined
  ) {
    throw new GithubError(
      "not_found",
      "No saved review for that pull request.",
      false,
    );
  }
  try {
    options.openMarkdown(checkout, file);
  } catch {
    throw new GithubError("io_error", "Could not open the review.", true);
  }
}

function reviewReady(input: { repo: string; number: number }): {
  ready: boolean;
  verdict: "yes" | "no" | null;
} {
  if (
    !isRepoFullName(input.repo) ||
    !load().selectedRepos.includes(input.repo)
  ) {
    throw new GithubError(
      "invalid_input",
      "Pick that repository in Setup first.",
      false,
    );
  }
  const file =
    options.reviewFile?.(input.repo, input.number, load().reviewsDir) ?? null;
  const mark = reviewMark(file, input.number);
  return { ready: mark.ready, verdict: mark.verdict };
}
```

`src/main/index.ts` (modify: the `reviewFile` and `openMarkdown` entries of `createGithubService`)

```ts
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
```

**Tests**

`scripts/github-check.ts` (modify: imports)

```ts
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
```

```ts
import {
  existingReviewFile,
  githubFullNameFromRemote,
  localRepoName,
  localRepoPath,
  mainCheckoutPath,
  originFullName,
  readReviewVerdict,
  reviewDir,
} from "../src/main/github/pr-review-file.ts";
```

`scripts/github-check.ts` (modify: the test "a saved pr-reviews/<number>.md is marked on the card and opened")

```ts
test("a saved review is marked on the card and opened", async () => {
  const notes = path.join(tempDir(), "pr-reviews", "hello", "gh", "5.md");
```

Replace the three `assert.deepEqual(opened, [{ repo: "hello", path: "pr-reviews/5.md" }]);` lines in that test with:

```ts
assert.deepEqual(opened, [{ repo: "hello", path: notes }]);
```

`scripts/github-check.ts` (modify: first line of "a card knows its workspace checkout")

```ts
const notes = path.join(tempDir(), "pr-reviews", "hello", "gh", "5.md");
```

`scripts/github-check.ts` (replace the test "the review file is pr-reviews/<number>.md in the checkout whose origin matches")

```ts
test("the review file is <reviews folder>/<repo>/gh/<number>.md for the checkout whose origin matches", () => {
  assert.equal(
    githubFullNameFromRemote("https://github.com/octo/hello.git"),
    "octo/hello",
  );
  assert.equal(
    githubFullNameFromRemote("git@github.com:octo/hello.git"),
    "octo/hello",
  );
  assert.equal(
    githubFullNameFromRemote("ssh://git@github.com/octo/hello.git"),
    "octo/hello",
  );
  assert.equal(
    githubFullNameFromRemote("https://gitlab.com/octo/hello.git"),
    null,
  );

  const root = realpathSync(tempDir());
  const match = path.join(root, "hello");
  const other = path.join(root, "other");
  writeOrigin(match, "https://github.com/octo/hello.git");
  writeOrigin(other, "git@github.com:octo/elsewhere.git");
  assert.equal(originFullName(match), "octo/hello");
  assert.equal(
    localRepoPath("octo/hello", [{ path: other }, { path: match }]),
    match,
  );
  assert.equal(localRepoPath("octo/missing", [{ path: match }]), null);
  assert.equal(
    localRepoName("octo/hello", [
      { name: "other", path: other },
      { name: "hello", path: match },
    ]),
    "hello",
  );
  assert.equal(
    localRepoName("octo/missing", [{ name: "hello", path: match }]),
    null,
  );
  assert.equal(localRepoName("octo/hello", []), null);

  const notes = path.join(root, "pr-reviews", "hello", "gh");
  mkdirSync(notes, { recursive: true });
  const file = path.join(notes, "5.md");
  writeFileSync(file, "# review\n\n## Verdict\n\nYes\n");
  assert.equal(reviewDir(match, null), notes);
  assert.equal(existingReviewFile(match, 5, null), file);
  assert.equal(readReviewVerdict(file), "yes");
  assert.equal(existingReviewFile(match, 6, null), null);
  writeFileSync(file, "# review\n\n## Verdict\n\nMaybe\n");
  assert.equal(readReviewVerdict(file), null);
  writeFileSync(file, `${"note\n".repeat(40)}## Verdict\n\nNo\n`);
  assert.equal(readReviewVerdict(file), null);

  // The old place inside the checkout is no longer read.
  mkdirSync(path.join(match, "pr-reviews"));
  writeFileSync(path.join(match, "pr-reviews", "7.md"), "# old\n");
  assert.equal(existingReviewFile(match, 7, null), null);

  const escaped = path.join(tempDir(), "9.md");
  writeFileSync(escaped, "nope\n");
  symlinkSync(escaped, path.join(notes, "9.md"));
  assert.equal(existingReviewFile(match, 9, null), null);

  const chosen = path.join(realpathSync(tempDir()), "my reviews");
  const chosenNotes = path.join(chosen, "hello", "gh");
  assert.equal(reviewDir(match, chosen), chosenNotes);
  assert.equal(existingReviewFile(match, 5, chosen), null);
  mkdirSync(chosenNotes, { recursive: true });
  writeFileSync(path.join(chosenNotes, "5.md"), "# review\n");
  assert.equal(
    existingReviewFile(match, 5, chosen),
    path.join(chosenNotes, "5.md"),
  );
});

test("a linked worktree uses the main checkout's review folder, and a submodule uses its own", () => {
  const root = realpathSync(tempDir());
  const main = path.join(root, "hello");
  writeOrigin(main, "https://github.com/octo/hello.git");
  const gitDir = path.join(main, ".git", "worktrees", "feat");
  mkdirSync(gitDir, { recursive: true });
  writeFileSync(path.join(gitDir, "commondir"), "../..\n");
  const linked = path.join(realpathSync(tempDir()), "wt-feat");
  mkdirSync(linked);
  writeFileSync(path.join(linked, ".git"), `gitdir: ${gitDir}\n`);

  assert.equal(originFullName(linked), "octo/hello");
  assert.equal(mainCheckoutPath(main), main);
  assert.equal(mainCheckoutPath(linked), main);
  assert.equal(
    reviewDir(linked, null),
    path.join(root, "pr-reviews", "hello", "gh"),
  );

  const sub = path.join(main, "vendor");
  mkdirSync(path.join(main, ".git", "modules", "vendor"), { recursive: true });
  mkdirSync(sub);
  writeFileSync(path.join(sub, ".git"), "gitdir: ../.git/modules/vendor\n");
  assert.equal(mainCheckoutPath(sub), sub);
});
```

`scripts/github-check.ts` (new test, after "a card knows its workspace checkout")

```ts
test("the review lookup gets the picked reviews folder", async () => {
  const seen: (string | null)[] = [];
  const service = createGithubService({
    userDataDir: tempDir(),
    secrets: box,
    fetch: fakeFetch(
      (call) => viewerOr(call, () => ({ status: 200, body: PR_BODY })),
      [],
    ),
    openExternal: async () => {},
    reviewFile: (_repo, _number, reviewsDir) => {
      seen.push(reviewsDir);
      return null;
    },
  });
  await service.saveRepoToken({ token: REPO_TOKEN });
  service.selectRepos({ repos: ["octo/hello"] });
  service.reviewReady({ repo: "octo/hello", number: 5 });
  service.setReviewsDir({ dir: "/tmp/reviews" });
  service.reviewReady({ repo: "octo/hello", number: 5 });
  await service.prs({ repo: "octo/hello" });
  assert.deepEqual(seen, [
    null,
    "/tmp/reviews",
    "/tmp/reviews",
    "/tmp/reviews",
  ]);
});
```

Run: `npm run typecheck && npm run check:github && npm run check:boundaries`

The preview window cannot read the file until Step 4.

### ✅ Step 4: Let the preview and chat links read the review folder

Landed: the markdown reader accepts that repo's review folder, `flow:markdown.read` and `flow:markdown.open` pass it in, and a review path returns as `../…` relative to the checkout.

Review fix: `read-repo-markdown.ts` and `local-markdown.ts` now say a path may sit in the repo or that repo's review folder.

- **Files:** `src/main/markdown/read-repo-markdown.ts`, `src/main/ipc.ts`, `scripts/markdown-open-check.ts`
- **Change:** The reader accepts one extra folder per repo with the same `.md`, size, NUL, and symlink checks. `read-repo-markdown.ts` receives the folder as an argument and does not import `github/`.

**Code**

`src/main/markdown/read-repo-markdown.ts` (modify: `ResolvedMarkdown`)

```ts
export type ResolvedMarkdown = {
  /** Real path of the file. Never leaves main. */
  file: string;
  /** Path from the repo root, with `/` separators. Starts with `..` for a file in the review folder. */
  relativePath: string;
};
```

`src/main/markdown/read-repo-markdown.ts` (new function, before `check`)

```ts
/** The real path of `folder`, or null when it was not given or is missing. */
function realFolder(folder: string | undefined): string | null {
  if (folder === undefined) return null;
  try {
    return realpathSync(folder);
  } catch {
    return null;
  }
}
```

`src/main/markdown/read-repo-markdown.ts` (modify: the start of `check`, up to the `.md` extension test)

```ts
function check(root: string, reviews: string | null, candidate: string): ResolvedMarkdown {
  let real: string;
  try {
    real = realpathSync(candidate);
  } catch {
    throw new MarkdownError("not_found", NOT_FOUND);
  }
  const relative = path.relative(root, real);
  if (!isInside(root, real) && (reviews === null || !isInside(reviews, real))) {
    throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  }
```

`src/main/markdown/read-repo-markdown.ts` (replace `resolveRepoMarkdown`)

```ts
/**
 * The real file for `request` inside `repoPath`, or inside `reviewsDir` when that is given.
 * A candidate that does not exist is skipped. A candidate that exists but is outside both, not a
 * regular `.md` file, or too big is refused at once.
 */
export function resolveRepoMarkdown(
  repoPath: string,
  request: MarkdownRequest,
  reviewsDir?: string,
): ResolvedMarkdown {
  let root: string;
  try {
    root = realpathSync(repoPath);
  } catch {
    throw new MarkdownError("not_found", NOT_FOUND);
  }
  const reviews = realFolder(reviewsDir);
  for (const candidate of candidates(root, request)) {
    try {
      return check(root, reviews, candidate);
    } catch (error) {
      if (error instanceof MarkdownError && error.code === "not_found")
        continue;
      throw error;
    }
  }
  throw new MarkdownError("not_found", NOT_FOUND);
}
```

`src/main/markdown/read-repo-markdown.ts` (modify: `WorkspaceRepo` and `owner`)

```ts
/** `reviews` is the folder that holds this repo's saved PR reviews. It may be outside the repo. */
export type WorkspaceRepo = { name: string; path: string; reviews?: string };
```

```ts
function owner(
  repos: readonly WorkspaceRepo[],
  real: string,
): WorkspaceRepo | null {
  for (const repo of repos) {
    const root = realFolder(repo.path);
    if (root !== null && isInside(root, real)) return repo;
  }
  for (const repo of repos) {
    const reviews = realFolder(repo.reviews);
    if (reviews !== null && isInside(reviews, real)) return repo;
  }
  return null;
}
```

`src/main/markdown/read-repo-markdown.ts` (modify: in `locateWorkspaceMarkdown`, the `resolved` line)

```ts
const resolved = resolveRepoMarkdown(found.path, { path: real }, found.reviews);
```

`src/main/markdown/read-repo-markdown.ts` (replace the first lines of `readRepoMarkdown`)

```ts
export function readRepoMarkdown(
  repoPath: string,
  request: MarkdownRequest,
  reviewsDir?: string,
): { text: string; relativePath: string } {
  const resolved = resolveRepoMarkdown(repoPath, request, reviewsDir);
```

`src/main/ipc.ts` (new import, after the `github-service.js` import)

```ts
import { reviewDir } from "./github/pr-review-file.js";
```

`src/main/ipc.ts` (replace the `flow:markdown.open` and `flow:markdown.read` cases)

```ts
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
      const repoPath = manager.repoPath(body.repo);
      return readRepoMarkdown(
        repoPath,
        { path: body.path, ...(body.from !== undefined ? { from: body.from } : {}) },
        reviewDir(repoPath, github.status().reviewsDir),
      ) as OutputOf<C>;
    }
```

`src/main/ipc.ts` (new function, after `chatOwners`)

```ts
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
```

**Tests**

`scripts/markdown-open-check.ts` (new fixtures, after the last `symlinkSync` call near the top)

```ts
const reviews = path.join(root, "pr-reviews", "repo", "gh");
const otherReviews = path.join(root, "pr-reviews", "other", "gh");
mkdirSync(reviews, { recursive: true });
mkdirSync(otherReviews, { recursive: true });
writeFileSync(path.join(reviews, "69.md"), "# Review\n");
writeFileSync(path.join(reviews, "notes.txt"), "text\n");
writeFileSync(path.join(otherReviews, "1.md"), "# Other review\n");
writeFileSync(path.join(root, "pr-reviews", "loose.md"), "# Loose\n");
symlinkSync(path.join(outside, "secret.md"), path.join(reviews, "70.md"));
```

`scripts/markdown-open-check.ts` (new tests, after "a clicked path outside every repo, missing, or not markdown is refused")

```ts
const notAllowed = (error: unknown): boolean =>
  error instanceof MarkdownError && error.code === "not_allowed";

test("a saved review reads from the review folder, and its relative path reads again", () => {
  const first = readRepoMarkdown(
    repo,
    { path: path.join(reviews, "69.md") },
    reviews,
  );
  assert.deepEqual(first, {
    text: "# Review\n",
    relativePath: "../pr-reviews/repo/gh/69.md",
  });
  assert.equal(
    readRepoMarkdown(repo, { path: first.relativePath }, reviews).text,
    "# Review\n",
  );
});

test("only that repo's review folder opens, with the same file checks", () => {
  for (const target of [
    path.join(otherReviews, "1.md"),
    path.join(root, "pr-reviews", "loose.md"),
    path.join(reviews, "70.md"),
    path.join(reviews, "notes.txt"),
    path.join(outside, "secret.md"),
  ]) {
    assert.throws(
      () => readRepoMarkdown(repo, { path: target }, reviews),
      notAllowed,
      target,
    );
  }
  refused({ path: path.join(reviews, "69.md") }, "not_allowed");
});

test("a review path clicked in a chat opens on the repo that owns that review folder", () => {
  const withFolders = {
    root,
    repos: [
      { name: "repo", path: repo, reviews },
      { name: "other", path: other, reviews: otherReviews },
    ],
  };
  assert.deepEqual(
    locateWorkspaceMarkdown(withFolders, repo, {
      path: path.join(otherReviews, "1.md"),
    }),
    {
      repo: "other",
      relativePath: "../pr-reviews/other/gh/1.md",
    },
  );
  assert.deepEqual(
    locateWorkspaceMarkdown(withFolders, repo, {
      path: "pr-reviews/repo/gh/69.md",
    }),
    {
      repo: "repo",
      relativePath: "../pr-reviews/repo/gh/69.md",
    },
  );
  for (const target of [
    path.join(reviews, "70.md"),
    path.join(root, "pr-reviews", "loose.md"),
  ]) {
    assert.throws(
      () => locateWorkspaceMarkdown(withFolders, repo, { path: target }),
      notAllowed,
      target,
    );
  }
});
```

Run: `npm run typecheck && npm run check:markdown && npm run check:boundaries`

### ✅ Step 5: Add the pick and reset commands

Landed: `flow:github.pickReviewsDir` and `flow:github.resetReviewsDir` take no path; main opens the folder dialog, saves the choice, and returns GitHub status. A closed dialog leaves the status unchanged.

- **Files:** `src/shared/ipc.ts`, `src/main/ipc.ts`, `scripts/github-check.ts`, `scripts/markdown-open-check.ts`
- **Change:** Two commands with no input. Main opens the dialog, so the window never sends a path. The preview window may not call them.

**Code**

`src/shared/ipc.ts` (modify: in `COMMANDS`, after `flow:github.openTokenPage`)

```ts
  "flow:github.pickReviewsDir": { input: None, output: GithubStatusSchema },
  "flow:github.resetReviewsDir": { input: None, output: GithubStatusSchema },
```

`src/main/ipc.ts` (modify: in `run`, after the `flow:github.openTokenPage` case)

```ts
    case "flow:github.pickReviewsDir": {
      const { folder } = await pickFolder(host, "Choose the reviews folder");
      return (folder === null ? github.status() : github.setReviewsDir({ dir: folder })) as OutputOf<C>;
    }
    case "flow:github.resetReviewsDir":
      return github.setReviewsDir({ dir: null }) as OutputOf<C>;
```

`src/main/ipc.ts` (replace `pickFolder`)

```ts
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
```

**Tests**

`scripts/github-check.ts` (modify: inside "the GitHub commands refuse input", before the `status` object)

```ts
for (const channel of [
  "flow:github.pickReviewsDir",
  "flow:github.resetReviewsDir",
] as const) {
  assert.equal(COMMANDS[channel].input.safeParse({}).success, true, channel);
  assert.equal(
    COMMANDS[channel].input.safeParse({ path: "/tmp" }).success,
    false,
    channel,
  );
}
```

`scripts/markdown-open-check.ts` (modify: the refused-channel list in "the main window may call anything")

```ts
  for (const channel of ["flow:markdown.open", "flow:chat.send", "flow:key.set", "flow:jira.issues", "flow:github.prs", "flow:github.pickReviewsDir", "flow:github.resetReviewsDir", "flow:cursor.open", "flow:cursor.openFile"] as const) {
```

Run: `npm run typecheck && npm run check:github && npm run check:markdown`

### ✅ Step 6: Tell the agent the picked folder

Landed: repo, worktree, group, and custom agent chats get `Save pull request reviews under <folder>` when a folder is picked. With no selection every prompt is unchanged. Builder chats get nothing.

- **Files:** `src/main/chat/prompts/prompt.ts`, `src/main/chat/prompts/agent-prompt.ts`, `src/main/chat/manager/types.ts`, `src/main/chat/manager/sessions.ts`, `src/main/chat/manager/agent-chats.ts`, `src/main/index.ts`, `scripts/providers-check.ts`
- **Change:** Repo, worktree, group, and custom agent chats get one extra line when a folder is picked. With no selection every prompt is byte-for-byte unchanged. Builder chats get nothing.

**Code**

`src/main/chat/prompts/prompt.ts` (new function, after `selectSeed`)

```ts
/** Names the folder picked for saved PR reviews. With no selection the prompt is unchanged. */
export function reviewsDirLines(dir: string | null): string[] {
  return dir === null ? [] : [`Save pull request reviews under ${dir}`];
}
```

`src/main/chat/prompts/agent-prompt.ts` (new import, after the `prompt-lines.js` import)

```ts
import { reviewsDirLines } from "./prompt.js";
```

`src/main/chat/prompts/agent-prompt.ts` (modify: `AgentPromptInput`, after `workspaceRoot`)

```ts
  /** The folder picked for saved PR reviews, or null or absent for the default. */
  reviewsDir?: string | null;
```

`src/main/chat/prompts/agent-prompt.ts` (modify: the end of `buildAgentPrompt`)

```ts
  for (const line of reviewsDirLines(input.reviewsDir ?? null)) lines.push(line, "");
  lines.push(...seedLines(input.seed));
  lines.push(input.text);
  return lines.join("\n");
}
```

`src/main/chat/manager/types.ts` (modify: `ManagerOptions`, after `index`)

```ts
  /** The folder picked for saved PR reviews, or null. Read on every send. */
  reviewsDir?: () => string | null;
```

`src/main/chat/manager/sessions.ts` (modify: the `prompt.js` import and the `shared` callback)

```ts
import { groupLines, reviewsDirLines } from "../prompts/prompt.js";
```

```ts
      ...(agent === undefined
        ? {
            shared: () => [
              ...(group === undefined ? [] : groupLines(group)),
              ...sharedBlock(repo.path),
              ...reviewsDirLines(options.reviewsDir?.() ?? null),
            ],
          }
        : { agent }),
```

`src/main/chat/manager/agent-chats.ts` (modify: the `buildAgentPrompt` call in `agentBinding`)

```ts
return buildAgentPrompt({
  agentName: agent.name,
  prompt: agent.prompt,
  skills: agents.resolveSkills(agent, root),
  memoryFile,
  workspaceRoot: root,
  reviewsDir: state.options.reviewsDir?.() ?? null,
  text,
  seed,
});
```

`src/main/index.ts` (modify: the `createSessionManager` options, after `index`)

```ts
    reviewsDir: () => github.status().reviewsDir,
```

**Tests**

`scripts/providers-check.ts` (new import)

```ts
import { buildAgentPrompt } from "../src/main/chat/prompts/agent-prompt.ts";
```

`scripts/providers-check.ts` (new tests, at the end of the file)

```ts
test("a repo chat is told the picked reviews folder, and only when one is picked", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const prompts: string[] = [];
  let reviews: string | null = null;
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    reviewsDir: () => reviews,
    createAgents: () => ({
      ...fakeAgents("cursor", []),
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  try {
    await manager.send("api", "review it");
    await settled(() => manager.state("api").state, "ready");
    reviews = "/tmp/my reviews";
    await manager.send("api", "again");
    await settled(() => manager.state("api").state, "ready");
    assert.deepEqual(prompts, [
      buildPrompt("review it", null),
      buildPrompt("again", null, [
        "Save pull request reviews under /tmp/my reviews",
      ]),
    ]);
  } finally {
    await manager.shutdown();
  }
});

test("a custom agent chat gets the reviews folder line only when one is picked", () => {
  const input = {
    agentName: "A",
    prompt: "",
    skills: [],
    memoryFile: "/m.md",
    workspaceRoot: "/w",
    text: "go",
    seed: null,
  };
  const without = buildAgentPrompt(input);
  assert.equal(buildAgentPrompt({ ...input, reviewsDir: null }), without);
  assert.equal(without.includes("Save pull request reviews"), false);
  assert.ok(
    buildAgentPrompt({ ...input, reviewsDir: "/r" }).includes(
      "\nSave pull request reviews under /r\n\ngo",
    ),
  );
});
```

Run: `npm run typecheck && npm run check:providers && npm run check:agents && npm run check:boundaries`

### ✅ Step 7: Add the Reviews folder row to the Pull requests screen

Landed: the Pull requests screen shows the reviews folder with **Change** and **Reset**, reloads the list after a change, and the notice and **See review** tooltip no longer name `pr-reviews/<number>.md`. `reviewExample` is in `src/shared/github.ts`, and `use-setup.ts` returns `setGithub`.

- **Files:** `src/shared/github.ts`, `src/renderer/github/GitHubPrs.tsx`, `src/renderer/app/AppScreen.tsx`, `src/renderer/app/use-setup.ts`, `src/renderer/styles.css`, `scripts/github-check.ts`
- **Change:** Show the folder with **Change** and **Reset**, reload the list after a change, and update the notice and tooltip.

**Code**

`src/shared/github.ts` (new function, after `shortRepoName`)

```ts
/** A short sample of where a review is saved: `…/<folder>/<repo>/gh/<number>.md`. */
export function reviewExample(
  selected: string | null,
  repoFolder: string,
  number: number,
): string {
  const base =
    selected === null
      ? "pr-reviews"
      : (selected
          .split("/")
          .filter((part) => part !== "")
          .pop() ?? "");
  return `…/${base}/${repoFolder}/gh/${number}.md`;
}
```

`src/renderer/github/GitHubPrs.tsx` (modify: the `github.js` import)

```ts
import {
  ciLabel,
  prsReady,
  relativeTime,
  reviewExample,
  reviewLabel,
  reviewPrompt,
  shortRepoName,
} from "../../shared/github.js";
```

`src/renderer/github/GitHubPrs.tsx` (modify: `GitHubPrsProps`, after `onWatch`)

```ts
/** Picks or resets the reviews folder. A closed dialog returns the status unchanged. */
onReviewsDir: (change: "pick" | "reset") => Promise<Result<GithubStatus>>;
```

`src/renderer/github/GitHubPrs.tsx` (modify: the component signature, then add state after `notice`)

```tsx
export function GitHubPrs({ status, onBack, onSetup, reviewPhase, onReview, onOpenChat, onWatch, onReviewsDir }: GitHubPrsProps) {
```

```tsx
const [changingDir, setChangingDir] = useState(false);
const reviewsDir = status?.reviewsDir ?? null;
```

`src/renderer/github/GitHubPrs.tsx` (new function, after `openReview`)

```tsx
async function changeReviewsDir(change: "pick" | "reset"): Promise<void> {
  setNotice(null);
  setChangingDir(true);
  try {
    const result = await onReviewsDir(change);
    if (!result.ok) {
      setNotice(result.error.message);
      return;
    }
    if (result.value.reviewsDir === reviewsDir) return;
    // Every saved mark and verdict came from the old folder.
    cache.current = {};
    flights.current.clear();
    wasRunning.current.clear();
    setLoads({});
    setSaved(new Set());
    setVerdicts(new Map());
    if (active !== null) await load(active);
  } finally {
    setChangingDir(false);
  }
}
```

`src/renderer/github/GitHubPrs.tsx` (new function, before `body`)

```tsx
function reviewsFolderRow() {
  if (!ready || active === null) return null;
  const checkout = current?.kind === "ready" ? current.checkout : null;
  const folder =
    checkout === null || checkout === "." ? shortRepoName(active) : checkout;
  const number = current?.kind === "ready" ? (current.prs[0]?.number ?? 1) : 1;
  const busy = running.length > 0;
  const locked =
    changingDir || busy || current === undefined || current.kind === "loading";
  const title = busy ? "Wait for the running review to finish" : undefined;
  return (
    <div className="gh-reviews-dir">
      <div className="gh-reviews-text">
        <span className="meta">
          Reviews folder: {reviewsDir ?? "pr-reviews next to each repo"}
        </span>
        <span className="meta">
          Example: {reviewExample(reviewsDir, folder, number)}
        </span>
      </div>
      <button
        type="button"
        className="btn"
        disabled={locked}
        title={title}
        onClick={() => void changeReviewsDir("pick")}
      >
        Change
      </button>
      {reviewsDir !== null ? (
        <button
          type="button"
          className="btn"
          disabled={locked}
          title={title}
          onClick={() => void changeReviewsDir("reset")}
        >
          Reset
        </button>
      ) : null}
    </div>
  );
}
```

`src/renderer/github/GitHubPrs.tsx` (modify: in the returned JSX, between the `tickets-head` div and the `notice` block)

```tsx
{
  reviewsFolderRow();
}
```

`src/renderer/github/GitHubPrs.tsx` (modify: the "ended without" notice)

```tsx
setNotice(
  `The review of #${item.number} ended without gh/${item.number}.md in the reviews folder. The agent cannot save a file in Plan mode.`,
);
```

`src/renderer/github/GitHubPrs.tsx` (modify: the **See review** button `title`)

```tsx
                        title={`Open the saved review for #${pr.number} in the preview`}
```

`src/renderer/app/use-setup.ts` (modify: the returned object, after `github,`)

```ts
    setGithub,
```

`src/renderer/app/AppScreen.tsx` (modify: `githubPrsPane`, after `onWatch`)

```tsx
      onReviewsDir={async (change) => {
        const result =
          change === "pick"
            ? await window.flow.invoke("flow:github.pickReviewsDir", {})
            : await window.flow.invoke("flow:github.resetReviewsDir", {});
        if (result.ok) setup.setGithub(result.value);
        return result;
      }}
```

`src/renderer/styles.css` (new rules, after the `.tickets-notice` rule)

```css
.gh-reviews-dir {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--line);
}
.gh-reviews-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin-right: auto;
  overflow-wrap: anywhere;
}
```

**Tests**

`scripts/github-check.ts` (add `reviewExample` to the `../src/shared/github.ts` import, then add this test after "relative time")

```ts
test("the reviews folder example names the picked folder, or pr-reviews", () => {
  assert.equal(
    reviewExample(null, "demo-player", 69),
    "…/pr-reviews/demo-player/gh/69.md",
  );
  assert.equal(
    reviewExample("/Users/me/my reviews/", "hello", 5),
    "…/my reviews/hello/gh/5.md",
  );
});
```

The check scripts do not render `GitHubPrs`. Verify the row by hand:

```bash
npm run typecheck && npm run check:github && npm run check:boundaries && npm start
```

On Pull requests: the row reads "pr-reviews next to each repo" with no **Reset**. **Change** and then Cancel changes nothing. Picking a folder shows its path and **Reset**, and reloads the list. **Reset** returns to the default.

### ✅ Step 8: Move the old reviews and run every check

Landed: `77.md` and `90.md` are now at `/Users/valentinbarakov/Projects/pr-reviews/public-link-front/gh/`. Empty `/Users/valentinbarakov/Projects/demo-player/pr-reviews/` was removed. The check commands in this step were not run in this batch.

- **Files:** `public-link-front/pr-reviews/77.md`, `public-link-front/pr-reviews/90.md` (outside this repo)
- **Change:** Move the two existing reviews to the new default place, then verify the whole change.

**Code**

```bash
mkdir -p /Users/valentinbarakov/Projects/pr-reviews/public-link-front/gh
mv -n /Users/valentinbarakov/Projects/public-link-front/pr-reviews/77.md \
      /Users/valentinbarakov/Projects/public-link-front/pr-reviews/90.md \
      /Users/valentinbarakov/Projects/pr-reviews/public-link-front/gh/
ls /Users/valentinbarakov/Projects/pr-reviews/public-link-front/gh
```

The last command prints `77.md` and `90.md`.

```bash
cd /Users/valentinbarakov/Projects/flowFE
npm run typecheck && npm run check:boundaries && npm run check:github && npm run check:markdown \
  && npm run check:providers && npm run check:agents && npm run check:repos \
  && npm run check:worktree && npm run check:implement
npm run build
```

Run `npm run dist` only when the packaged `Mango.app` is in use.

### ✅ Step 9: Add Testing and QA Passed columns to the ClickUp board

Landed: ClickUp board has five columns (`CLICKUP_COLUMNS` / `clickupColumn`); `testing` and `qa passed` match by name; a `qa passed` task stays even when ClickUp types it as done. Jira and GitHub Projects still pass `TICKET_COLUMNS` and keep three columns. `TicketBoard` takes `order`. The `.ticket-board` grid uses auto columns with sideways scroll, and stacks below 860 px. Checks were not run. The ClickUp-by-hand status setup and `npm start` verification were not done.

- **Files:** `src/shared/clickup.ts`, `src/main/clickup/clickup-service.ts`, `src/renderer/jira/TicketBoard.tsx`, `src/renderer/jira/JiraTickets.tsx`, `src/renderer/github/GitHubProjects.tsx`, `src/renderer/clickup/ClickUpTasks.tsx`, `src/renderer/styles.css`, `scripts/clickup-check.ts`
- **Change:** The ClickUp board gets five columns: To Do, In Progress, In Review, Testing, QA Passed. A task lands in a new column when its status name is `testing` or `qa passed`, in any letter case. A `qa passed` task stays on the board even when ClickUp types that status as done. The Jira and GitHub boards keep three columns.

**In ClickUp first (by hand, Mango is read-only):** on each list whose tasks show in Mango, add the statuses `testing` and `qa passed` after the review status. Do not make `qa passed` the list's Closed status, because Mango asks ClickUp with `include_closed=false` and would never receive those tasks.

**Code**

`src/shared/clickup.ts` (new import, under the header comment)

```ts
import { TICKET_COLUMNS, ticketColumn, type TicketColumn } from "./jira.js";
```

`src/shared/clickup.ts` (new, at the end of the file)

```ts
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
```

`src/main/clickup/clickup-service.ts` (modify: the `clickup.js` import, add one name)

```ts
  clickupColumn,
```

`src/main/clickup/clickup-service.ts` (modify: the comment above `parseTasksResponse`)

```ts
/**
 * Reads a task-list response. A row that does not parse, whose id is odd, or whose status
 * type is done or closed is skipped, except a `qa passed` task. `lastPage` falls back to
 * "fewer than a full page".
 */
```

`src/main/clickup/clickup-service.ts` (modify: the loop in `parseTasksResponse`)

```ts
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
```

`src/renderer/jira/TicketBoard.tsx` (replace the whole file)

```tsx
import type { ReactNode } from "react";

/** One column per entry of `order`, and the Load more button. The caller loads the rows and draws each card. */
export function TicketBoard<T, C extends string>({
  order,
  columns,
  renderCard,
  next,
  loadingMore,
  onLoadMore,
}: {
  order: readonly { id: C; label: string }[];
  columns: Record<C, T[]>;
  renderCard: (item: T) => ReactNode;
  next: string | null;
  loadingMore: boolean;
  onLoadMore: (page: string) => void;
}) {
  return (
    <>
      <div className="ticket-board">
        {order.map((column) => (
          <section
            key={column.id}
            className="ticket-column"
            aria-label={column.label}
          >
            <h3>
              {column.label}
              <span className="ticket-count">{columns[column.id].length}</span>
            </h3>
            {columns[column.id].length === 0 ? (
              <p className="ticket-column-empty">None</p>
            ) : (
              <ul className="ticket-list">
                {columns[column.id].map((item) => renderCard(item))}
              </ul>
            )}
          </section>
        ))}
      </div>
      {next !== null ? (
        <p className="actions">
          <button
            type="button"
            className="btn"
            disabled={loadingMore}
            onClick={() => onLoadMore(next)}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </p>
      ) : null}
    </>
  );
}
```

`src/renderer/jira/JiraTickets.tsx` (modify: the `shared/jira.js` import, add one name)

```tsx
  TICKET_COLUMNS,
```

`src/renderer/jira/JiraTickets.tsx` (modify: the `TicketBoard` element, add as its first prop)

```tsx
order = { TICKET_COLUMNS };
```

`src/renderer/github/GitHubProjects.tsx` (modify: the `jira.js` import)

```tsx
import { TICKET_COLUMNS, type TicketColumn } from "../../shared/jira.js";
```

`src/renderer/github/GitHubProjects.tsx` (modify: the `TicketBoard` element, add as its first prop)

```tsx
order = { TICKET_COLUMNS };
```

`src/renderer/clickup/ClickUpTasks.tsx` (modify: the `clickup.js` import, and delete the `jira.js` import line)

```tsx
import {
  CLICKUP_COLUMNS,
  clickupColumn,
  clickupReady,
  clickupTaskUrlFor,
  workspaceLabel,
  type ClickupColumn,
} from "../../shared/clickup.js";
```

`src/renderer/clickup/ClickUpTasks.tsx` (modify: in `tasksBody`, from `const columns` through the `columns={columns}` prop)

```tsx
    const columns: Record<ClickupColumn, ClickupTask[]> = {
      todo: [],
      progress: [],
      review: [],
      testing: [],
      qaPassed: [],
    };
    for (const task of load.tasks) {
      columns[clickupColumn(task.status, task.statusCategory)].push(task);
    }
    return (
      <TicketBoard
        order={CLICKUP_COLUMNS}
        columns={columns}
```

`src/renderer/styles.css` (replace the `.ticket-board` rule)

```css
.ticket-board {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(180px, 1fr);
  gap: 12px;
  align-items: start;
  overflow-x: auto;
}
```

`src/renderer/styles.css` (replace the `.ticket-board` rule inside `@media (max-width: 860px)`)

```css
.ticket-board {
  grid-auto-flow: row;
  grid-auto-columns: auto;
  grid-template-columns: 1fr;
}
```

**Tests**

`scripts/clickup-check.ts` (modify: the `../src/shared/clickup.ts` import, add two names)

```ts
  CLICKUP_COLUMNS,
  clickupColumn,
```

`scripts/clickup-check.ts` (new tests, after "a status type maps to a category and a column")

```ts
test("testing and qa passed have their own ClickUp columns", () => {
  assert.deepEqual(
    CLICKUP_COLUMNS.map((column) => column.label),
    ["To Do", "In Progress", "In Review", "Testing", "QA Passed"],
  );
  assert.equal(clickupColumn("testing", "In Progress"), "testing");
  assert.equal(clickupColumn("Testing", "In Progress"), "testing");
  assert.equal(clickupColumn("QA Passed", "In Progress"), "qaPassed");
  assert.equal(clickupColumn("code review", "In Progress"), "review");
  assert.equal(clickupColumn("to do", "To Do"), "todo");
  assert.equal(clickupColumn("in progress", "In Progress"), "progress");
});

test("a done task is kept only when its status is qa passed", () => {
  const rows = [
    {
      id: "86abd1",
      name: "Verified",
      status: { status: "qa passed", type: "done" },
    },
    { id: "86abd2", name: "Shipped", status: { status: "done", type: "done" } },
  ];
  assert.deepEqual(
    parseTasksResponse({ tasks: rows })?.tasks.map((task) => task.id),
    ["86abd1"],
  );
});
```

Run: `npm run typecheck && npm run check:clickup && npm run check:jira && npm run check:github && npm run check:boundaries && npm run build`

Then `npm start`: ClickUp shows five columns, and Jira and GitHub Projects show three. Narrow the window: the ClickUp board scrolls sideways, and below 860 px the columns stack.

### ✅ Step 10: Let a builder chat change a saved rule or skill

Landed: `flow:builder.start` takes optional `edit: { name, scope }`. Main builds the path, refuses a missing file with `not_found`, names the file in the prompt, and keeps the draft name equal to the file. Wiring follows D-34 (`deps.resolve`, no `ctx.fn`). This step does not write the file. Step 11 or the save path must keep extra front-matter lines for Edit with AI. Checks were not run.

- **Files:** `src/shared/instruction-draft.ts`, `src/shared/ipc.ts`, `src/main/ipc.ts`, `src/main/chat/manager/types.ts`, `src/main/chat/manager/builders.ts`, `src/main/instructions/builder-prompt.ts`, `scripts/instruction-builder-check.ts`
- **Change:** `flow:builder.start` takes an optional `edit: { name, scope }`. Main builds the file path itself, refuses a file that is not there, tells the agent to read it first, and keeps the draft's name equal to the file's name. With no `edit` the builder works as before.

**Code**

`src/shared/instruction-draft.ts` (new type, after `InstructionScope`)

```ts
/** A saved skill or rule that a builder chat changes. */
export type InstructionTarget = { name: string; scope: InstructionScope };
```

`src/shared/ipc.ts` (replace the `flow:builder.start` entry)

```ts
  "flow:builder.start": {
    input: z
      .object({
        repo: RepoNameSchema,
        kind: InstructionKindSchema,
        edit: z.object({ name: NameSchema, scope: InstructionScopeSchema }).strict().optional(),
      })
      .strict(),
    output: z.object({ name: BuilderNameSchema }),
  },
```

`src/main/ipc.ts` (modify: the `flow:builder.start` case)

```ts
    case "flow:builder.start": {
      const body = input as InputOf<"flow:builder.start">;
      return manager.startBuilder(body.repo, body.kind, body.edit) as OutputOf<C>;
    }
```

`src/main/chat/manager/types.ts` (modify: add `type InstructionTarget` to the `instruction-draft.js` import)

```ts
  type InstructionTarget,
```

`src/main/chat/manager/types.ts` (replace `startBuilder` in `SessionManager`, comment included)

```ts
  /**
   * Opens a builder chat for one repo. It has no row and is gone when it is discarded or the app closes.
   * With `edit` it changes that saved file, and `not_found` means the file is not there.
   */
  startBuilder(repo: string, kind: InstructionKind, edit?: InstructionTarget): { name: string };
```

`src/main/chat/manager/types.ts` (replace `BuilderRecord`)

```ts
/** A builder chat is not a repo. It works for one repo folder and lives until the editor closes it. */
export type BuilderRecord = {
  repoPath: string;
  root: string;
  kind: InstructionKind;
  /** The saved file this builder changes, or null when it writes a new one. */
  edit: InstructionTarget | null;
  /** null means the app model. */ model: string | null;
};
```

`src/main/chat/manager/builders.ts` (modify: the imports above `session-error.js`)

```ts
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  draftFile,
  isBuilderId,
  type InstructionDraft,
  type InstructionKind,
  type InstructionTarget,
} from "../../../shared/instruction-draft.js";
```

`src/main/chat/manager/builders.ts` (modify: `startBuilder` in `BuildersApi`)

```ts
  startBuilder(repo: string, kind: InstructionKind, edit?: InstructionTarget): { name: string };
```

`src/main/chat/manager/builders.ts` (new function, before `createBuilders`)

```ts
/** The absolute path of the saved file an edit builder changes. */
function savedFile(
  kind: InstructionKind,
  edit: InstructionTarget,
  repoPath: string,
  root: string,
): string {
  return path.join(
    edit.scope === "workspace" ? root : repoPath,
    draftFile({ kind, name: edit.name }),
  );
}
```

`src/main/chat/manager/builders.ts` (replace `builderBinding` and `publishDraft`)

```ts
function builderBinding(name: string, record: BuilderRecord): AgentBinding {
  return {
    chatId: name,
    mode: "agent",
    prompt: (text, seed) =>
      buildBuilderPrompt({
        kind: record.kind,
        repoPath: record.repoPath,
        workspaceRoot: record.root,
        edit:
          record.edit === null
            ? null
            : {
                name: record.edit.name,
                file: savedFile(
                  record.kind,
                  record.edit,
                  record.repoPath,
                  record.root,
                ),
              },
        text,
        seed,
      }),
    model: () => record.model,
  };
}

function publishDraft(name: string, draft: InstructionDraft): void {
  const record = builders.get(name);
  if (record === undefined) return; // discarded while the tool ran
  // An edit saves back to the file it opened, whatever name the agent passed.
  const named =
    record.edit === null ? draft : { ...draft, name: record.edit.name };
  emit({ type: "builder.draft", repo: name, draft: named });
}
```

`src/main/chat/manager/builders.ts` (modify: the signature of `startBuilder`, and its lines from `const target` to the end)

```ts
  function startBuilder(repo: string, kind: InstructionKind, edit?: InstructionTarget): { name: string } {
```

```ts
    const target = resolve.resolve(repo);
    const root = resolve.workspaceRoot();
    if (edit !== undefined && !existsSync(savedFile(kind, edit, target.path, root))) {
      throw new SessionError("not_found", `That ${kind} is missing`, false);
    }
    const name = freshBuilderId();
    builders.set(name, {
      repoPath: target.path,
      root,
      kind,
      edit: edit ?? null,
      model: null,
    });
    return { name };
  }
```

`src/main/instructions/builder-prompt.ts` (modify: `BuilderPromptInput`, after `workspaceRoot`)

```ts
  /** The saved file to change, or null or absent when the builder writes a new one. */
  edit?: { name: string; file: string } | null;
```

`src/main/instructions/builder-prompt.ts` (new function, before `buildBuilderPrompt`)

```ts
function editLines(
  noun: string,
  edit: { name: string; file: string },
): string[] {
  return [
    `You are changing a saved ${noun}, not writing a new one. Its file is ${edit.file}.`,
    "Read that file before anything else. Your draft replaces the whole file, so keep every line the user did not ask you to change.",
    `Keep the name ${edit.name}.`,
  ];
}
```

`src/main/instructions/builder-prompt.ts` (modify: the first entries of `lines` in `buildBuilderPrompt`)

```ts
    `You help the user write one Cursor ${noun} for their project. You work with read-only tools.`,
    where,
    ...(input.edit ? editLines(noun, input.edit) : []),
    "",
```

**Tests**

`scripts/instruction-builder-check.ts` (new tests, at the end of the file)

```ts
test("builder.start takes an optional file to edit, and the prompt names it only then", () => {
  const input = COMMANDS["flow:builder.start"].input;
  const edit = { name: "release-note", scope: "repo" };
  assert.equal(
    input.safeParse({ repo: "api", kind: "skill", edit }).success,
    true,
  );
  assert.equal(
    input.safeParse({
      repo: "api",
      kind: "skill",
      edit: { ...edit, name: "../x" },
    }).success,
    false,
  );
  assert.equal(
    input.safeParse({
      repo: "api",
      kind: "skill",
      edit: { ...edit, scope: "user" },
    }).success,
    false,
  );
  assert.equal(
    input.safeParse({
      repo: "api",
      kind: "skill",
      edit: { ...edit, path: "/tmp" },
    }).success,
    false,
  );

  const base = {
    kind: "skill" as const,
    repoPath: "/w/api",
    workspaceRoot: "/w",
    text: "x",
    seed: null,
  };
  assert.equal(
    buildBuilderPrompt({ ...base, edit: null }),
    buildBuilderPrompt(base),
  );
  const prompt = buildBuilderPrompt({
    ...base,
    edit: {
      name: "release-note",
      file: "/w/api/.cursor/skills/release-note/SKILL.md",
    },
  });
  assert.match(prompt, /changing a saved skill/);
  assert.match(prompt, /\/w\/api\/\.cursor\/skills\/release-note\/SKILL\.md/);
});

test("an edit builder needs a saved file, points the agent at it, and keeps its name", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const prompts: string[] = [];
  const events: FlowEvent[] = [];
  const { manager } = managerFor(box, seen, prompts, events);
  const missing = (error: unknown): boolean =>
    error instanceof SessionError && error.code === "not_found";
  try {
    assert.throws(
      () =>
        manager.startBuilder("api", "skill", {
          name: "release-note",
          scope: "repo",
        }),
      missing,
    );
    createRulesSkills().writeSkill(box.root, {
      name: "release-note",
      description: "d",
      body: "b",
    });
    assert.throws(
      () =>
        manager.startBuilder("api", "skill", {
          name: "release-note",
          scope: "repo",
        }),
      missing,
    );
    const { name } = manager.startBuilder("api", "skill", {
      name: "release-note",
      scope: "workspace",
    });
    await manager.send(name, "make it shorter");
    assert.ok(
      (prompts[0] ?? "").includes(
        path.join(box.root, ".cursor", "skills", "release-note", "SKILL.md"),
      ),
    );
    seen.at(-1)?.propose?.({
      kind: "skill",
      name: "renamed",
      description: "d2",
      body: "b2",
    });
    const drafted = events.find((event) => event.type === "builder.draft");
    assert.equal(
      drafted?.type === "builder.draft" ? drafted.draft.name : null,
      "release-note",
    );
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

Run: `npm run typecheck && npm run check:builder && npm run check:boundaries`

### ✅ Step 11: Add Edit with AI to the rules and skills editors

Landed: **Edit with AI** sits beside **Delete**, disabled while the form is dirty. The builder names the file and hides the scope switch. After Save, the form behind it shows the new text. Edit with AI Save sends `preserveFrontMatter: true`; main copies extra front-matter lines from the saved file (keys other than the editor fields) onto the rewritten file. The manual editor and Create with AI still drop those lines. Checks were not run.

Review fix: `scripts/phase2-files-check.mjs` and `scripts/instruction-builder-check.ts` write a skill and a rule with `disable-model-invocation`, keep it when `preserveFrontMatter` is true, and drop it when false.

- **Files:** `src/renderer/instructions/builder-api.ts`, `src/renderer/app/use-chat.ts`, `src/renderer/instructions/use-builder-session.ts`, `src/renderer/instructions/BuilderPane.tsx`, `src/renderer/instructions/SkillsEditor.tsx`, `src/renderer/instructions/RulesEditor.tsx`
- **Change:** An open rule or skill gets an **Edit with AI** button beside **Delete**. It is disabled while the form has unsaved changes. The builder screen names the file, hides the scope switch, and after **Save** the form behind it shows the new text.

**Code**

`src/renderer/instructions/builder-api.ts` (modify: the type import and `start`)

```ts
import type {
  InstructionDraft,
  InstructionKind,
  InstructionTarget,
} from "../../shared/instruction-draft.js";
```

```ts
  /** With `edit` the builder changes that saved file. */
  start(repo: string, kind: InstructionKind, edit?: InstructionTarget): Promise<{ name: string } | { error: string }>;
```

`src/renderer/app/use-chat.ts` (modify: add `InstructionTarget` to the type import from `shared/instruction-draft.js`, and replace `startBuilder`)

```ts
/** Opens an AI builder chat for one repo. Resolves to its id, or to an error text. */
async function startBuilder(
  repo: string,
  kind: InstructionKind,
  edit?: InstructionTarget,
): Promise<{ name: string } | { error: string }> {
  const started = await window.flow.invoke("flow:builder.start", {
    repo,
    kind,
    ...(edit === undefined ? {} : { edit }),
  });
  if (!started.ok) return { error: started.error.message };
  dispatch({ type: "open-builder", name: started.value.name });
  return { name: started.value.name };
}
```

`src/renderer/instructions/use-builder-session.ts` (modify: new state after `savedKey`, then replace `begin`)

```ts
const [editing, setEditing] = useState<string | null>(null);
```

```ts
/** Pass a saved file's name to change it. Leave it out to write a new one. */
async function begin(edit?: string): Promise<void> {
  if (live.current !== null || starting.current) return;
  starting.current = true;
  setError(null);
  try {
    const started = await apiRef.current.start(
      repo,
      kind,
      edit === undefined ? undefined : { name: edit, scope },
    );
    if ("error" in started) {
      setError(started.error);
      return;
    }
    if (!mounted.current) {
      void apiRef.current.discard(started.name);
      return;
    }
    live.current = started.name;
    setSavedKey(null);
    setEditing(edit ?? null);
    setName(started.name);
  } finally {
    starting.current = false;
  }
}
```

`src/renderer/instructions/use-builder-session.ts` (modify: the returned object, after `name,`)

```ts
    editing,
```

`src/renderer/instructions/BuilderPane.tsx` (new constant, after `EXAMPLES`)

```tsx
const EDIT_EXAMPLES: readonly string[] = [
  "Make it shorter and keep every requirement",
  "Rewrite the description so the agent picks it at the right time",
];
```

`src/renderer/instructions/BuilderPane.tsx` (modify: `BuilderPaneProps`, after `kind`)

```tsx
/** The saved file this builder changes, or null when it writes a new one. */
editing: string | null;
```

`src/renderer/instructions/BuilderPane.tsx` (modify: after `const noun`)

```tsx
const editing = props.editing;
```

`src/renderer/instructions/BuilderPane.tsx` (modify: the chat `section` tag and its `h2`)

```tsx
      <section className="builder-chat" aria-label={editing === null ? `New ${noun} chat` : `Edit ${noun} chat`}>
        <div className="builder-head">
          <h2>{editing === null ? `New ${noun} with AI` : `Edit ${editing} with AI`}</h2>
```

`src/renderer/instructions/BuilderPane.tsx` (modify: the `builder-examples` block)

```tsx
<div className="builder-examples">
  <p className="meta">
    {editing === null
      ? `Say what the ${noun} should do. For example:`
      : `Say what to change in ${editing}. For example:`}
  </p>
  {(editing === null ? EXAMPLES[kind] : EDIT_EXAMPLES).map((example) => (
    <button
      key={example}
      type="button"
      className="btn"
      onClick={() => void send(example)}
    >
      {example}
    </button>
  ))}
</div>
```

`src/renderer/instructions/BuilderPane.tsx` (modify: the `placeholder` of the textarea)

```tsx
            placeholder={editing === null ? `Describe the ${noun}` : "Describe the change"}
```

`src/renderer/instructions/SkillsEditor.tsx` (modify: in `saveProposal`, after `builder.markSaved(proposal, scope);`)

```tsx
// The form behind the builder shows this file. Without this, its next Save puts the old text back.
if (builder.editing !== null)
  adopt(toDraft(result.value), result.value.name, false);
```

`src/renderer/instructions/SkillsEditor.tsx` (replace `editManually`)

```tsx
async function editManually(proposal: InstructionDraft): Promise<void> {
  if (proposal.kind !== "skill") return;
  const editing = builder.editing !== null;
  await builder.end();
  const next: Draft = {
    name: proposal.name,
    description: proposal.description,
    body: proposal.body,
  };
  if (editing) {
    // The file stays selected and its saved text stays the baseline.
    setDraft(next);
    setError(null);
    setStatus(null);
    return;
  }
  token.current += 1;
  adopt(next, null, true);
  setBaseline(JSON.stringify(EMPTY)); // the form starts dirty, so Save is enabled
}
```

`src/renderer/instructions/SkillsEditor.tsx` (modify: the `BuilderPane` element, replace `showScope={showScope}` and add `editing`)

```tsx
        editing={builder.editing}
        showScope={showScope && builder.editing === null}
```

`src/renderer/instructions/SkillsEditor.tsx` (modify: the form's `actions`, replace the `Delete` condition block)

```tsx
{
  selected !== null && !creating ? (
    <>
      <button
        type="button"
        className="btn"
        disabled={busy || dirty}
        title={dirty ? "Save your changes first" : undefined}
        onClick={() => void builder.begin(selected)}
      >
        Edit with AI
      </button>
      <button
        type="button"
        className="btn danger"
        disabled={busy}
        onClick={() => setConfirming(true)}
      >
        Delete
      </button>
    </>
  ) : null;
}
```

`src/renderer/instructions/RulesEditor.tsx` (modify: in `saveProposal`, after `builder.markSaved(proposal, scope);`)

```tsx
// The form behind the builder shows this file. Without this, its next Save puts the old text back.
if (builder.editing !== null)
  adopt(toDraft(result.value), result.value.name, false);
```

`src/renderer/instructions/RulesEditor.tsx` (replace `editManually`)

```tsx
async function editManually(proposal: InstructionDraft): Promise<void> {
  if (proposal.kind !== "rule") return;
  const editing = builder.editing !== null;
  await builder.end();
  const next: Draft = {
    name: proposal.name,
    description: proposal.description,
    alwaysApply: proposal.alwaysApply,
    globs: proposal.globs,
    body: proposal.body,
  };
  if (editing) {
    // The file stays selected and its saved text stays the baseline.
    setDraft(next);
    setError(null);
    setStatus(null);
    return;
  }
  token.current += 1;
  adopt(next, null, true);
  setBaseline(JSON.stringify(EMPTY));
}
```

`src/renderer/instructions/RulesEditor.tsx` (modify: the `BuilderPane` element, replace `showScope={showScope}` and add `editing`)

```tsx
        editing={builder.editing}
        showScope={showScope && builder.editing === null}
```

`src/renderer/instructions/RulesEditor.tsx` (modify: the form's `actions`, replace the `Delete` condition block)

```tsx
{
  selected !== null && !creating ? (
    <>
      <button
        type="button"
        className="btn"
        disabled={busy || dirty}
        title={dirty ? "Save your changes first" : undefined}
        onClick={() => void builder.begin(selected)}
      >
        Edit with AI
      </button>
      <button
        type="button"
        className="btn danger"
        disabled={busy}
        onClick={() => setConfirming(true)}
      >
        Delete
      </button>
    </>
  ) : null;
}
```

**Tests**

The check scripts do not render the editors. Run them, then verify by hand:

```bash
npm run typecheck && npm run check:builder && npm run check:boundaries && npm run build && npm start
```

On Rules and skills, for one rule and one skill: open it, click **Edit with AI**, ask for a change, and **Save**. **Close** shows the new text in the form. Repeat with **Edit manually**: the same file is still selected and **Save** is enabled. Type in the form without saving: **Edit with AI** is disabled. **Create with AI** still opens an empty builder with the scope switch.

### ✅ Step 12: Parse `/name`

Landed: `src/shared/skill-command.ts` has `findSkillRefs`, `skillQuery`, `filterSkills`, and `SkillMenuItemSchema`. `scripts/mention-check.ts` covers those functions. Checks were not run.

- **Files:** `src/shared/skill-command.ts` (new), `scripts/mention-check.ts`
- **Change:** Pure functions for the composer and main, and the shape of one menu row.

**Code**

`src/shared/skill-command.ts` (new file)

```ts
// Pure /skill parsing. No I/O. The composer, main, and scripts/mention-check.ts use this.
import { z } from "zod";

// A reference starts a word, so `src/main` and `https://…` are not one. It may end a sentence.
const REF = /(?<=^|\s)\/([a-z0-9][a-z0-9_-]{0,63})(?=$|\s|[.,;:!?)](?:\s|$))/g;
const OPEN_QUERY = /(^|\s)\/([a-z0-9_-]*)$/i;

/** One row of the `/` menu. It carries no file path. */
export const SkillMenuItemSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** A repo name, "repo", "workspace", "yours", or "agent". */
  from: z.string(),
});
export type SkillMenuItem = z.infer<typeof SkillMenuItemSchema>;

/** The names the text refers to with `/`, each once, in the order written. */
export function findSkillRefs(text: string): string[] {
  return [...new Set([...text.matchAll(REF)].map((match) => match[1] ?? ""))];
}

export function skillQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const before = text.slice(0, Math.max(0, caret));
  const match = OPEN_QUERY.exec(before);
  if (match === null) return null;
  const query = match[2] ?? "";
  return { start: before.length - query.length - 1, query };
}

/** Names that start with the query first, then names that only contain it. */
export function filterSkills<T extends { name: string }>(
  skills: readonly T[],
  query: string,
): T[] {
  const needle = query.toLowerCase();
  const starts = skills.filter((skill) => skill.name.startsWith(needle));
  const holds = skills.filter(
    (skill) => !skill.name.startsWith(needle) && skill.name.includes(needle),
  );
  return [...starts, ...holds];
}
```

**Tests**

`scripts/mention-check.ts` (new import, after the `mention.ts` import)

```ts
import {
  filterSkills,
  findSkillRefs,
  skillQuery,
} from "../src/shared/skill-command.ts";
```

`scripts/mention-check.ts` (new tests, at the end of the file)

```ts
test("a skill reference starts a word, and a path or a URL is not one", () => {
  assert.deepEqual(findSkillRefs("/pr-review 69"), ["pr-review"]);
  assert.deepEqual(
    findSkillRefs("run /ship, then /pr-review. Then /ship again"),
    ["ship", "pr-review"],
  );
  assert.deepEqual(findSkillRefs("see src/main and /usr/bin and /a.md"), []);
  assert.deepEqual(
    findSkillRefs("review pr https://github.com/o/r/pull/1"),
    [],
  );
});

test("the open skill query follows the caret", () => {
  assert.deepEqual(skillQuery("/", 1), { start: 0, query: "" });
  assert.deepEqual(skillQuery("@api /pr", 8), { start: 5, query: "pr" });
  assert.equal(skillQuery("src/ma", 6), null);
  assert.equal(skillQuery("/ship ", 6), null);
});

test("skills that start with the query come first", () => {
  const skills = [
    { name: "create-pr" },
    { name: "pr-review" },
    { name: "ship" },
  ];
  assert.deepEqual(
    filterSkills(skills, "pr").map((skill) => skill.name),
    ["pr-review", "create-pr"],
  );
  assert.equal(filterSkills(skills, "").length, 3);
});
```

Run: `npm run typecheck && npm run check:mentions && npm run check:boundaries`

### ✅ Step 13: List a chat's skills

Landed: `skill-merge.ts` and `skill-menu.ts` list a chat's skills. `flow:skills.menu` returns names, descriptions, and `from`, with no file paths. `CustomAgentStore.userSkills()` lists `~/.cursor/skills`. Checks: `npm run check:boundaries` passed; other checks not run.

- **Files:** `src/main/instructions/skill-merge.ts` (new), `src/main/chat/manager/skill-menu.ts` (new), `src/main/store/agent-store.ts`, `src/main/chat/manager/types.ts`, `src/main/chat/manager/session-manager.ts`, `src/shared/ipc.ts`, `src/main/ipc.ts`, `scripts/custom-agents-check.ts`
- **Change:** Main works out which skills a chat can use and serves them through `flow:skills.menu`. File paths stay in main.

**Code**

`src/main/instructions/skill-merge.ts` (new file)

```ts
// Which skills a chat can name with /. Pure: the manager reads the folders and passes the lists in.
import type { PromptSkill } from "../../shared/custom-agents.js";
import { findSkillRefs } from "../../shared/skill-command.js";

export type ChatSkill = {
  name: string;
  description: string;
  /** Shown in the menu. */
  from: string;
  /** Absolute SKILL.md paths. More than one when several repos of a chat have the name. Never sent to a window. */
  files: string[];
};

/** An earlier layer wins a name. Inside one layer every file of a name is kept. */
export function mergeSkills(
  layers: readonly (readonly ChatSkill[])[],
): ChatSkill[] {
  const found = new Map<string, ChatSkill>();
  for (const layer of layers) {
    const here = new Map<string, ChatSkill>();
    for (const skill of layer) {
      if (found.has(skill.name)) continue;
      const same = here.get(skill.name);
      here.set(
        skill.name,
        same === undefined
          ? skill
          : {
              ...same,
              from: `${same.from}, ${skill.from}`,
              files: [...same.files, ...skill.files],
            },
      );
    }
    for (const [name, skill] of here) found.set(name, skill);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const AGENT_FROM: Record<PromptSkill["source"], string> = {
  agent: "agent",
  project: "workspace",
  user: "yours",
};

/** A custom agent's skills: its own first, then its workspace picks, then its user picks. */
export function agentSkills(skills: readonly PromptSkill[]): ChatSkill[] {
  return mergeSkills(
    (["agent", "project", "user"] as const).map((source) =>
      skills
        .filter((skill) => skill.source === source)
        .map((skill) => ({
          name: skill.name,
          description: skill.description,
          from: AGENT_FROM[source],
          files: [skill.file],
        })),
    ),
  );
}

/** The skills the text names with /, in the order named. An unknown name gives nothing. */
export function referredSkills(
  skills: readonly ChatSkill[],
  text: string,
): ChatSkill[] {
  return findSkillRefs(text).flatMap((name) =>
    skills.filter((skill) => skill.name === name),
  );
}
```

`src/main/chat/manager/skill-menu.ts` (new file)

```ts
// The skills one chat can name with /: its repo folders, the workspace folder, and the user's own.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  findSkillRefs,
  type SkillMenuItem,
} from "../../../shared/skill-command.js";
import {
  agentSkills,
  mergeSkills,
  referredSkills,
  type ChatSkill,
} from "../../instructions/skill-merge.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

export type SkillMenuApi = {
  menu(chats: readonly string[]): SkillMenuItem[];
  /** The skills this message names. Never throws: a send does not depend on the skill folders. */
  referred(chat: string, text: string): ChatSkill[];
};

export function createSkillMenu(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): SkillMenuApi {
  const { options } = state;
  const { resolve } = deps;

  function folderSkills(root: string, from: string): ChatSkill[] {
    if (options.index === undefined) return [];
    return options.index(root).skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      from,
      files: [skill.file],
    }));
  }

  function repoSkills(chat: string, from: string): ChatSkill[] {
    if (isBuilderId(chat)) return [];
    const repo = resolve.resolve(chat);
    if (repo.group !== undefined)
      return repo.group.members.flatMap((member) =>
        folderSkills(member.dir, member.name),
      );
    return folderSkills(repo.path, from);
  }

  function ofAgentChat(chat: string): ChatSkill[] {
    const agents = resolve.requireAgents();
    const root = resolve.agentChatPath(chat);
    const record = agents.getChat(chat);
    if (record === null) return [];
    return agentSkills(agents.resolveSkills(agents.read(record.agentId), root));
  }

  function skillsFor(chats: readonly string[]): ChatSkill[] {
    const first = chats[0];
    if (first !== undefined && isAgentChatId(first)) return ofAgentChat(first);
    const own = chats.flatMap((chat) =>
      repoSkills(chat, chats.length > 1 ? chat : "repo"),
    );
    const mine = (options.customAgents?.userSkills() ?? []).map((skill) => ({
      name: skill.name,
      description: skill.description,
      from: "yours",
      files: [skill.file],
    }));
    return mergeSkills([
      own,
      folderSkills(resolve.workspaceRoot(), "workspace"),
      mine,
    ]);
  }

  function menu(chats: readonly string[]): SkillMenuItem[] {
    return skillsFor(chats).map(({ name, description, from }) => ({
      name,
      description,
      from,
    }));
  }

  function referred(chat: string, text: string): ChatSkill[] {
    if (findSkillRefs(text).length === 0) return [];
    try {
      return referredSkills(skillsFor([chat]), text);
    } catch {
      return [];
    }
  }

  return { menu, referred };
}
```

`src/main/store/agent-store.ts` (modify: `CustomAgentStore`, after `skillChoices`)

```ts
  /** The skills in the user's own folder, with their files. */
  userSkills(): PromptSkill[];
```

`src/main/store/agent-store.ts` (modify: the returned object, after `skillChoices`)

```ts
    userSkills() {
      return namesIn(userSkillsDir).flatMap((name) => {
        const file = path.join(userSkillsDir, name, "SKILL.md");
        const description = describe(name, file);
        return description === null ? [] : [{ source: "user" as const, name, description, file }];
      });
    },
```

`src/main/chat/manager/types.ts` (new import, after the `questions.js` import)

```ts
import type { SkillMenuItem } from "../../../shared/skill-command.js";
```

`src/main/chat/manager/types.ts` (modify: `SessionManager`, after `repos()`)

```ts
  /** The skills the composer offers after `/`. No chats means the workspace's and the user's. */
  skillMenu(chats: readonly string[]): SkillMenuItem[];
```

`src/main/chat/manager/session-manager.ts` (new import, after the `sessions.js` import)

```ts
import { createSkillMenu } from "./skill-menu.js";
```

`src/main/chat/manager/session-manager.ts` (modify: after `const resolve = createResolve(state);`)

```ts
const skills = createSkillMenu(state, { resolve });
```

`src/main/chat/manager/session-manager.ts` (modify: the returned object, after `repos: repoList.repos,`)

```ts
    skillMenu: skills.menu,
```

`src/shared/ipc.ts` (new import, after the `providers.js` import)

```ts
import { SkillMenuItemSchema } from "./skill-command.js";
```

`src/shared/ipc.ts` (modify: in `COMMANDS`, after `flow:skills.delete`)

```ts
  "flow:skills.menu": {
    input: z.object({ chats: z.array(RepoNameSchema).max(GROUP_MAX_REPOS) }).strict(),
    output: z.object({ skills: z.array(SkillMenuItemSchema) }),
  },
```

`src/main/ipc.ts` (modify: in `run`, after the `flow:skills.delete` case)

```ts
    case "flow:skills.menu": {
      const body = input as InputOf<"flow:skills.menu">;
      return { skills: manager.skillMenu(body.chats) } as OutputOf<C>;
    }
```

**Tests**

`scripts/custom-agents-check.ts` (new import)

```ts
import {
  agentSkills,
  mergeSkills,
  referredSkills,
} from "../src/main/instructions/skill-merge.ts";
```

`scripts/custom-agents-check.ts` (new tests, at the end of the file)

```ts
test("an earlier skill layer wins a name, and one layer keeps every file of a name", () => {
  const skill = (name: string, from: string) => ({
    name,
    description: from,
    from,
    files: [`/${from}/${name}`],
  });
  const merged = mergeSkills([
    [skill("ship", "api"), skill("ship", "web")],
    [skill("ship", "workspace"), skill("notes", "yours")],
  ]);
  assert.deepEqual(
    merged.map((item) => [item.name, item.from, item.files]),
    [
      ["notes", "yours", ["/yours/notes"]],
      ["ship", "api, web", ["/api/ship", "/web/ship"]],
    ],
  );
  assert.deepEqual(
    referredSkills(merged, "/ship and /nothing").map((item) => item.name),
    ["ship"],
  );
});

test("an agent's own skill wins over a picked skill of the same name", () => {
  const skills = agentSkills([
    { source: "user", name: "ship", description: "user", file: "/u" },
    { source: "agent", name: "ship", description: "own", file: "/a" },
  ]);
  assert.deepEqual(skills, [
    { name: "ship", description: "own", from: "agent", files: ["/a"] },
  ]);
});

test("the user's own skills are listed with their files", () => {
  const box = sandbox();
  try {
    writeSkill(box.userSkills, "my-skill", "From the user");
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    assert.deepEqual(store.userSkills(), [
      {
        source: "user",
        name: "my-skill",
        description: "From the user",
        file: path.join(box.userSkills, "my-skill", "SKILL.md"),
      },
    ]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

Run: `npm run typecheck && npm run check:agents && npm run check:boundaries`

### ✅ Step 14: Point the agent at a referred skill

Landed: a `/name` in a repo or agent chat adds that skill's file to the prompt via `skillRefLines`. With no `/name` the prompt is unchanged. Reviews folder lines from Step 6 are kept. Checks: `npm run check:boundaries` passed; other checks not run.

Review fix: `scripts/custom-agents-check.ts` starts an agent chat, asserts `skillMenu` lists only that agent's skills, sends `/ship`, and asserts the prompt contains that skill's file.

- **Files:** `src/main/chat/prompts/prompt.ts`, `src/main/chat/prompts/agent-prompt.ts`, `src/main/chat/manager/agent-chats.ts`, `src/main/chat/manager/sessions.ts`, `src/main/chat/manager/session-manager.ts`, `src/main/chat/session/session-types.ts`, `src/main/chat/session/chat-session.ts`, `scripts/providers-check.ts`
- **Change:** A `/name` in a message adds that skill's file to the prompt. With no `/name` the prompt is unchanged. Needs Step 6: the code below keeps its reviews folder lines.

**Code**

`src/main/chat/prompts/prompt.ts` (new function, after `reviewsDirLines`)

```ts
/** Points the agent at the skills the user named with /. With none, the prompt is unchanged. */
export function skillRefLines(
  skills: readonly { name: string; files: readonly string[] }[],
): string[] {
  if (skills.length === 0) return [];
  return [
    "The user named these skills with /name in the message below. Read each file before you act, and follow it:",
    ...skills.flatMap((skill) =>
      skill.files.map((file) => `- /${skill.name}: ${file}`),
    ),
    "",
  ];
}
```

`src/main/chat/prompts/agent-prompt.ts` (modify: the `prompt.js` import from Step 6)

```ts
import { reviewsDirLines, skillRefLines } from "./prompt.js";
```

`src/main/chat/prompts/agent-prompt.ts` (modify: `AgentPromptInput`, after `reviewsDir`)

```ts
  /** The agent's skills that this message names with /. */
  referred?: readonly { name: string; files: readonly string[] }[];
```

`src/main/chat/prompts/agent-prompt.ts` (modify: the end of `buildAgentPrompt`)

```ts
  for (const line of reviewsDirLines(input.reviewsDir ?? null)) lines.push(line, "");
  lines.push(...skillRefLines(input.referred ?? []));
  lines.push(...seedLines(input.seed));
  lines.push(input.text);
  return lines.join("\n");
}
```

`src/main/chat/manager/agent-chats.ts` (new import, after the `agent-prompt.js` import)

```ts
import { agentSkills, referredSkills } from "../../instructions/skill-merge.js";
```

`src/main/chat/manager/agent-chats.ts` (modify: replace the `return buildAgentPrompt` call in `agentBinding`)

```ts
const skills = agents.resolveSkills(agent, root);
return buildAgentPrompt({
  agentName: agent.name,
  prompt: agent.prompt,
  skills,
  referred: referredSkills(agentSkills(skills), text),
  memoryFile,
  workspaceRoot: root,
  reviewsDir: state.options.reviewsDir?.() ?? null,
  text,
  seed,
});
```

`src/main/chat/manager/sessions.ts` (modify: the `prompt.js` import, and add a type import after `resolve.js`)

```ts
import {
  groupLines,
  reviewsDirLines,
  skillRefLines,
} from "../prompts/prompt.js";
```

```ts
import type { SkillMenuApi } from "./skill-menu.js";
```

`src/main/chat/manager/sessions.ts` (modify: `deps` of `createSessions`, and the line that unpacks it)

```ts
    live: LiveSessionsApi;
    skills: SkillMenuApi;
  },
```

```ts
const { resolve, repoList, agentChats, builders, live, skills } = deps;
```

`src/main/chat/manager/sessions.ts` (modify: the `shared` callback)

```ts
      ...(agent === undefined
        ? {
            shared: (text: string) => [
              ...(group === undefined ? [] : groupLines(group)),
              ...sharedBlock(repo.path),
              ...reviewsDirLines(options.reviewsDir?.() ?? null),
              ...skillRefLines(skills.referred(name, text)),
            ],
          }
        : { agent }),
```

`src/main/chat/manager/session-manager.ts` (modify: the `createSessions` call)

```ts
const sessions = createSessions(
  state,
  { resolve, repoList, agentChats, builders, live, skills },
  () => {
    if (delegation === null)
      throw new Error("The manager is still being built");
    return delegation;
  },
);
```

`src/main/chat/session/session-types.ts` (modify: `shared` in `RepoSessionOptions`)

```ts
  /** Extra prompt lines for a repo chat: the workspace folder's skills and rules, and the skills `text` names. Called on every send. */
  shared?: (text: string) => readonly string[];
```

`src/main/chat/session/chat-session.ts` (modify: the `prompt` constant in `send`)

```ts
const prompt = options.agent
  ? options.agent.prompt(text, seedMessages)
  : buildPrompt(text, seedMessages, options.shared?.(text) ?? [], provider);
```

**Tests**

`scripts/providers-check.ts` (new imports)

```ts
import { buildInstructionIndex } from "../src/main/instructions/instruction-index.ts";
import { createCustomAgentStore } from "../src/main/store/agent-store.ts";
```

`scripts/providers-check.ts` (new test, at the end of the file)

```ts
test("a /name in the message points the agent at that skill's file, and the repo's wins", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const workspaceSkills = path.join(box.root, ".cursor", "skills");
  const repoSkills = path.join(repoPath, ".cursor", "skills");
  const userSkills = path.join(box.root, "user-skills");
  const write = (dir: string, name: string): void => {
    mkdirSync(path.join(dir, name), { recursive: true });
    writeFileSync(
      path.join(dir, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: d\n---\n\nb\n`,
    );
  };
  write(workspaceSkills, "ship");
  write(repoSkills, "ship");
  write(userSkills, "notes");
  const files = createRulesSkills();
  const prompts: string[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    index: (root) => buildInstructionIndex(files, root),
    customAgents: createCustomAgentStore({
      userDataDir: data,
      userSkillsDir: userSkills,
    }),
    createAgents: () => ({
      ...fakeAgents("cursor", []),
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  try {
    assert.deepEqual(manager.skillMenu(["api"]), [
      { name: "notes", description: "d", from: "yours" },
      { name: "ship", description: "d", from: "repo" },
    ]);
    assert.deepEqual(
      manager.skillMenu([]).map((skill) => `${skill.name}:${skill.from}`),
      ["notes:yours", "ship:workspace"],
    );

    await manager.send("api", "/ship it");
    await settled(() => manager.state("api").state, "ready");
    assert.ok(
      (prompts[0] ?? "").includes(
        `- /ship: ${path.join(repoSkills, "ship", "SKILL.md")}`,
      ),
    );
    assert.ok((prompts[0] ?? "").endsWith("\n\n/ship it"));
    assert.equal(store.readChat(repoPath).messages[0]?.text, "/ship it");

    await manager.send("api", "no skill /nothing");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(
      (prompts[1] ?? "").includes("The user named these skills"),
      false,
    );
  } finally {
    await manager.shutdown();
    rmSync(path.join(box.root, ".cursor"), { recursive: true, force: true });
    rmSync(path.join(repoPath, ".cursor"), { recursive: true, force: true });
    rmSync(userSkills, { recursive: true, force: true });
  }
});
```

Run: `npm run typecheck && npm run check:providers && npm run check:agents && npm run check:repos && npm run check:boundaries`

### ✅ Step 15: Add the `/` popup to both message boxes

Landed: `MentionComposer` handles `/` as well as `@` on New chat and in an open chat. `/` lists that chat's skills from `flow:skills.menu`, and picking inserts `/name `.

- **Files:** `src/renderer/chat/use-skill-menu.ts` (new), `src/renderer/chat/MentionComposer.tsx`, `src/renderer/chat/NewChat.tsx`, `src/renderer/chat/Chat.tsx`, `src/renderer/styles.css`
- **Change:** `MentionComposer` handles `/` as well as `@`, and an open chat uses it too.

**Code**

`src/renderer/chat/use-skill-menu.ts` (new file)

```ts
import { useEffect, useState } from "react";
import type { SkillMenuItem } from "../../shared/skill-command.js";

const NONE: readonly SkillMenuItem[] = [];

/** The skills `/` offers in these chats. Read again each time the menu opens, so a new skill shows without a reload. */
export function useSkillMenu(
  chats: readonly string[],
  open: boolean,
): readonly SkillMenuItem[] {
  const key = chats.join("\n");
  const [loaded, setLoaded] = useState<{
    key: string;
    skills: readonly SkillMenuItem[];
  }>({ key: "", skills: NONE });
  useEffect(() => {
    if (!open) return;
    let live = true;
    const names = key === "" ? [] : key.split("\n");
    void window.flow
      .invoke("flow:skills.menu", { chats: names })
      .then((result) => {
        if (live)
          setLoaded({ key, skills: result.ok ? result.value.skills : NONE });
      });
    return () => {
      live = false;
    };
  }, [key, open]);
  return open && loaded.key === key ? loaded.skills : NONE;
}
```

`src/renderer/chat/MentionComposer.tsx` (modify: the imports, the props, and the component down to the end of `choose`)

```tsx
import { useEffect, useRef, useState } from "react";
import { filterRepoNames, mentionQuery } from "../../shared/mention.js";
import { filterSkills, skillQuery } from "../../shared/skill-command.js";
import { useSkillMenu } from "./use-skill-menu.js";

type MentionComposerProps = {
  id: string;
  value: string;
  /** Repos `@` offers. Empty turns `@` off. */
  repos: readonly string[];
  /** Chats whose skills `/` offers. Empty means the workspace's and the user's. */
  skillChats: readonly string[];
  disabled: boolean;
  placeholder: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
};

type Option = { label: string; detail: string };

export function MentionComposer({
  id,
  value,
  repos,
  skillChats,
  disabled,
  placeholder,
  autoFocus = false,
  onChange,
  onSend,
}: MentionComposerProps) {
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const caretAfter = useRef<number | null>(null);
  const mention = open ? mentionQuery(value, caret) : null;
  const slash = open && mention === null ? skillQuery(value, caret) : null;
  const skills = useSkillMenu(skillChats, slash !== null);
  const query = mention ?? slash;
  const matches: Option[] =
    mention !== null
      ? filterRepoNames(repos, mention.query).map((name) => ({ label: `@${name}`, detail: "" }))
      : slash !== null
        ? filterSkills(skills, slash.query).map((skill) => ({
            label: `/${skill.name}`,
            detail: `${skill.from} · ${skill.description}`,
          }))
        : [];
  const shown = query !== null && matches.length > 0;
  const active = Math.min(selected, Math.max(matches.length - 1, 0));
  const listId = `${id}-mentions`;
  const activeId = shown ? `${id}-option-${active}` : undefined;

  useEffect(() => {
    const node = area.current;
    const cursor = caretAfter.current;
    if (node === null || cursor === null) return;
    caretAfter.current = null;
    node.setSelectionRange(cursor, cursor);
  }, [value]);

  useEffect(() => {
    if (activeId !== undefined) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  useEffect(() => {
    if (!autoFocus) return;
    const node = area.current;
    if (node === null) return;
    const end = node.value.length;
    node.focus();
    node.setSelectionRange(end, end);
    setCaret(end);
    setOpen(true);
  }, [autoFocus]);

  function choose(label: string): void {
    if (query === null) return;
    const inserted = `${label} `;
    const next = `${value.slice(0, query.start)}${inserted}${value.slice(caret)}`;
    caretAfter.current = query.start + inserted.length;
    onChange(next);
    setCaret(caretAfter.current);
    setOpen(false);
  }
```

`src/renderer/chat/MentionComposer.tsx` (modify: replace the `matches.map` block inside the `ul`)

```tsx
{
  matches.map((option, index) => (
    <li
      key={option.label}
      id={`${id}-option-${index}`}
      role="option"
      className={index === active ? "mention-hit active" : "mention-hit"}
      aria-selected={index === active}
      title={option.detail === "" ? undefined : option.detail}
      onMouseDown={(event) => {
        event.preventDefault();
        choose(option.label);
      }}
    >
      <span className="mention-name">{option.label}</span>
      {option.detail === "" ? null : (
        <span className="mention-detail">{option.detail}</span>
      )}
    </li>
  ));
}
```

`src/renderer/chat/MentionComposer.tsx` (modify: the Tab and Enter branch of `onKeyDown`)

```tsx
if (shown && (event.key === "Tab" || event.key === "Enter")) {
  const option = matches[active];
  if (option === undefined) return;
  event.preventDefault();
  choose(option.label);
  return;
}
```

`src/renderer/chat/NewChat.tsx` (new imports, before the `state.js` import)

```tsx
import { GROUP_MAX_REPOS } from "../../shared/ipc.js";
import { findMentions } from "../../shared/mention.js";
```

`src/renderer/chat/NewChat.tsx` (modify: the first lines of the component body, before `return`)

```tsx
const mentioned = [...new Set(findMentions(draft).map((hit) => hit.name))]
  .filter((name) => repos.includes(name))
  .slice(0, GROUP_MAX_REPOS);
```

`src/renderer/chat/NewChat.tsx` (modify: the lead paragraph and the `MentionComposer` element)

```tsx
<p className="lead">
  {pickFolder
    ? "Type the folder name after @, pick it from the list, then Send. Type / to use a skill."
    : "Type @ and a repo name. Add more @repos to work in several at once. Type / to use a skill."}
</p>
```

```tsx
<MentionComposer
  id="home-draft"
  value={draft}
  repos={repos}
  skillChats={mentioned}
  disabled={pending}
  placeholder="Message a repo with @api"
  autoFocus={pickFolder}
  onChange={onDraft}
  onSend={onSend}
/>
```

`src/renderer/chat/Chat.tsx` (new import, after the `JiraIcon.js` import)

```tsx
import { MentionComposer } from "./MentionComposer.js";
```

`src/renderer/chat/Chat.tsx` (modify: replace the `textarea` in the `composer` form)

```tsx
<MentionComposer
  id="draft"
  value={props.draft}
  repos={[]}
  skillChats={[props.repoName]}
  disabled={busy}
  placeholder="Message Mango"
  onChange={props.onDraft}
  onSend={props.onSend}
/>
```

`src/renderer/styles.css` (new rules, after the `.mention-list` rule)

```css
.mention-list {
  max-height: 260px;
  overflow-y: auto;
  z-index: 1;
}
.mention-name {
  flex: none;
}
.mention-detail {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--muted);
  font-size: 12px;
}
```

**Tests**

The check scripts do not render the composer. Verify by hand:

```bash
npm run typecheck && npm run check:mentions && npm run check:boundaries && npm run build && npm start
```

In a repo chat, type `/`: the list opens with names and descriptions. Type `pr`, press Enter: `/pr-review ` is in the box and nothing is sent. Press Enter again: it sends, and the message shows as typed. `src/main` opens no list. On New chat, `/` lists workspace and user skills, and after `@api` it also lists that repo's skills. A custom agent chat lists only that agent's skills. `@` works as before.

Step 16 (documentation) is in "Documentation Update" at the end.

## Edge Cases

- **Old `github.bin`:** `reviewsDir` defaults to null, so tokens and picked repos stay.
- **Downgrade:** an older build drops `reviewsDir` the next time it saves `github.bin`.
- **Workspace that is one repo:** the default folder is beside that repo, outside the workspace. Card, preview, and chat links still work.
- **Linked worktree as the workspace repo:** `<repo>` and `<parent>` come from the main checkout.
- **Submodule or separate git directory:** the checkout's own folder is used, in both Mango and the skill.
- **Two repos with the same folder name, folder picked:** their reviews share `<picked>/<repo>/gh/`, so the same PR number overwrites. Accepted.
- **Picked folder is the parent of the repos:** `<picked>/<repo>/gh/` falls inside the repo and reviews show as untracked files. Pick the `pr-reviews` folder itself.
- **Picked folder deleted:** cards show no review. The skill recreates the folders on the next review.
- **Path with a space:** the card and **See review** work. A path typed in a chat is not clickable (D-21 already states this limit).
- **Symlinks:** a `<number>.md` that leaves the review folder is refused. If `<repo>/gh` itself is a symlink, its target is the review folder, and it must also be named `gh` for the card to find the file.
- **Project `pr-review` skill:** a repo with its own review skill may save elsewhere, and then the card shows no review.
- **Review run from Cursor:** it uses the default folder, so with a picked folder the card does not show it.
- **Folder changed while a chat is open:** the next message carries the new folder. Earlier messages keep the old line in the agent's context.
- **Other status names** (`in testing`, `qa`, `ready for test`): they stay in the column `ticketColumn` picks. Only `testing` and `qa passed` are matched.
- **`qa passed` set up as the Closed status:** ClickUp does not send it, so the column stays empty.
- **Many old `qa passed` tasks:** they stay on the board until their status changes, and count toward the 100 tasks of a page.
- **Extra front matter** (for example `disable-model-invocation`): **Save** keeps only `name` and `description` for a skill, and `description`, `globs`, and `alwaysApply` for a rule. The manual editor already does this. The preview does not show the loss.
- **Description over several lines** (`description: >-`): the manual form reads only `>-`. The AI reads the file itself and writes the description on one line.
- **Rule with both `alwaysApply: true` and globs:** the draft must pick one.
- **File changed or deleted while the builder is open:** **Save** overwrites it, or creates it again.
- **Edit with AI and the builder limit:** it counts toward the four open builders.
- **A path or URL with `/`:** `/` opens the list only at the start of a word. `/usr/bin` is not a reference.
- **Exact name, then Enter:** while the list is open, Enter picks the skill. A second Enter sends.
- **Text that Mango did not get from typing** (Implement ticket text, a `run_repo` task): a `/name` in it that matches a skill adds that skill too.
- **Same name in two repos of a group chat:** one row, and the prompt names both files.
- **Worktree chat:** it lists the skills of that checkout, so an uncommitted skill in the main checkout is not there.
- **A skill with no readable `SKILL.md`, or a folder name outside `[a-z0-9_-]`:** not listed.
- **A description written as `>` or `|` over several lines:** the row can show only the marker.
- **Plugin skills and Cursor's built-in skills:** not listed. Typed by name they stay plain text.

## Testing Checklist

- [x] `npm run typecheck` and `npm run check:boundaries` pass
- [x] `check:github`, `check:markdown`, `check:providers`, `check:agents`, `check:repos`, `check:worktree`, `check:implement` pass
- [ ] **Review** with no folder picked writes `Projects/pr-reviews/<repo>/gh/<n>.md`, and the card shows the verdict and **See review**
- [ ] **See review** opens the file, and Back works after following a link to another review
- [ ] The absolute saved path in the chat reply is clickable
- [ ] **Review** with a picked folder writes under that folder
- [ ] A review from a worktree chat lands in the main checkout's folder
- [ ] No review run adds `.gitignore` lines or files inside the repo
- [ ] The two moved reviews of `public-link-front` show on their cards if those PRs are still open
- [x] `check:clickup` and `check:jira` pass
- [ ] A ClickUp task in `testing` shows under **Testing**, and one in `qa passed` shows under **QA Passed**
- [ ] Jira and GitHub Projects still show three columns
- [x] `check:builder` passes
- [ ] **Edit with AI** on a rule and on a skill saves over the same file, and the form shows the new text after **Close**
- [ ] **Edit with AI** is disabled while the form has unsaved changes
- [ ] **Create with AI** works as before
- [x] `check:mentions` passes
- [ ] `/` lists skills on New chat, a repo chat, a group chat, and a custom agent chat, each with only its own
- [ ] Picking with Enter, Tab, or a click inserts `/name ` and sends nothing
- [ ] A sent `/name` is saved as typed, and the agent reads that skill's file
- [ ] `@` mentions work as before

## Files to Modify

- [x] `~/.cursor/skills/pr-review/SKILL.md` ✅
- [x] `src/main/github/github-store.ts` ✅
- [x] `src/main/github/github-service.ts` ✅
- [x] `src/main/github/pr-review-file.ts` ✅
- [x] `src/main/markdown/read-repo-markdown.ts` ✅
- [x] `src/main/ipc.ts` ✅
- [x] `src/main/index.ts` ✅
- [x] `src/main/chat/prompts/prompt.ts` ✅
- [x] `src/main/chat/prompts/agent-prompt.ts` ✅
- [x] `src/main/chat/manager/types.ts` ✅
- [x] `src/main/chat/manager/sessions.ts` ✅
- [x] `src/main/chat/manager/agent-chats.ts` ✅
- [x] `src/shared/ipc.ts` ✅
- [x] `src/shared/github.ts` ✅
- [x] `src/renderer/github/GitHubPrs.tsx` ✅
- [x] `src/renderer/app/AppScreen.tsx` ✅
- [x] `src/renderer/app/use-setup.ts` ✅
- [x] `src/renderer/styles.css` ✅
- [x] `scripts/github-check.ts` ✅
- [x] `scripts/markdown-open-check.ts` ✅
- [x] `scripts/providers-check.ts` ✅
- [x] `src/shared/clickup.ts` ✅
- [x] `src/main/clickup/clickup-service.ts` ✅
- [x] `src/renderer/jira/TicketBoard.tsx` ✅
- [x] `src/renderer/jira/JiraTickets.tsx` ✅
- [x] `src/renderer/github/GitHubProjects.tsx` ✅
- [x] `src/renderer/clickup/ClickUpTasks.tsx` ✅
- [x] `scripts/clickup-check.ts` ✅
- [x] `src/shared/instruction-draft.ts` ✅
- [x] `src/main/chat/manager/builders.ts` ✅
- [x] `src/main/instructions/builder-prompt.ts` ✅
- [x] `src/renderer/app/use-chat.ts` ✅
- [x] `src/renderer/instructions/builder-api.ts` ✅
- [x] `src/renderer/instructions/use-builder-session.ts` ✅
- [x] `src/renderer/instructions/BuilderPane.tsx` ✅
- [x] `src/renderer/instructions/SkillsEditor.tsx` ✅
- [x] `src/renderer/instructions/RulesEditor.tsx` ✅
- [x] `src/main/instructions/rules-skills-service.ts` ✅ (Step 11: Edit with AI keeps extra front-matter)
- [x] `scripts/instruction-builder-check.ts` ✅
- [x] `src/shared/skill-command.ts` (new) ✅
- [x] `src/main/instructions/skill-merge.ts` (new) ✅
- [x] `src/main/chat/manager/skill-menu.ts` (new) ✅
- [x] `src/main/store/agent-store.ts` ✅
- [x] `src/main/chat/manager/session-manager.ts` ✅
- [x] `src/main/chat/session/session-types.ts` ✅
- [x] `src/main/chat/session/chat-session.ts` ✅
- [x] `src/renderer/chat/use-skill-menu.ts` (new) ✅
- [x] `src/renderer/chat/MentionComposer.tsx` ✅
- [x] `src/renderer/chat/NewChat.tsx` ✅
- [x] `src/renderer/chat/Chat.tsx` ✅
- [x] `scripts/mention-check.ts` ✅
- [x] `scripts/custom-agents-check.ts` ✅
- [x] `docs/dependency-injection.md` ✅
- [x] `public-link-front/pr-reviews/77.md`, `90.md` (moved) ✅
- [x] `README.md` ✅
- [x] `docs/architecture.md` ✅
- [x] `docs/ipc-contract.md` ✅
- [x] `docs/decisions.md` ✅
- [x] `docs/session-and-questions.md` ✅
- [x] `docs/dependency-graph.md` ✅
- [x] `docs/ai-service.md` ✅
- [x] `docs/README.md` ✅

## Implementation Order

1. Step 1 (skill)
2. Step 2 (stored setting)
3. Step 3 (lookup)
4. Step 4 (preview)
5. Step 5 (commands)
6. Step 6 (prompt)
7. Step 7 (screen)
8. Step 8 (move reviews, verify)
9. Step 9 (ClickUp columns)
10. Step 10 (edit builder, main)
11. Step 11 (**Edit with AI** button)
12. Step 12 (`/name` parsing)
13. Step 13 (skill list, main)
14. Step 14 (skill path in the prompt, after Step 6)
15. Step 15 (`/` popup)
16. Step 16 (documentation, always last)

Steps 1 and 3 change where reviews are written and read, so ship them together. Step 9 can ship on its own, and so can Steps 10 and 11 together. Steps 12 to 15 ship together, after Step 6.

## Documentation Update

### ✅ Step 16: Update Documentation (always the last step)

Landed: README and the docs now describe the reviews folder, ClickUp Testing and QA Passed columns, Edit with AI (including extra front-matter kept on that save), and `/` skill references. D-35, D-36, and D-37 are recorded.

Review fix: `docs/ipc-contract.md` exempts `reviewsDir` from the path rule and documents `preserveFrontMatter?: boolean` on `flow:rules.write` and `flow:skills.write`. The architecture diagram label is `.md` inside one repo or its review folder.

- **Files:** `README.md`, `docs/architecture.md`, `docs/ipc-contract.md`, `docs/decisions.md`, `docs/session-and-questions.md`, `docs/dependency-graph.md`, `docs/dependency-injection.md`, `docs/ai-service.md`, `docs/README.md`

**Affected documents**

| Document                        | What changes                                                                | Status |
| ------------------------------- | --------------------------------------------------------------------------- | ------ |
| `README.md`                     | where a review is saved and how to pick the folder                          | done   |
| `docs/architecture.md`          | module table, state table, GitHub and preview trust rules, pane description | done   |
| `docs/ipc-contract.md`          | two new commands and the changed review and markdown commands               | done   |
| `docs/decisions.md`             | D-35, plus D-18 and D-21                                                    | done   |
| `docs/session-and-questions.md` | the optional prompt line                                                    | done   |
| `docs/dependency-graph.md`      | new `ipc → pr-review-file` edge, and `clickup.ts` now imports `jira.ts`     | done   |

The ClickUp columns also change `README.md`, `docs/architecture.md`, `docs/ipc-contract.md`, and `docs/decisions.md`. **Edit with AI** also changes `docs/architecture.md`, `docs/ipc-contract.md`, `docs/decisions.md`, `docs/ai-service.md`, and `docs/README.md`.

**Edits**

`README.md` (the GitHub paragraph: replace from "shows a spinner while it runs" through "**See review** opens that file in the markdown preview.")

```markdown
shows a spinner while it runs, and shows **Yes** or **No** and **See review** when the review is saved at `<reviews folder>/<repo>/gh/<number>.md`. The reviews folder is `pr-reviews` next to the repo, or the folder you pick with **Change** on the Pull requests pane. `<repo>` is the folder name of the repo's main checkout, so a review from a worktree lands in the same place. A review you run from Cursor, outside Mango, uses the default folder. **See review** opens that file in the markdown preview.
```

`docs/architecture.md` (diagram node `Markdown`)

```text
    Ipc --> Markdown["read-repo-markdown.ts: .md read inside one repo or its review folder; locateWorkspaceMarkdown finds a path across the workspace's repos"]
```

`docs/architecture.md` (module table rows for `github-service.ts`, `github-store.ts`, `read-repo-markdown.ts`)

```markdown
| `github-service.ts` | The repo list, pull request and project requests, one issue or pull request's detail, the item URL, the token-page table, the workspace checkout name for a picked repo (through a callback from `index.ts`), the picked reviews folder, and whether a review is saved | Import `electron` (it gets `safeStorage` and `openExternal` as arguments), return a token, call any host but `https://api.github.com`, write to GitHub |
| `github-store.ts` | `github.bin` (two encrypted tokens, their logins, the picked repos and projects, the reviews folder) | Return a token, import `electron` |
| `read-repo-markdown.ts` | Resolving a path against one repo's real path, finding a path across the workspace's repos (`locateWorkspaceMarkdown`, from `workspace()`), and reading a regular `.md` file of at most 1 000 000 bytes inside the repo that owns it or inside that repo's review folder | Import `electron`, return an absolute path, or read any other file |
```

`docs/architecture.md` (state table row for GitHub)

```markdown
| GitHub repos token, Projects token, logins, picked repos and projects, reviews folder | `github-store` | `userData/github.bin`, encrypted with `safeStorage`, mode `0600` | "Token is set" for each, the logins, the picks, and the reviews folder. Never a token |
```

`docs/architecture.md` (GitHub trust bullet: replace from "Main resolves the checkout and the file." through "`pr-reviews/<number>.md`.")

```markdown
Main resolves the checkout and the file. The review folder is `<reviews folder>/<repo>/gh`, where `<repo>` is the main checkout's folder name and the reviews folder is the one the user picked in a native dialog (`flow:github.pickReviewsDir`), or `pr-reviews` next to the main checkout. A symlink that leaves that folder is refused. `flow:github.openReview` opens the markdown preview on the found file, with a path relative to the checkout.
```

`docs/architecture.md` (Markdown preview bullet: replace the two sentences that start "The preview opens on the repo that owns the file." and end "refuses a real path outside that repo.")

```markdown
A file in a repo's review folder belongs to that repo. The preview opens on the repo that owns the file. `flow:markdown.read` resolves the path inside that repo or its review folder and refuses any other real path. A file from the review folder is returned with a `..` path relative to the repo, never an absolute one.
```

`docs/architecture.md` (Pull requests pane bullet: add after "The pane stays open.")

```markdown
A row under the header shows the reviews folder and an example path, with **Change** and, when a folder is picked, **Reset**. Both are disabled while the list loads or a review runs. A change clears the cached lists and reloads the open tab.
```

`docs/ipc-contract.md` (`flow:github.status` row)

```markdown
| `flow:github.status` | none | `{ repos: { tokenSet, login, selected }, projects: { tokenSet, login, selected }, reviewsDir }` | `selected` for repos is `string[]` of `owner/name`. For projects it is `{ id, title }[]`. `login` is null until the token is saved. `reviewsDir` is the picked reviews folder, or null for the default. A token is never returned |
```

`docs/ipc-contract.md` (`flow:github.prs` row: replace the `hasReview` sentence)

```markdown
`hasReview` is true when `<number>.md` is saved in that checkout's review folder (`<reviews folder>/<repo>/gh`).
```

`docs/ipc-contract.md` (replace the `openReview` and `reviewReady` rows, then add two rows after `openTokenPage`)

```markdown
| `flow:github.openReview` | `{ repo, number }` | `{}` | Main opens `<reviews folder>/<repo>/gh/<number>.md` in the markdown preview. The file must be a regular file inside that folder (a symlink that leaves it is refused). `invalid_input` for a repo that is not picked. `not_found` when there is no saved review or no workspace checkout. The window cannot pass a path |
| `flow:github.reviewReady` | `{ repo, number }` | `{ ready, verdict }` | `ready` is true when the review is saved, by the same check as `hasReview`. `verdict` is `yes`, `no`, or null from the `## Verdict` line at the start of that file. It reads the disk only and makes no GitHub request, so the card can poll it every 2 seconds while a review runs. `invalid_input` for a repo that is not picked |
| `flow:github.pickReviewsDir` | none | same as `flow:github.status` | Main opens a native folder dialog and saves the choice. A closed dialog returns the status unchanged. `io_error` when the setting cannot be saved. The window cannot pass a path. Main window only |
| `flow:github.resetReviewsDir` | none | same as `flow:github.status` | Goes back to the default folder. `io_error` when the setting cannot be saved. Main window only |
```

`docs/ipc-contract.md` (`flow:markdown.open` row: replace "Requires a real path inside one repo of the workspace or that worktree checkout.")

```markdown
Requires a real path inside one repo of the workspace, that worktree checkout, or the review folder of one of them.
```

`docs/ipc-contract.md` (`flow:markdown.read` row: replace "Main resolves it inside that repo." and the `not_allowed` and `relativePath` wording)

```markdown
| `flow:markdown.read` | `{ repo, path, from? }` | `{ text, relativePath }` | `path` is 1 to 1 024 characters with no NUL. Main resolves it inside that repo or its review folder. `from` is the `relativePath` of the file that holds the link; a relative `path` is tried from `from`'s folder first, then from the repo root. `not_found` when no such file exists or the repo is unknown, `not_allowed` when the real path is outside both folders or the file is not a regular `.md` file, `invalid_input` when the file is over 1 000 000 bytes. `text` is UTF-8; a file with a NUL byte is `not_allowed`. `relativePath` has `/` separators and is never absolute; for a file in the review folder it starts with `..`. Callable from the main window and the preview window |
```

`docs/decisions.md` (D-18: replace the sentence starting "`flow:github.reviewReady` reports whether" and the last sentence "main passes the checkout name and `pr-reviews/<n>.md` to the preview.")

```markdown
`flow:github.reviewReady` reports whether the review is saved in the reviews folder (D-35), from disk only, and the card shows **See review** when it is.
```

```markdown
The window still sends `{ repo, number }`; main passes the checkout name and the file's path relative to the checkout to the preview.
```

`docs/decisions.md` (D-21: add at the end of the entry)

```markdown
**See also:** D-35. A repo's review folder is also readable.
```

`docs/decisions.md` (new entry, before "## Open questions")

```markdown
### D-35: Saved PR reviews live in a reviews folder outside the repo (accepted)

A review is saved at `<reviews folder>/<repo>/gh/<number>.md`. `<repo>` is the folder name of the main checkout. The reviews folder is the one picked on the Pull requests screen, stored in `github.bin`, or `pr-reviews` next to the main checkout. The `pr-review` skill writes there; when a folder is picked, each repo and custom agent chat prompt says `Save pull request reviews under <folder>`. The markdown preview may read `.md` files in a repo's review folder, with the same checks as inside the repo.
**Reason:** Valentin, 2026-12-22. Reviews should not sit inside a repo, and a review from a worktree should be found from the main checkout.
**Rejected:** keeping `pr-reviews/` in the repo with a `.gitignore` line (the file is lost with the worktree and the skill edits a tracked file); a window that sends the folder path (D-1); reading both the old and the new place (two sources for one card); storing the setting in `settings.json` (the folder belongs to the GitHub pane and `github.bin` already holds its picks).
**Accepted trade-off:** repos with the same folder name share a `<repo>` folder under a picked folder. A review run from Cursor uses the default.
```

`docs/session-and-questions.md` (in "Rules and skills edits": replace "then an optional transcript, then the user's message.")

```markdown
then, when a reviews folder is picked, the line `Save pull request reviews under <folder>` (custom agent chats get the same line), then an optional transcript, then the user's message.
```

`docs/dependency-graph.md` (in the mermaid graph, after `ipc --> gh`)

```text
  ipc --> reviewFile[pr-review-file]
```

**ClickUp columns**

`README.md` (ClickUp paragraph: replace "list the tasks assigned to you that are not done", then replace "opens the same board as Jira, with Open and Implement on each card")

```markdown
list the tasks assigned to you that are not done or are in `qa passed`
```

```markdown
opens a board like Jira's with two more columns, **Testing** and **QA Passed**, for the statuses `testing` and `qa passed`, with Open and Implement on each card
```

`docs/architecture.md` (ClickUp tasks pane bullet: replace "with the same board, classes, Load more, Retry, and not-set-up state")

```markdown
with the same board component, classes, Load more, Retry, and not-set-up state, five columns from `CLICKUP_COLUMNS` (To Do, In Progress, In Review, Testing, QA Passed)
```

`docs/ipc-contract.md` (`flow:clickup.tasks` row: replace "with `done` and `closed` status types dropped")

```markdown
with `done` and `closed` status types dropped, except a task whose status is named `qa passed`
```

`docs/decisions.md` (new entry, after D-35)

```markdown
### D-36: The ClickUp board has Testing and QA Passed columns (accepted)

The ClickUp pane shows To Do, In Progress, In Review, Testing, and QA Passed. The last two are matched by status name (`testing`, `qa passed`). A `qa passed` task is kept even when its status type is done. The Jira and GitHub boards keep three columns.
**Reason:** Valentin, 2026-12-22.
**Rejected:** five columns on all three boards (only ClickUp was asked for); changing a task's status from Mango (ClickUp stays read-only, D-24).
**Accepted trade-off:** a list that names these statuses differently gets empty columns.
```

`docs/dependency-graph.md` (in "Shared", after the line about `github.ts` importing `ticketColumn`)

```markdown
- `clickup.ts` imports `TICKET_COLUMNS` and `ticketColumn` from `jira.ts`. The ClickUp board adds two columns to the Jira three.
```

**Edit with AI**

`docs/architecture.md` (Rules and skills bullet: add after the sentences about **Create with AI**)

```markdown
**Edit with AI** on an open rule or skill starts the same builder on that file. It is disabled while the form has unsaved changes. The builder names the file, has no scope switch, and **Save** writes over that file and refreshes the form.
```

`docs/ipc-contract.md` (replace the `flow:builder.start` row)

```markdown
| `flow:builder.start` | `{ repo, kind, edit? }` | `{ name }` | `kind` is `skill` or `rule`. `name` is `bld_` plus 8 hex characters. Opens a builder chat for that repo. `edit` is `{ name, scope }` and makes the builder change that saved file. Main builds the path, and the window cannot pass one. `not_found` when that file is missing. `invalid_input` when `repo` is already a builder id. `conflict` when four builders are already open |
```

`docs/decisions.md` (D-27: add after the first bullet)

```markdown
- Edit with AI (2026-12-22) opens the same builder on a saved rule or skill. The prompt names the file and says the draft replaces all of it. Main sets the draft's name to the file's name. The user still saves.
```

`docs/ai-service.md` (section "The builder agent": replace "Create with AI opens a builder chat (D-27).")

```markdown
Create with AI and Edit with AI open a builder chat (D-27). For an edit, each message also names the saved file for the agent to read.
```

`docs/README.md` (replace "that drafts a skill or rule for the user to save")

```markdown
that drafts a new skill or rule, or changes a saved one ("Edit with AI"), for the user to save
```

**Skills with `/`** (`README.md`, `docs/architecture.md`, `docs/ipc-contract.md`, `docs/decisions.md`, `docs/session-and-questions.md`, `docs/dependency-graph.md`, `docs/dependency-injection.md`)

`README.md` (new paragraph, after the one about naming several repos with `@`)

```markdown
Type `/` in a message box to pick a skill. The list has the skills of that chat: the repo's, the workspace folder's, and your own in `~/.cursor/skills`. A custom agent chat lists only that agent's skills. A sent `/name` tells the agent to read that skill and follow it. Plugin skills and Cursor's built-in skills are not listed.
```

`docs/architecture.md` (module table, after the `instruction-index.ts` row)

```markdown
| `skill-merge.ts` | Which skill wins a name, and which skills a message names with `/` | Read a file, import `electron` or `@cursor/sdk` |
| `manager/skill-menu.ts` | The skills of one chat: repo folders, workspace folder, user folder, or a custom agent's own | Give a window a file path |
```

`docs/architecture.md` (the **Chat** bullet under the renderer: add at the end)

```markdown
The message box on New chat and in a chat is `chat/MentionComposer.tsx`: `@` offers repos on New chat, and `/` offers the chat's skills from `flow:skills.menu`.
```

`docs/ipc-contract.md` (new row, after `flow:skills.delete`)

```markdown
| `flow:skills.menu` | `{ chats }` | `{ skills: [{ name, description, from }] }` | `chats` is up to 8 chat or repo names. Empty means the workspace's and the user's skills. An agent chat lists only that agent's skills. No file path is returned. `not_found` for an unknown chat. Main window only |
```

`docs/decisions.md` (new entry, after D-36)

```markdown
### D-37: A skill named with / is attached to the prompt as a file path (accepted)

The message boxes list a chat's skills after `/`. On send, main matches each `/name` to its `SKILL.md` and adds the path to the prompt. The stored message is the user's own words. Listed: the chat's repos, the workspace folder, and `~/.cursor/skills`, in that order of precedence; a custom agent chat lists only its agent's skills.
**Reason:** Valentin, 2026-12-22. Refer to skills the way Cursor does.
**Rejected:** sending only the typed `/name` (the model may not load the skill, and Mango does not load workspace skills for a repo chat); putting the skill's whole text in the prompt (long, and it repeats in the history); tools and plugin skills (not asked for).
**Accepted trade-off:** a `/name` in pasted or generated text also attaches the skill.
```

`docs/session-and-questions.md` (in "Rules and skills edits": add after the reviews folder sentence from this step)

```markdown
A `/name` in the message that matches one of the chat's skills adds that skill's file path just before the transcript (D-37).
```

`docs/dependency-graph.md` (in the table that holds the `manager/sessions.ts` to `instruction-index.ts` row, add)

```markdown
| `manager/skill-menu.ts` | `skill-merge.ts` | The `/` menu and a send list a chat's skills |
| `manager/agent-chats.ts` | `skill-merge.ts` | An agent chat attaches the skills its message names |
```

`docs/dependency-injection.md` (section "Level 4": replace "The manager is 13 modules", and add after `const resolve = createResolve(state);`)

```markdown
The manager is 14 modules
```

```ts
const skills = createSkillMenu(state, { resolve });
```

**Not affected**

- `docs/custom-tools.md`: no tool changes.
- `docs/project-graph.md`: no new folder and no new edge between folders.
- `docs/worktrees.md`: worktree creation and removal are unchanged.

**Open questions**

- Open question: the current branch holds the D-34 commit, which is not on `origin/main`, and this plan edits the manager files D-34 changed. Merge D-34 first, then branch from `origin/main` as `AGENTS.md` says (owner: Valentin)
  - Answer (Valentin, 2026-12-22): Merge D-34 first, then branch from `origin/main` as `AGENTS.md` says.
- Open question: a review run from Cursor now writes outside the open workspace, so Cursor may ask to approve the write (owner: Valentin)
  - Answer (Valentin, 2026-12-22): Accept it: Cursor may ask to approve the outside write.
- Open question: `demo-player/pr-reviews/` is empty and can be deleted by hand (owner: Valentin)
  - Answer (Valentin, 2026-12-22): Delete the empty folder as part of this work.
- Open question: should **Save** keep extra front-matter lines of a skill or rule? Today the manual editor drops them, and **Edit with AI** will too (owner: Valentin)
  - Answer (Valentin, 2026-12-22): Keep extra front-matter lines only for **Edit with AI**; leave the manual editor as it is.
