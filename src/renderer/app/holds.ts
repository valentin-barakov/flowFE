// Events that arrive while a repo is loading. They replay after the load, in order.
import type { FlowEvent } from "../../shared/ipc.js";

export type HeldEvents = { hold: boolean; events: FlowEvent[] };

export function bucket(holds: Map<string, HeldEvents>, repo: string): HeldEvents {
  const current = holds.get(repo);
  if (current !== undefined) return current;
  const created: HeldEvents = { hold: false, events: [] };
  holds.set(repo, created);
  return created;
}

export function drainHold(box: HeldEvents): FlowEvent[] {
  const queued = box.events.splice(0);
  box.hold = false;
  return queued;
}
