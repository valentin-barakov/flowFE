// Checks the markdown preview pieces. No Electron and no network.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/markdown-open-check.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import test, { after } from "node:test";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  MARKDOWN_MAX_BYTES,
  MarkdownError,
  locateWorkspaceMarkdown,
  markdownSource,
  readRepoMarkdown,
  resolveRepoMarkdown,
  type MarkdownRequest,
} from "../src/main/markdown/read-repo-markdown.ts";
import { senderAllowed } from "../src/main/sender-policy.ts";
import { COMMANDS } from "../src/shared/ipc.ts";
import { isLocalMarkdownPath, MARKDOWN_PATH_MAX, markdownPathFromHref, splitLocalMarkdown } from "../src/shared/local-markdown.ts";
import { codeRefFromHref, parseCodePath, splitLocalCode } from "../src/shared/local-code.ts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { markdownOptions } from "../src/renderer/markdown/markdown-config.ts";
import { previewTarget } from "../src/renderer/markdown/preview-target.ts";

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

const base = mkdtempSync(path.join(tmpdir(), "mango-md-"));
const root = path.join(base, "workspace");
const repo = path.join(root, "repo");
const other = path.join(root, "other");
const outside = path.join(base, "outside");
mkdirSync(path.join(repo, "docs"), { recursive: true });
mkdirSync(path.join(repo, ".cursor", "plans"), { recursive: true });
mkdirSync(path.join(other, "docs"), { recursive: true });
mkdirSync(outside);
writeFileSync(path.join(repo, "docs", "a.md"), "# A\n");
writeFileSync(path.join(repo, "docs", "b.md"), "# B\n");
writeFileSync(path.join(repo, ".cursor", "plans", "p.plan.md"), "# Plan\n");
writeFileSync(path.join(repo, "notes.txt"), "text\n");
writeFileSync(path.join(repo, "big.md"), Buffer.alloc(MARKDOWN_MAX_BYTES + 1, 97));
writeFileSync(path.join(repo, "binary.md"), Buffer.from([35, 32, 0, 10]));
writeFileSync(path.join(other, "docs", "c.md"), "# C\n");
writeFileSync(path.join(outside, "secret.md"), "# Secret\n");
writeFileSync(path.join(root, "stray.md"), "# Stray\n\n[C](other/docs/c.md)\n");
mkdirSync(path.join(root, "plans"));
writeFileSync(path.join(root, "plans", "next.md"), "# Next\n");
writeFileSync(path.join(root, "loose.txt"), "text\n");
writeFileSync(path.join(root, "loose-big.md"), Buffer.alloc(MARKDOWN_MAX_BYTES + 1, 97));
symlinkSync(path.join(outside, "secret.md"), path.join(root, "loose-link.md"));
symlinkSync(path.join(root, "loose.txt"), path.join(root, "loose-text.md"));
writeFileSync(path.join(root, "shadow.md"), "# Shadow\n");
writeFileSync(path.join(repo, "shadow.md"), "# Shadow in repo\n");
symlinkSync(path.join(outside, "secret.md"), path.join(repo, "link.md"));
symlinkSync(outside, path.join(repo, "linkdir"));
symlinkSync(path.join(repo, "notes.txt"), path.join(repo, "notes-link.md"));

const reviews = path.join(root, "pr-reviews", "repo", "gh");
const otherReviews = path.join(root, "pr-reviews", "other", "gh");
mkdirSync(reviews, { recursive: true });
mkdirSync(otherReviews, { recursive: true });
writeFileSync(path.join(reviews, "69.md"), "# Review\n");
writeFileSync(path.join(reviews, "notes.txt"), "text\n");
writeFileSync(path.join(otherReviews, "1.md"), "# Other review\n");
writeFileSync(path.join(root, "pr-reviews", "loose.md"), "# Loose\n");
symlinkSync(path.join(outside, "secret.md"), path.join(reviews, "70.md"));

after(() => rmSync(base, { recursive: true, force: true }));

const workspace = { root, repos: [{ name: "repo", path: repo }, { name: "other", path: other }] };

function refused(request: MarkdownRequest, code: string): void {
  assert.throws(
    () => readRepoMarkdown(repo, request),
    (error: unknown) => error instanceof MarkdownError && error.code === code && error.retryable === false,
    `${request.path} should be ${code}`,
  );
}

