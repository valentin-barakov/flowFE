# Jira and GitHub marks on the menu buttons

## Overview

Put the Jira mark on the **Jira** button and the GitHub mark on the **Pull requests** button. The words stay. The buttons stay the same pills, in the same places, and they still open the same panes.

Those buttons live in the left menu (`sidebar/RepoSidebar.tsx`) when the workspace has more than one repo, and in the chat header (`chat/Chat.tsx`) when it has one. The screenshot is the left menu. Both copies get the marks, because the header is the same buttons while the menu is hidden.

**Out of scope:** changing what the buttons do; icon-only buttons; marks on New chat, Rules, Setup, or the pane titles (`h2` Jira, Pull requests, Projects); brand colors (blue Jira, black GitHub); a new icon package; IPC, tokens, or pane behavior.

**Implements / relates to:** the left-menu and header buttons described in `docs/architecture.md` (Renderer structure). No new decision. Inline SVG matches the existing `CursorIcon` and D-20's "no dependency is added."

**Assumption:** the **Projects** button gets the same GitHub mark. It is the other GitHub button and sits under Pull requests in the menu and beside it in the header. The screenshot shows only Jira and Pull requests.

## Pros / Cons

**Pros**
- The two panes are recognizable without reading the label, and the label stays for the button name.
- The marks follow the button color, including the accent color while that pane is open, in system, light, and dark.
- No new dependency. The paths are copied into two components, the same way `CursorIcon` is.

**Cons**
- The marks are the standard Jira and GitHub glyphs, drawn in one color. They are not the full-color brand logos.
- Pull requests and Projects share one mark. The words still tell them apart.
- The header buttons grow by one icon. The header already wraps (`flex-wrap`).

## How It Works

Each button keeps its label and gains a 16px mark on the left of the word. The pair is centered in the pill. A click still calls the same handler. A screen reader still hears "Jira", "Pull requests", or "Projects", because the SVG is hidden from the accessibility tree.

The marks use `currentColor`. On a normal button they match the label. While the pane is open, the left-menu button has `aria-current="page"`, which already sets `color` to the accent, so the mark turns accent with the word.

### Flow: Left menu

1. The workspace has more than one repo, or a reviewer or architect row is showing, so `RepoSidebar` is on screen.
2. **Jira** renders `JiraIcon` and the word Jira. **Pull requests** renders `GitHubIcon` and the words, only while the repos token is saved. **Projects** renders `GitHubIcon` and the word, only while the Projects token is saved.
3. The open pane's button keeps `aria-current="page"`. The mark picks up that color. The click handlers are unchanged.

### Flow: One-repo header

1. The workspace has one repo and no side-agent row, so the left menu is hidden and `Chat` receives `onJira`, `onGithubPrs`, and `onGithubProjects`.
2. The same two components render in those header buttons. Rules, Reset, Setup, and the Cursor icons are unchanged.
3. Opening a pane replaces the chat, so these header buttons are not on screen while a pane is open. The active color matters on the left menu only.

```mermaid
flowchart TD
  subgraph marks [Icon components]
    JiraIcon
    GitHubIcon
  end
  subgraph menu [Left menu when it is shown]
    JiraBtn["Jira"]
    PrBtn["Pull requests"]
    ProjBtn["Projects"]
  end
  subgraph header [Chat header when the menu is hidden]
    JiraHead["Jira"]
    PrHead["Pull requests"]
    ProjHead["Projects"]
  end
  JiraIcon --> JiraBtn
  JiraIcon --> JiraHead
  GitHubIcon --> PrBtn
  GitHubIcon --> ProjBtn
  GitHubIcon --> PrHead
  GitHubIcon --> ProjHead
```

**Example:** a two-repo workspace shows a full-width **Jira** pill with the three-diamond mark, then a **Pull requests** pill with the octocat, both centered. Clicking **Jira** still dispatches `open-jira`. With one repo, those same pills sit in the header row instead of the menu.

## Current State Analysis

