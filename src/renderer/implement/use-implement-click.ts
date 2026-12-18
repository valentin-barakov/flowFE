import { useState } from "react";
import type { ImplementInput } from "./types.js";

/** Runs Implement for one card at a time. `busyId` is the card that is loading, so its button can say so. */
export function useImplementClick(
  onImplement: (input: ImplementInput) => Promise<string | null>,
  setNotice: (notice: string | null) => void,
) {
  const [busyId, setBusyId] = useState<string | null>(null);

  async function click(id: string, input: ImplementInput): Promise<void> {
    if (busyId !== null) return;
    setBusyId(id);
    setNotice(null);
    const message = await onImplement(input);
    setBusyId(null);
    if (message !== null) setNotice(message);
  }

  return { busyId, click };
}