function workspaceRefused(requestPath: string, code: string): void {
  assert.throws(
    () => locateWorkspaceMarkdown(workspace, repo, { path: requestPath }),
    (error: unknown) => error instanceof MarkdownError && error.code === code && error.retryable === false,
    `${requestPath} should be ${code}`,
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
  refused({ path: "../../outside/secret.md" }, "not_allowed");
  refused({ path: path.join(outside, "secret.md") }, "not_allowed");
  refused({ path: "link.md" }, "not_allowed");
  refused({ path: "linkdir/secret.md" }, "not_allowed");
  refused({ path: "../../outside/secret.md", from: "docs/a.md" }, "not_allowed");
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
  for (const channel of ["flow:markdown.open", "flow:chat.send", "flow:key.set", "flow:jira.issues", "flow:github.prs", "flow:github.pickReviewsDir", "flow:github.resetReviewsDir", "flow:cursor.open", "flow:cursor.openFile"] as const) {
    assert.equal(senderAllowed(channel, 2, ids), false, channel);
  }
  assert.equal(senderAllowed("flow:markdown.read", 3, ids), false);
  assert.equal(senderAllowed("flow:markdown.read", -1, { window: true, mainId: 1, previewId: -1 }), false);
  assert.equal(senderAllowed("flow:chat.send", 1, { window: false, mainId: 1, previewId: 2 }), false);
});

test("a clicked path is tried from the workspace folder first, then from the chat's repo", () => {
  assert.deepEqual(locateWorkspaceMarkdown(workspace, repo, { path: "other/docs/c.md" }), {
    repo: "other",
    relativePath: "docs/c.md",
  });
  assert.deepEqual(locateWorkspaceMarkdown(workspace, repo, { path: "repo/docs/a.md" }), {
    repo: "repo",
    relativePath: "docs/a.md",
  });
  assert.deepEqual(locateWorkspaceMarkdown(workspace, repo, { path: "docs/a.md" }), {
    repo: "repo",
    relativePath: "docs/a.md",
  });
  assert.deepEqual(locateWorkspaceMarkdown(workspace, repo, { path: path.join(other, "docs", "c.md") }), {
    repo: "other",
    relativePath: "docs/c.md",
  });
});

test("a markdown file in the workspace folder that no repo owns opens on the workspace folder", () => {
  // An agent chat works in the workspace folder, so its chat folder is the root.
  for (const chatFolder of [repo, root]) {
    for (const target of ["stray.md", path.join(root, "stray.md")]) {
      assert.deepEqual(locateWorkspaceMarkdown(workspace, chatFolder, { path: target }), {
        repo: ".",
        relativePath: "stray.md",
      });
    }
    assert.deepEqual(locateWorkspaceMarkdown(workspace, chatFolder, { path: "plans/next.md" }), {
      repo: ".",
      relativePath: "plans/next.md",
    });
  }
  // The preview reads "." from the workspace folder, and its links reach the repos in it.
  assert.match(readRepoMarkdown(root, { path: "stray.md" }).text, /^# Stray/);
  assert.equal(readRepoMarkdown(root, { path: "other/docs/c.md", from: "stray.md" }).relativePath, "other/docs/c.md");
});

test("the chat repo's file wins over a workspace file that no repo owns", () => {
  assert.deepEqual(locateWorkspaceMarkdown(workspace, repo, { path: "shadow.md" }), {
    repo: "repo",
    relativePath: "shadow.md",
  });
  assert.deepEqual(locateWorkspaceMarkdown(workspace, root, { path: "shadow.md" }), {
    repo: ".",
    relativePath: "shadow.md",
  });
});

test("a workspace file gets the same checks, and a path outside the workspace names that reason", () => {
  workspaceRefused("loose.txt", "not_allowed");
  workspaceRefused("loose-text.md", "not_allowed");
  workspaceRefused("loose-big.md", "invalid_input");
  workspaceRefused("plans", "not_allowed");
  for (const target of ["loose-link.md", "../outside/secret.md", path.join(outside, "secret.md")]) {
    assert.throws(
      () => locateWorkspaceMarkdown(workspace, repo, { path: target }),
      (error: unknown) =>
        error instanceof MarkdownError &&
        error.code === "not_allowed" &&
        error.message === "That file is outside the workspace.",
      target,
    );
  }
});

test("a clicked path outside the workspace, missing, or not markdown is refused", () => {
  workspaceRefused("../../outside/secret.md", "not_allowed");
  workspaceRefused("link.md", "not_allowed");
  workspaceRefused("linkdir/secret.md", "not_allowed");
  workspaceRefused(path.join(outside, "secret.md"), "not_allowed");
  workspaceRefused("docs/missing.md", "not_found");
  workspaceRefused("notes.txt", "not_allowed");
  workspaceRefused("repo/notes.txt", "not_allowed");
});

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
  assert.throws(
    () => locateWorkspaceMarkdown(withFolders, repo, { path: path.join(reviews, "70.md") }),
    notAllowed,
  );
  // No review folder owns it, but it is in the workspace folder.
  assert.deepEqual(locateWorkspaceMarkdown(withFolders, repo, { path: "pr-reviews/loose.md" }), {
    repo: ".",
    relativePath: "pr-reviews/loose.md",
  });
});

