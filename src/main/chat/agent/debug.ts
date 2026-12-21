const DEBUG_STARTED = Date.now();

/** Set FLOW_DEBUG_CONTEXT=1 to print every raw context reading while the glass is being tuned. */
export function debugContext(
  label: string,
  detail: Record<string, unknown>,
): void {
  if (process.env.FLOW_DEBUG_CONTEXT !== "1") return;
  console.log(
    `[context +${Date.now() - DEBUG_STARTED}ms] ${label}`,
    JSON.stringify(detail),
  );
}
