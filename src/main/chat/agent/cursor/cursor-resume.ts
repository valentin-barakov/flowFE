// Agent.resume with a timer, so a stuck resume falls through to a fresh agent.
import { Agent, type AgentOptions } from "@cursor/sdk";

export async function resumeWithTimeout(
  agentId: string,
  options: AgentOptions,
  ms: number,
) {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return await new Promise<Awaited<ReturnType<typeof Agent.resume>>>(
    (resolve, reject) => {
      timer = setTimeout(() => {
        settled = true;
        reject(new Error("resume timed out"));
      }, ms);
      Agent.resume(agentId, options).then(
        (agent) => {
          if (settled) {
            void agent[Symbol.asyncDispose]().catch(() => undefined);
            return;
          }
          settled = true;
          if (timer) clearTimeout(timer);
          resolve(agent);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          reject(error);
        },
      );
    },
  );
}
