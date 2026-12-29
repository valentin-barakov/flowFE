/** The window used until a run reports its own. A Cursor chat always uses it: that SDK reports none. */
export const CONTEXT_WINDOW_TOKENS = 200_000;

/** Share of the window still free, from 0 to 1. `null` means no usage has been reported. */
export function remainingFraction(inputTokens: number | null, windowTokens: number = CONTEXT_WINDOW_TOKENS): number {
  if (inputTokens === null) return 1;
  if (!Number.isFinite(inputTokens) || inputTokens <= 0) return 1;
  const used = inputTokens / windowTokens;
  if (used >= 1) return 0;
  return 1 - used;
}

/** `remainingFraction` as a whole percent from 0 to 100. */
export function remainingPercent(inputTokens: number | null, windowTokens: number = CONTEXT_WINDOW_TOKENS): number {
  return Math.round(remainingFraction(inputTokens, windowTokens) * 100);
}

/**
 * Prompt of an empty chat: system prompt, rules and tool definitions. A chat with no
 * saved prompt starts the glass here once the first tokens stream, because the model
 * is already reading this much. Measured at 16 509 tokens for a one-line message.
 * Assumption: the same for every model. A real `usage` reading replaces it.
 */
export const BASELINE_PROMPT_TOKENS = 16_500;

/**
 * Live window estimate for one reply.
 * `prompt` is the last prompt size we trusted, or `null` when none is known.
 * `streamed` is the tokens added since then. Every `token-delta` is a chunk
 * of new context (words, tool arguments, tool results), so they are summed.
 */
export type ContextMeter = {
  prompt: number | null;
  streamed: number;
};

export function meterFrom(prompt: number | null): ContextMeter {
  return { prompt, streamed: 0 };
}

/**
 * Tokens the glass should show. `null` means nothing was sent yet, so the glass
 * stays full. With no known prompt the baseline stands in for it once tokens stream.
 */
export function meterTokens(meter: ContextMeter): number | null {
  if (meter.prompt === null && meter.streamed === 0) return null;
  return (meter.prompt ?? BASELINE_PROMPT_TOKENS) + meter.streamed;
}

/** One `token-delta`: new tokens in the context. */
export function applyTokenDelta(meter: ContextMeter, tokens: number): ContextMeter {
  if (!Number.isFinite(tokens) || tokens <= 0) return meter;
  const whole = Math.floor(tokens);
  if (whole <= 0) return meter;
  return { ...meter, streamed: meter.streamed + whole };
}

/**
 * Prompt size from one finished reply.
 * `calls` is how many model calls that reply made. The SDK reports one input
 * total for the whole reply, so more than one call means that total is their
 * sum. One call is the exact prompt and replaces the level. For more than one
 * call the average is only a lower bound (the prompt grows through the reply),
 * so it can raise the level but never lower it.
 * An average that still empties the glass, while the meter is under the window
 * and less than half that average, is not a prompt size either, so the meter
 * keeps the level it already had.
 *
 * A zero, or a count below what this reply already streamed, is a partial
 * report, so the meter keeps its level.
 * Only a completed summary shrinks the prompt on purpose (`meterFrom(null)`).
 * `calls` must be the number of model calls behind `inputTokens`. A total with
 * no call count is read as one prompt.
 */
export function applyPrompt(
  meter: ContextMeter,
  inputTokens: number,
  calls = 1,
  windowTokens: number = CONTEXT_WINDOW_TOKENS,
): ContextMeter {
  if (!Number.isFinite(inputTokens) || inputTokens < 0) return meter;
  const count = Number.isFinite(calls) && calls > 1 ? Math.floor(calls) : 1;
  const next = Math.floor(count === 1 ? inputTokens : inputTokens / count);
  const tracked = meterTokens(meter) ?? 0;
  if (next <= 0 || next < meter.streamed) return meter;
  const summed =
    next >= windowTokens && tracked < windowTokens && next > Math.max(tracked, 1) * 2;
  if (!summed) {
    const level = count === 1 ? next : Math.max(next, tracked);
    if (meter.prompt === level && meter.streamed === 0) return meter;
    return { prompt: level, streamed: 0 };
  }
  if (meter.prompt === null && tracked >= windowTokens) return meterFrom(null);
  if (meter.prompt !== null && tracked >= windowTokens) return meterFrom(meter.prompt);
  return meter;
}
