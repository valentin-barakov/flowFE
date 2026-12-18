// Turns a GitHub JSON answer into the shapes the window sees. A bad row is skipped. A bad page is null.
import { z } from "zod";
import { ciState, isDoneStatus, isRepoFullName, itemUrl, PROJECT_ID, reviewState } from "../../shared/github.js";
import { TICKET_LIMITS, type TicketContext } from "../../shared/implement.js";
import type { GithubItem, GithubPr, GithubPrsResult, GithubProjectRef, GithubRepo } from "../../shared/ipc.js";

const UserSchema = z.object({ login: z.string().min(1).max(100) });
const ViewerSchema = z.object({ viewer: UserSchema });

const ApiRepoSchema = z.object({
  full_name: z.string(),
  private: z.boolean().nullish(),
  archived: z.boolean().nullish(),
});

const PrNodeSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().nullish(),
  isDraft: z.boolean().nullish(),
  updatedAt: z.string().nullish(),
  author: z.object({ login: z.string() }).nullish(),
  headRefName: z.string().nullish(),
  baseRefName: z.string().nullish(),
  reviewDecision: z.string().nullish(),
  viewerLatestReview: z.object({ state: z.string() }).nullish(),
  commits: z
    .object({
      nodes: z
        .array(
          z
            .object({
              commit: z
                .object({
                  statusCheckRollup: z.object({ state: z.string() }).nullish(),
                })
                .nullish(),
            })
            .nullish(),
        )
        .nullish(),
    })
    .nullish(),
});

const PrsDataSchema = z.object({
  repository: z
    .object({
      pullRequests: z.object({
        totalCount: z.number().int().min(0),
        nodes: z.array(z.unknown()).nullish(),
      }),
    })
    .nullable(),
});

const ProjectNodeSchema = z.object({
  id: z.string(),
  title: z.string().nullish(),
  closed: z.boolean().nullish(),
});

const ProjectsDataSchema = z.object({
  viewer: z.object({
    projectsV2: z.object({ nodes: z.array(z.unknown()).nullish() }),
  }),
});

const ItemContentSchema = z.object({
  __typename: z.string(),
  number: z.number().int().positive().nullish(),
  title: z.string().nullish(),
  state: z.string().nullish(),
  repository: z.object({ nameWithOwner: z.string() }).nullish(),
});

const ItemNodeSchema = z.object({
  id: z.string(),
  status: z.object({ name: z.string().nullish() }).nullish(),
  content: ItemContentSchema.nullish(),
});

const ItemsDataSchema = z.object({
  node: z
    .object({
      items: z
        .object({
          pageInfo: z.object({
            hasNextPage: z.boolean(),
            endCursor: z.string().nullish(),
          }),
          nodes: z.array(z.unknown()).nullish(),
        })
        .optional(),
    })
    .nullable(),
});

/** The login from GET /user, or null when the body is not that shape. */
export function parseUserLogin(data: unknown): string | null {
  const user = UserSchema.safeParse(data);
  return user.success ? user.data.login : null;
}

/** The login from a GraphQL viewer query, or null when the body is not that shape. */
export function parseViewerLogin(data: unknown): string | null {
  const viewer = ViewerSchema.safeParse(data);
  return viewer.success ? viewer.data.viewer.login : null;
}

/** Rows that do not parse, or whose name is odd, are skipped. */
export function parseRepoRows(rows: readonly unknown[]): GithubRepo[] {
  const repos: GithubRepo[] = [];
  for (const raw of rows) {
    const row = ApiRepoSchema.safeParse(raw);
    if (!row.success || !isRepoFullName(row.data.full_name)) continue;
    repos.push({
      fullName: row.data.full_name,
      private: row.data.private === true,
      archived: row.data.archived === true,
    });
  }
  return repos;
}

/** `null` when the answer is not the expected shape, `"missing"` when the repo is not visible to the token. */
export function parsePrsResponse(data: unknown): Omit<GithubPrsResult, "checkout"> | "missing" | null {
  const parsed = PrsDataSchema.safeParse(data);
  if (!parsed.success) return null;
  const repository = parsed.data.repository;
  if (repository === null) return "missing";
  const prs: GithubPr[] = [];
  for (const raw of repository.pullRequests.nodes ?? []) {
    const node = PrNodeSchema.safeParse(raw);
    if (!node.success) continue;
    const row = node.data;
    prs.push({
      number: row.number,
      title: clip(row.title ?? "", 500),
      author: clip(row.author?.login ?? "", 100),
      headRefName: clip(row.headRefName ?? "", 200),
      baseRefName: clip(row.baseRefName ?? "", 200),
      isDraft: row.isDraft === true,
      updatedAt: clip(row.updatedAt ?? "", 60),
      review: reviewState(row.reviewDecision),
      approvedByYou: row.viewerLatestReview?.state === "APPROVED",
      ci: ciState(row.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state),
      hasReview: false,
      verdict: null,
    });
  }
  return { prs, total: repository.pullRequests.totalCount };
}

