// One spelling for comparing tool names. Providers differ: `run-review`, `run_review`, `mcp__flow__run_review`. No I/O.

/** Lower case, with `-` as `_`. Compare with `.includes("run_review")` and so on. */
export function normalizeToolName(name: string): string {
  return name.toLowerCase().replaceAll("-", "_");
}
