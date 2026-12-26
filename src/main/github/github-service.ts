// GitHub pull requests and Projects for the signed-in account. Main process only.
// Mango only reads. The window never sees a token.
import path from "node:path";
import {
  ENOUGH_ITEMS,
  GITHUB_API_ORIGIN,
  isRepoFullName,
  ITEM_PAGE_SIZE,
  itemUrl,
  MAX_ITEM_PAGES,
  MAX_REPO_PAGES,
  MAX_SELECTED_PROJECTS,
  MAX_SELECTED_REPOS,
  nextLink,
  PR_PAGE_SIZE,
  PROJECT_ID,
  type GithubItemKind,
  type GithubTokenKind,
} from "../../shared/github.js";
import { isSavedReviewPath, readReviewVerdict } from "./pr-review-file.js";
import type {
  GithubItem,
  GithubItemsResult,
  GithubPrsResult,
  GithubProjectRef,
  GithubProjectsResult,
  GithubRepo,
  GithubReposResult,
  GithubStatus,
} from "../../shared/ipc.js";
import type { TicketContext } from "../../shared/implement.js";
import type { SecretBox } from "../store/settings-store.js";
import { createGithubClient } from "./github-client.js";
import { GithubError, httpFailure, unreadable } from "./github-error.js";
import {
  clip,
  parseItemsPage,
  parsePrsResponse,
  parseProjectsResponse,
  parseRepoRows,
  parseTicketResponse,
  parseUserLogin,
  parseViewerLogin,
} from "./github-parse.js";
import {
  ITEMS_QUERY,
  PRS_QUERY,
  PROJECTS_QUERY,
  REPOS_URL,
  TICKET_COMMENTS,
  TICKET_QUERY,
  TOKEN_PAGES,
  USER_URL,
  VIEWER_QUERY,
} from "./github-queries.js";
import { createGithubStore } from "./github-store.js";

export { GithubError };
export { parseItemsPage, parsePrsResponse, parseProjectsResponse, parseRepoRows };

export type GithubService = {
  status(): GithubStatus;
  /** Checks the token with GET /user. A rejected token is not saved. */
  saveRepoToken(input: { token: string }): Promise<GithubStatus>;
  /** Removes the repos token and the picked repos. */
  clearRepoToken(): GithubStatus;
  /** Checks the token with a GraphQL viewer query. A rejected token is not saved. */
  saveProjectToken(input: { token: string }): Promise<GithubStatus>;
  /** Removes the Projects token and the picked projects. */
  clearProjectToken(): GithubStatus;
  repos(): Promise<GithubReposResult>;
  selectRepos(input: { repos: string[] }): GithubStatus;
  /** Saves the folder for PR reviews, or null for the default. Only main calls this with a path. */
  setReviewsDir(input: { dir: string | null }): GithubStatus;
  prs(input: { repo: string }): Promise<GithubPrsResult>;
  projects(): Promise<GithubProjectsResult>;
  selectProjects(input: { projects: GithubProjectRef[] }): GithubStatus;
  projectItems(input: {
    projectId: string;
    cursor?: string | undefined;
  }): Promise<GithubItemsResult>;
  open(input: { repo: string; kind: GithubItemKind; number: number }): Promise<void>;
  /** The full issue or pull request for the Implement prompt. */
  ticket(input: { repo: string; kind: GithubItemKind; number: number }): Promise<TicketContext>;
  /** Opens the saved review in the markdown preview. */
  openReview(input: { repo: string; number: number }): Promise<void>;
  /** True when the review is saved in the reviews folder. Reads the disk only, never GitHub. */
  reviewReady(input: { repo: string; number: number }): {
    ready: boolean;
    verdict: "yes" | "no" | null;
  };
  openTokenPage(input: { kind: GithubTokenKind }): Promise<void>;
};

export type GithubOptions = {
  userDataDir: string;
  secrets: SecretBox;
  openExternal(url: string): Promise<void>;
  /** Absolute path of the saved review, or null when there is none. `reviewsDir` is the picked folder. */
  reviewFile?(repo: string, number: number, reviewsDir: string | null): string | null;
  /** The workspace repo name whose origin is `repo`, or null when the workspace has no such checkout. */
  localRepoName?(repo: string): string | null;
  /**
   * Opens the saved review in the markdown preview.
   * `repo` is the workspace checkout name. `file` is the absolute path `reviewFile` found.
   */
  openMarkdown?(repo: string, file: string): void;
  fetch?: typeof globalThis.fetch;
};

