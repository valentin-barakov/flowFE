import type { TicketContext } from "../../shared/implement.js";
import type { Result } from "../../shared/ipc.js";

/** What a card passes to Implement. `summary` is used when `load` fails. */
export type ImplementInput = {
  summary: TicketContext;
  load: () => Promise<Result<TicketContext>>;
};
