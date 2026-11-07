// What the preview page is asked to show: the query main puts on the page URL.
export type PreviewTarget = { repo: string; path: string };

export function previewTarget(search: string): PreviewTarget | null {
  const params = new URLSearchParams(search);
  const repo = params.get("repo");
  const path = params.get("path");
  if (params.get("view") !== "markdown" || repo === null || repo === "" || path === null || path === "") return null;
  return { repo, path };
}