**✅ Exists**
- Left-menu buttons in `src/renderer/sidebar/RepoSidebar.tsx`: New chat, Jira (always), Pull requests (while `githubPrs`), Projects (while `githubProjects`). Jira, Pull requests, and Projects set `aria-current="page"` from `jiraActive`, `prsActive`, and `projectsActive`.
- The same three buttons in `src/renderer/chat/Chat.tsx` (the `.spacer` in `.thread-head`), rendered only when the matching callback is non-null. `src/renderer/app/RepoPanes.tsx` passes null while the left menu is shown.
- `.btn` in `src/renderer/styles.css` (border, panel background, 8px radius, 13px type). `.sidebar` is a 216px column with a 6px gap, so those buttons already stack full width, which is the screenshot.
- `.btn[aria-current="page"]` sets `background`, `border-color`, and `color` to the accent. A `currentColor` fill follows it.
- `src/renderer/chat/CursorIcon.tsx`: a 16×16 inline SVG, `aria-hidden`, imported with a `.js` suffix. Stroke icons use `.btn.icon-btn svg` (`fill: none`). Brand marks must not use that class, or the fill would be erased.
- `tsconfig.renderer.json` includes `src/renderer/**/*.tsx`, so new files are type-checked with no config edit.
- No React component test runner. `npm run check:sidebar` checks row state in `scripts/sidebar-check.ts`, not button markup.

**❌ Missing Components**
- `JiraIcon` and `GitHubIcon`. ✅ COMPLETED in Step 1
- The `mark-btn` layout class (icon and label in a row, centered, without the stroke rules of `icon-btn`). ✅ COMPLETED in Step 2
- The marks on the three buttons in `RepoSidebar.tsx` and `Chat.tsx`. ✅ COMPLETED in Step 2

## Implementation Steps

### ✅ Step 1: Add `JiraIcon` and `GitHubIcon`

Landed: `src/renderer/chat/JiraIcon.tsx` and `src/renderer/chat/GitHubIcon.tsx`, the Simple Icons marks as written.

- **Files:** `src/renderer/chat/JiraIcon.tsx`, `src/renderer/chat/GitHubIcon.tsx`
- **Change:** Two presentational components beside `CursorIcon`. The paths are the Simple Icons marks (CC0-1.0), viewBox `0 0 24 24`. CSS in Step 2 sets the size and `fill: currentColor`. No behavior, so this step has no test of its own. `npm run typecheck` in Step 2 covers the new modules.

**Code**

`src/renderer/chat/JiraIcon.tsx` (new file)

```tsx
/** Jira mark from Simple Icons (CC0-1.0). */
export function JiraIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z" />
    </svg>
  );
}
```

`src/renderer/chat/GitHubIcon.tsx` (new file)

```tsx
/** GitHub mark from Simple Icons (CC0-1.0). */
export function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.673.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}
```

### ✅ Step 2: Show the marks on the buttons

Landed: `.btn.mark-btn` after the `.btn.icon-btn svg circle` rule, and `JiraIcon` / `GitHubIcon` on the Jira, Pull requests, and Projects buttons in `RepoSidebar.tsx` and `Chat.tsx`. Step 2 did not run the type check; Step 3 ran `npm run typecheck` and it passed.

- **Files:** `src/renderer/styles.css`, `src/renderer/sidebar/RepoSidebar.tsx`, `src/renderer/chat/Chat.tsx`
- **Change:** A `mark-btn` class lays the mark beside the label. It is not `icon-btn`, because that class sets `fill: none` and a stroke. Do not set `width: 100%` on `mark-btn`: the left menu already stretches its buttons, and a fixed width would blow the header buttons out to the full spacer.

**Code**

`src/renderer/styles.css` (insert after the `.btn.icon-btn svg circle` rule)

```css
.btn.mark-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.btn.mark-btn svg {
  width: 16px;
  height: 16px;
  flex: none;
  display: block;
  fill: currentColor;
  stroke: none;
}
```

`src/renderer/sidebar/RepoSidebar.tsx` (add the imports after the `CursorIcon` import)

```tsx
import { CursorIcon } from "../chat/CursorIcon.js";
import { GitHubIcon } from "../chat/GitHubIcon.js";
import { JiraIcon } from "../chat/JiraIcon.js";
```