export function createGithubService(options: GithubOptions): GithubService {
  const { load, save } = createGithubStore({
    userDataDir: options.userDataDir,
    secrets: options.secrets,
  });
  const { send, readJson, graphql } = createGithubClient(options.fetch ?? globalThis.fetch);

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

  function requireRepoToken(): string {
    const token = load().repoToken;
    if (token === null) {
      throw new GithubError(
        "not_ready",
        "Add a GitHub token for pull requests in Setup.",
        false,
      );
    }
    return token;
  }

  function requireProjectToken(): string {
    const token = load().projectToken;
    if (token === null) {
      throw new GithubError("not_ready", "Add a GitHub token for projects in Setup.", false);
    }
    return token;
  }

  async function saveRepoToken(input: { token: string }): Promise<GithubStatus> {
    const token = input.token.trim();
    if (token === "") throw new GithubError("invalid_input", "Paste a token.", false);
    const response = await send(token, USER_URL);
    if (!response.ok) throw httpFailure(response);
    const login = parseUserLogin(await readJson(response));
    if (login === null) throw unreadable();
    save({ ...load(), repoToken: token, repoLogin: login });
    return status();
  }

  function clearRepoToken(): GithubStatus {
    const data = load();
    if (data.repoToken === null && data.repoLogin === null && data.selectedRepos.length === 0) {
      return status();
    }
    save({ ...data, repoToken: null, repoLogin: null, selectedRepos: [] });
    return status();
  }

  async function saveProjectToken(input: { token: string }): Promise<GithubStatus> {
    const token = input.token.trim();
    if (token === "") throw new GithubError("invalid_input", "Paste a token.", false);
    const data = await graphql(token, "read:project", VIEWER_QUERY, {});
    const login = parseViewerLogin(data);
    if (login === null) throw unreadable();
    save({ ...load(), projectToken: token, projectLogin: login });
    return status();
  }

  function clearProjectToken(): GithubStatus {
    const data = load();
    if (
      data.projectToken === null &&
      data.projectLogin === null &&
      data.selectedProjects.length === 0
    ) {
      return status();
    }
    save({ ...data, projectToken: null, projectLogin: null, selectedProjects: [] });
    return status();
  }

  async function repos(): Promise<GithubReposResult> {
    const token = requireRepoToken();
    const found: GithubRepo[] = [];
    let url: string | null = REPOS_URL;
    let pages = 0;
    while (url !== null && pages < MAX_REPO_PAGES) {
      const response: Response = await send(token, url);
      if (!response.ok) throw httpFailure(response);
      const body = await readJson(response);
      if (!Array.isArray(body)) throw unreadable();
      found.push(...parseRepoRows(body));
      pages += 1;
      url = nextApiLink(response.headers.get("link"));
    }
    return { repos: found, truncated: url !== null };
  }

  function selectRepos(input: { repos: string[] }): GithubStatus {
    requireRepoToken();
    const data = load();
    const names = [...new Set(input.repos)];
    if (names.length > MAX_SELECTED_REPOS) {
      throw new GithubError(
        "invalid_input",
        `Pick at most ${MAX_SELECTED_REPOS} repositories.`,
        false,
      );
    }
    if (!names.every((name) => isRepoFullName(name))) {
      throw new GithubError("invalid_input", "Unknown repository.", false);
    }
    save({ ...data, selectedRepos: names });
    return status();
  }

  function setReviewsDir(input: { dir: string | null }): GithubStatus {
    if (input.dir !== null && !path.isAbsolute(input.dir)) {
      throw new GithubError("invalid_input", "Choose a folder.", false);
    }
    save({ ...load(), reviewsDir: input.dir });
    return status();
  }

  async function prs(input: { repo: string }): Promise<GithubPrsResult> {
    const token = requireRepoToken();
    if (!isRepoFullName(input.repo) || !load().selectedRepos.includes(input.repo)) {
      throw new GithubError("invalid_input", "Pick that repository in Setup first.", false);
    }
    const [owner, name] = input.repo.split("/");
    const data = await graphql(token, "repo", PRS_QUERY, {
      owner,
      name,
      first: PR_PAGE_SIZE,
    });
    const page = parsePrsResponse(data);
    if (page === null) throw unreadable();
    if (page === "missing") {
      throw new GithubError(
        "not_found",
        "GitHub could not find that repository for this token.",
        false,
      );
    }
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
  }

  async function projects(): Promise<GithubProjectsResult> {
    const token = requireProjectToken();
    const data = await graphql(token, "read:project", PROJECTS_QUERY, {});
    const list = parseProjectsResponse(data);
    if (list === null) throw unreadable();
    return { projects: list };
  }

  function selectProjects(input: { projects: GithubProjectRef[] }): GithubStatus {
    requireProjectToken();
    const data = load();
    const unique = new Map<string, GithubProjectRef>();
    for (const project of input.projects) {
      if (!PROJECT_ID.test(project.id)) {
        throw new GithubError("invalid_input", "Unknown project.", false);
      }
      unique.set(project.id, { id: project.id, title: clip(project.title, 200) });
    }
    if (unique.size > MAX_SELECTED_PROJECTS) {
      throw new GithubError(
        "invalid_input",
        `Pick at most ${MAX_SELECTED_PROJECTS} projects.`,
        false,
      );
    }
    save({ ...data, selectedProjects: [...unique.values()] });
    return status();
  }

  async function projectItems(input: {
    projectId: string;
    cursor?: string | undefined;
  }): Promise<GithubItemsResult> {
    const token = requireProjectToken();
    if (!load().selectedProjects.some((project) => project.id === input.projectId)) {
      throw new GithubError("invalid_input", "Pick that project in Setup first.", false);
    }
    const items: GithubItem[] = [];
    let cursor: string | null = input.cursor ?? null;
    let more = true;
    let pages = 0;
    while (more && pages < MAX_ITEM_PAGES && items.length < ENOUGH_ITEMS) {
      const data = await graphql(token, "read:project", ITEMS_QUERY, {
        id: input.projectId,
        first: ITEM_PAGE_SIZE,
        after: cursor,
      });
      const page = parseItemsPage(data);
      if (page === null) throw unreadable();
      if (page === "missing") {
        throw new GithubError(
          "not_found",
          "GitHub could not find that project for this token.",
          false,
        );
      }
      items.push(...page.items);
      pages += 1;
      cursor = page.endCursor;
      more = page.hasNext && page.endCursor !== null;
    }
    return {
      items,
      ...(more && cursor !== null ? { nextCursor: cursor } : {}),
    };
  }

  async function open(input: {
    repo: string;
    kind: GithubItemKind;
    number: number;
  }): Promise<void> {
    const data = load();
    if (data.repoToken === null && data.projectToken === null) {
      throw new GithubError("not_ready", "Add a GitHub token in Setup.", false);
    }
    const url = itemUrl(input.repo, input.kind, input.number);
    if (url === null) {
      throw new GithubError("invalid_input", "Unknown pull request or issue.", false);
    }
    await browse(url);
  }

  async function ticket(input: { repo: string; kind: GithubItemKind; number: number }): Promise<TicketContext> {
    if (itemUrl(input.repo, input.kind, input.number) === null) {
      throw new GithubError("invalid_input", "Unknown pull request or issue.", false);
    }
    const data = load();
    const token = data.repoToken ?? data.projectToken;
    if (token === null) throw new GithubError("not_ready", "Add a GitHub token in Setup.", false);
    const scope = data.repoToken !== null ? "repo" : "read:project";
    const [owner, name] = input.repo.split("/");
    const answer = await graphql(token, scope, TICKET_QUERY, {
      owner,
      name,
      number: input.number,
      comments: TICKET_COMMENTS,
    });
    const parsed = parseTicketResponse(answer, input.repo, input.number);
    if (parsed === null) throw unreadable();
    if (parsed === "missing") {
      throw new GithubError("not_found", "GitHub could not find that item for this token.", false);
    }
    return parsed;
  }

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

  async function openTokenPage(input: { kind: GithubTokenKind }): Promise<void> {
    const url = Object.hasOwn(TOKEN_PAGES, input.kind) ? TOKEN_PAGES[input.kind] : undefined;
    if (url === undefined) {
      throw new GithubError("invalid_input", "Unknown token page.", false);
    }
    await browse(url);
  }

  async function browse(url: string): Promise<void> {
    try {
      await options.openExternal(url);
    } catch {
      throw new GithubError("io_error", "Could not open the browser.", true);
    }
  }

  return {
    status,
    saveRepoToken,
    clearRepoToken,
    saveProjectToken,
    clearProjectToken,
    repos,
    selectRepos,
    setReviewsDir,
    prs,
    projects,
    selectProjects,
    projectItems,
    open,
    ticket,
    openReview,
    reviewReady,
    openTokenPage,
  };
}

function savedReview(file: string | null, number: number): boolean {
  return file !== null && isSavedReviewPath(file, number);
}

/** `ready` when the path is a saved review. `verdict` is the Yes or No at the top of that file. */
function reviewMark(
  file: string | null,
  number: number,
): { hasReview: boolean; ready: boolean; verdict: "yes" | "no" | null } {
  const ready = savedReview(file, number);
  return {
    hasReview: ready,
    ready,
    verdict: ready && file !== null ? readReviewVerdict(file) : null,
  };
}

/** The `Link` next page, but only when it is on api.github.com. */
function nextApiLink(header: string | null): string | null {
  const next = nextLink(header);
  if (next === null) return null;
  try {
    return new URL(next).origin === GITHUB_API_ORIGIN ? next : null;
  } catch {
    return null;
  }
}
