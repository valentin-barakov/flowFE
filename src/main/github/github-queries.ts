// The only GitHub requests Mango sends, and the two token pages it may open. Main process only.
import { GITHUB_API_ORIGIN, type GithubTokenKind } from "../../shared/github.js";
import { TICKET_LIMITS } from "../../shared/implement.js";

export const REQUEST_TIMEOUT_MS = 20_000;
export const GRAPHQL_URL = `${GITHUB_API_ORIGIN}/graphql`;
export const USER_URL = `${GITHUB_API_ORIGIN}/user`;
export const REPOS_URL = `${GITHUB_API_ORIGIN}/user/repos?per_page=100&sort=full_name&affiliation=owner,collaborator,organization_member`;

/** The only pages the window can ask main to open besides an item. A kind that is not a key here is refused. */
export const TOKEN_PAGES: Record<GithubTokenKind, string> = {
  repos: "https://github.com/settings/tokens/new?scopes=repo&description=Mango%20pull%20requests",
  projects: "https://github.com/settings/tokens/new?scopes=read:project&description=Mango%20projects",
};

export const VIEWER_QUERY = "query { viewer { login } }";

export const PRS_QUERY = `query($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: $first, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        number
        title
        isDraft
        updatedAt
        author { login }
        headRefName
        baseRefName
        reviewDecision
        viewerLatestReview { state }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`;

export const PROJECTS_QUERY = "query { viewer { projectsV2(first: 50) { nodes { id title number closed } } } }";

export const ITEMS_QUERY = `query($id: ID!, $first: Int!, $after: String) {
  node(id: $id) {
    ... on ProjectV2 {
      items(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          status: fieldValueByName(name: "Status") {
            ... on ProjectV2ItemFieldSingleSelectValue { name }
          }
          content {
            __typename
            ... on Issue { number title state repository { nameWithOwner } }
            ... on PullRequest { number title state repository { nameWithOwner } }
            ... on DraftIssue { title }
          }
        }
      }
    }
  }
}`;

export const TICKET_COMMENTS = TICKET_LIMITS.recentComments;

export const TICKET_QUERY = `query($owner: String!, $name: String!, $number: Int!, $comments: Int!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $number) {
      __typename
      ... on Issue {
        title body state
        labels(first: 20) { nodes { name } }
        assignees(first: 5) { nodes { login } }
        comments(last: $comments) { nodes { author { login } body createdAt } }
      }
      ... on PullRequest {
        title body state
        labels(first: 20) { nodes { name } }
        assignees(first: 5) { nodes { login } }
        comments(last: $comments) { nodes { author { login } body createdAt } }
      }
    }
  }
}`;