`src/renderer/sidebar/RepoSidebar.tsx` (replace the three buttons under New chat)

Before

```tsx
      <button type="button" className="btn" aria-current={jiraActive ? "page" : undefined} onClick={onJira}>
        Jira
      </button>
      {githubPrs ? (
        <button type="button" className="btn" aria-current={prsActive ? "page" : undefined} onClick={onGithubPrs}>
          Pull requests
        </button>
      ) : null}
      {githubProjects ? (
        <button type="button" className="btn" aria-current={projectsActive ? "page" : undefined} onClick={onGithubProjects}>
          Projects
        </button>
      ) : null}
```

After

```tsx
      <button type="button" className="btn mark-btn" aria-current={jiraActive ? "page" : undefined} onClick={onJira}>
        <JiraIcon />
        Jira
      </button>
      {githubPrs ? (
        <button type="button" className="btn mark-btn" aria-current={prsActive ? "page" : undefined} onClick={onGithubPrs}>
          <GitHubIcon />
          Pull requests
        </button>
      ) : null}
      {githubProjects ? (
        <button type="button" className="btn mark-btn" aria-current={projectsActive ? "page" : undefined} onClick={onGithubProjects}>
          <GitHubIcon />
          Projects
        </button>
      ) : null}
```

`src/renderer/chat/Chat.tsx` (add the imports after the `CursorIcon` import)

```tsx
import { CursorIcon } from "./CursorIcon.js";
import { GitHubIcon } from "./GitHubIcon.js";
import { JiraIcon } from "./JiraIcon.js";
```

`src/renderer/chat/Chat.tsx` (replace the three header buttons)

Before

```tsx
          {props.onJira ? (
            <button type="button" className="btn" onClick={props.onJira}>
              Jira
            </button>
          ) : null}
          {props.onGithubPrs ? (
            <button type="button" className="btn" onClick={props.onGithubPrs}>
              Pull requests
            </button>
          ) : null}
          {props.onGithubProjects ? (
            <button type="button" className="btn" onClick={props.onGithubProjects}>
              Projects
            </button>
          ) : null}
```

After

```tsx
          {props.onJira ? (
            <button type="button" className="btn mark-btn" onClick={props.onJira}>
              <JiraIcon />
              Jira
            </button>
          ) : null}
          {props.onGithubPrs ? (
            <button type="button" className="btn mark-btn" onClick={props.onGithubPrs}>
              <GitHubIcon />
              Pull requests
            </button>
          ) : null}
          {props.onGithubProjects ? (
            <button type="button" className="btn mark-btn" onClick={props.onGithubProjects}>
              <GitHubIcon />
              Projects
            </button>
          ) : null}
```

There is no component test runner, and the marks have no branching. `scripts/sidebar-check.ts` asserts row state, not markup, so it is not extended. The check for this step is the type check:

```sh
npm run typecheck
```

### ✅ Step 3: Update Documentation (always the last step)

Landed: the three `docs/architecture.md` replacements: the Jira mark sentence, the GitHub mark sentence, and `JiraIcon.tsx` / `GitHubIcon.tsx` in the folder layout. `npm run typecheck` passed.

- **Files:** `docs/architecture.md`
- **Change:** Say that the Jira button carries the Jira mark and the two GitHub buttons carry the GitHub mark, and list the two new files. Apply the fenced blocks in **Documentation Update** below.

**Code**

Apply the before/after blocks in Documentation Update. The two sentences added to `docs/architecture.md` are:

```markdown
The Jira button is under New chat in the left menu, or in the chat header when the workspace has one repo. It shows the Jira mark beside the word.
```

```markdown
A button for each shows in the left menu, or in the chat header when the workspace has one repo, only while its token is saved. Each shows the GitHub mark beside the words.
```