/** Open personal projects only. A closed project or an odd id is skipped. */
export function parseProjectsResponse(data: unknown): GithubProjectRef[] | null {
  const parsed = ProjectsDataSchema.safeParse(data);
  if (!parsed.success) return null;
  const projects: GithubProjectRef[] = [];
  for (const raw of parsed.data.viewer.projectsV2.nodes ?? []) {
    const node = ProjectNodeSchema.safeParse(raw);
    if (!node.success || node.data.closed === true || !PROJECT_ID.test(node.data.id)) continue;
    projects.push({ id: node.data.id, title: clip(node.data.title ?? "", 200) });
  }
  return projects;
}

/**
 * One page of project items. Closed or merged issues and pull requests, and items whose Status
 * is a done name, are dropped. Drafts are kept. `"missing"` when the id is not a project.
 */
export function parseItemsPage(
  data: unknown,
): { items: GithubItem[]; hasNext: boolean; endCursor: string | null } | "missing" | null {
  const parsed = ItemsDataSchema.safeParse(data);
  if (!parsed.success) return null;
  const items = parsed.data.node?.items;
  if (items === undefined) return "missing";
  const kept: GithubItem[] = [];
  for (const raw of items.nodes ?? []) {
    const item = toItem(raw);
    if (item !== null) kept.push(item);
  }
  return {
    items: kept,
    hasNext: items.pageInfo.hasNextPage,
    endCursor: items.pageInfo.endCursor ?? null,
  };
}

function toItem(raw: unknown): GithubItem | null {
  const node = ItemNodeSchema.safeParse(raw);
  if (!node.success) return null;
  const content = node.data.content;
  if (content === null || content === undefined) return null;
  const status = clip(node.data.status?.name ?? "", 100);
  if (isDoneStatus(status)) return null;
  const id = clip(node.data.id, 200);
  const title = clip(content.title ?? "", 500);
  if (id === "") return null;
  if (content.__typename === "DraftIssue") {
    return { id, kind: "draft", repo: null, number: null, title, status };
  }
  if (content.__typename !== "Issue" && content.__typename !== "PullRequest") return null;
  if (content.state !== "OPEN") return null;
  const repo = content.repository?.nameWithOwner;
  const number = content.number;
  if (repo === undefined || repo === null || !isRepoFullName(repo)) return null;
  if (number === undefined || number === null) return null;
  return {
    id,
    kind: content.__typename === "PullRequest" ? "pr" : "issue",
    repo,
    number,
    title,
    status,
  };
}

const CommentNodeSchema = z.object({
  author: z.object({ login: z.string() }).nullish(),
  body: z.string().nullish(),
  createdAt: z.string().nullish(),
});
const TicketNodeSchema = z.object({
  __typename: z.string(),
  title: z.string().nullish(),
  body: z.string().nullish(),
  state: z.string().nullish(),
  labels: z.object({ nodes: z.array(z.object({ name: z.string() }).nullish()).nullish() }).nullish(),
  assignees: z.object({ nodes: z.array(z.object({ login: z.string() }).nullish()).nullish() }).nullish(),
  comments: z.object({ nodes: z.array(CommentNodeSchema.nullish()).nullish() }).nullish(),
});
const TicketDataSchema = z.object({
  repository: z.object({ issueOrPullRequest: TicketNodeSchema.nullable() }).nullable(),
});

export function parseTicketResponse(data: unknown, repo: string, number: number): TicketContext | "missing" | null {
  const parsed = TicketDataSchema.safeParse(data);
  if (!parsed.success) return null;
  const node = parsed.data.repository?.issueOrPullRequest;
  if (node === null || node === undefined) return "missing";
  const kind = node.__typename === "PullRequest" ? "pr" : "issue";
  const url = itemUrl(repo, kind, number);
  if (url === null) return null;
  return {
    source: "github",
    key: `${repo}#${number}`,
    url,
    title: clip(node.title ?? "", TICKET_LIMITS.title),
    type: kind === "pr" ? "Pull request" : "Issue",
    status: clip(node.state ?? "", TICKET_LIMITS.status),
    priority: "",
    assignee: clip((node.assignees?.nodes ?? []).flatMap((a) => (a ? [a.login] : [])).join(", "), TICKET_LIMITS.assignee),
    labels: (node.labels?.nodes ?? []).flatMap((l) => (l ? [clip(l.name, TICKET_LIMITS.label)] : [])).slice(0, TICKET_LIMITS.labels),
    description: clip(node.body ?? "", TICKET_LIMITS.description),
    comments: (node.comments?.nodes ?? [])
      .flatMap((c) => (c ? [c] : []))
      .slice(-TICKET_LIMITS.recentComments)
      .map((c) => ({
        author: clip(c.author?.login ?? "", TICKET_LIMITS.commentAuthor),
        at: (c.createdAt ?? "").slice(0, 10),
        text: clip(c.body ?? "", TICKET_LIMITS.comment),
      })),
    subtasks: [],
  };
}

export function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}