test("the preview reads \".\" from the workspace folder, with a review folder only when that folder is the repo", () => {
  const repoPath = (name: string): string => {
    assert.equal(name, "repo");
    return repo;
  };
  assert.deepEqual(markdownSource("repo", () => workspace, repoPath), { root: repo, hasReviews: true });
  assert.deepEqual(markdownSource(".", () => workspace, repoPath), { root, hasReviews: false });
  const single = { root: repo, repos: [{ name: ".", path: repo }] };
  assert.deepEqual(markdownSource(".", () => single, repoPath), { root: repo, hasReviews: true });
  // The folder a review of a repo named like the workspace would be in. No repo in the workspace owns it.
  const unowned = path.join(base, "pr-reviews", "workspace", "gh");
  mkdirSync(unowned, { recursive: true });
  writeFileSync(path.join(unowned, "5.md"), "# Unowned\n");
  assert.throws(
    () => readRepoMarkdown(root, { path: "../pr-reviews/workspace/gh/5.md", from: "stray.md" }),
    notAllowed,
  );
});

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
  assert.equal((render("`not a path` and `docs/a.unknownext`").match(/<a /g) ?? []).length, 0);
});

test("a code path with an optional line and column is split out of text", () => {
  assert.deepEqual(splitLocalCode("open src/main/ipc.ts:217:5 now"), [
    { kind: "text", value: "open " },
    { kind: "code", value: "src/main/ipc.ts:217:5", ref: { path: "src/main/ipc.ts", line: 217, col: 5 } },
    { kind: "text", value: " now" },
  ]);
  assert.deepEqual(splitLocalCode("see a.ts and b.tsx."), [
    { kind: "text", value: "see " },
    { kind: "code", value: "a.ts", ref: { path: "a.ts" } },
    { kind: "text", value: " and " },
    { kind: "code", value: "b.tsx", ref: { path: "b.tsx" } },
    { kind: "text", value: "." },
  ]);
});

test("a whole code path, and a link to one, carry the path and position; other things do not", () => {
  assert.deepEqual(parseCodePath("src/a.ts"), { path: "src/a.ts" });
  assert.deepEqual(parseCodePath("src/a.ts:12"), { path: "src/a.ts", line: 12 });
  assert.deepEqual(parseCodePath("src/a.ts:12:3"), { path: "src/a.ts", line: 12, col: 3 });
  assert.equal(parseCodePath("docs/a.md"), null);
  assert.equal(parseCodePath("src/a.unknownext"), null);
  assert.equal(parseCodePath("two words.ts"), null);
  assert.deepEqual(codeRefFromHref("src/a.ts:9:2"), { path: "src/a.ts", line: 9, col: 2 });
  assert.equal(codeRefFromHref("https://example.com/a.ts"), null);
  assert.equal(codeRefFromHref("docs/a.md"), null);
});

test("a bare code path, with or without a line, and an inline code path become links to the file", () => {
  const bare = render("open src/main/ipc.ts:217 now");
  assert.match(bare, /<a href="src\/main\/ipc\.ts:217">src\/main\/ipc\.ts:217<\/a>/);
  assert.match(render("see src/a.ts here"), /<a href="src\/a\.ts">src\/a\.ts<\/a>/);
  assert.match(render("Open `src/a.ts` now"), /<a href="src\/a\.ts"><code>src\/a\.ts<\/code><\/a>/);
});

test("a code path in a fence stays code, and a markdown path still opens the preview", () => {
  assert.doesNotMatch(render("```\nsrc/a.ts\n```\n"), /<a /);
  assert.match(render("see docs/a.md now"), /<a href="docs\/a\.md">/);
  // A bare http URL ending in a code extension stays a single plain link (gfm autolink), not a code button.
  const url = render("a https://example.com/x.ts b");
  assert.equal((url.match(/<a /g) ?? []).length, 1);
  assert.match(url, /href="https:\/\/example\.com\/x\.ts"/);
});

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