## Edge Cases
- The repos token is not saved: Pull requests is not rendered, in the menu or the header. No empty mark.
- The Projects token is not saved: Projects is not rendered. Same for both surfaces.
- One repo, no side agent: the left menu is hidden. The marks show on the header buttons. `RepoPanes` passes the callbacks only in that case.
- Several repos: the header callbacks are null, so the header does not draw a second copy. The marks are on the menu.
- One repo while a reviewer or architect row is up: the menu is shown and the header callbacks are null. The marks follow the buttons into the menu. That move already exists.
- The pane is open: the menu button has `aria-current="page"`. `fill: currentColor` turns the mark accent with the label. The header is not on screen then.
- System, light, and dark: the mark uses the button's text color. It is not painted Jira blue or GitHub black, which would disappear on a dark panel or fight the accent state.
- `mark-btn` must not set `width: 100%`. The menu stretches its children. A width on the shared class would stretch the header buttons across the spacer.
- The SVG stays `aria-hidden="true"`. The accessible name remains the visible words. Do not add `aria-label` that repeats them.
- New chat and Rules stay text. The pane headings stay text.
- Reduced motion: the marks do not animate.

## Testing Checklist
- [x] `npm run typecheck` passes
- [x] With two or more repos, the left menu shows the Jira mark beside Jira and the GitHub mark beside Pull requests, both centered in the existing pills
- [x] With the Projects token saved, Projects shows the same GitHub mark. Without that token, the button is absent
- [x] Without the repos token, Pull requests is absent
- [x] Opening Jira, Pull requests, or Projects still switches panes, and the open button's mark turns accent with the label
- [x] With one repo, the same marks appear in the chat header, and the left menu is absent
- [x] New chat, Rules, Reset, Setup, and the Cursor icons are unchanged
- [x] System, light, and dark: the marks stay visible and match the label color

## Files to Modify
- ✅ `src/renderer/chat/JiraIcon.tsx`
- ✅ `src/renderer/chat/GitHubIcon.tsx`
- ✅ `src/renderer/styles.css`
- ✅ `src/renderer/sidebar/RepoSidebar.tsx`
- ✅ `src/renderer/chat/Chat.tsx`
- ✅ `docs/architecture.md`

## Implementation Order
1. Step 1
2. Step 2
3. Step 3 (Update Documentation, always last)

## Documentation Update

### Step 3: Update Documentation (always the last step)

**Affected documents**

| Document | What changes | Status |
|----------|--------------|--------|
| `docs/architecture.md` | Name the marks on the Jira, Pull requests, and Projects buttons, and add the two icon files to the folder layout | done |

**Edits**

`docs/architecture.md` (Renderer structure, Jira tickets bullet: replace the sentence that starts "The Jira button is under New chat")

Before

```markdown
The Jira button is under New chat in the left menu, or in the chat header when the workspace has one repo.
```

After

```markdown
The Jira button is under New chat in the left menu, or in the chat header when the workspace has one repo. It shows the Jira mark beside the word.
```

`docs/architecture.md` (Renderer structure, GitHub bullet: replace the sentence that starts "A button for each shows")

Before

```markdown
A button for each shows in the left menu, or in the chat header when the workspace has one repo, only while its token is saved.
```

After

```markdown
A button for each shows in the left menu, or in the chat header when the workspace has one repo, only while its token is saved. Each shows the GitHub mark beside the words.
```

`docs/architecture.md` (Folder layout, the `chat/` lines)

Before

```text
                            BeerGlass.tsx, FlyingBird.tsx, CursorIcon.tsx, fruits.ts
```

After

```text
                            BeerGlass.tsx, FlyingBird.tsx, CursorIcon.tsx,
                            JiraIcon.tsx, GitHubIcon.tsx, fruits.ts
```

**Not affected**
- `docs/ipc-contract.md`: no change, because no channel, schema, or error shape changes.
- `docs/session-and-questions.md`: no change, because the session, the agent run, and questions are untouched.
- `docs/decisions.md`: no change, because this does not make or contradict a decision. The marks are local SVG, as `CursorIcon` is under D-20.
- `README.md`: no change, because how to run, build, and configure the app is the same, and the README does not describe this button chrome.
- `docs/README.md`: no change, because Status already names the Jira list and the GitHub sections and does not describe button chrome.

**Open questions**
- None.
