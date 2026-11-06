/** Fixed context window. The SDK does not report a per-model limit. */
export const CONTEXT_WINDOW_TOKENS = 200_000;

/** Share of the window still free, from 0 to 1. `null` means no usage has been reported. */
export function remainingFraction(inputTokens: number | null): number {
  if (inputTokens === null) return 1;
  if (!Number.isFinite(inputTokens) || inputTokens <= 0) return 1;
  const used = inputTokens / CONTEXT_WINDOW_TOKENS;
  if (used >= 1) return 0;
  return 1 - used;
}

/** `remainingFraction` as a whole percent from 0 to 100. */
export function remainingPercent(inputTokens: number | null): number {
  return Math.round(remainingFraction(inputTokens) * 100);
}
