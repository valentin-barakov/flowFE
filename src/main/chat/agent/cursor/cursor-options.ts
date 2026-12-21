// The options a Cursor agent is created with. No SDK calls here, only the option object.
import type { AgentOptions, ModelSelection, ToolName } from "@cursor/sdk";
import type { SideRole } from "../../../../shared/ipc.js";
import { PROVIDER_CAPABILITIES } from "../../../../shared/providers.js";
import type { AskUser } from "../../../../shared/questions.js";
import { customTools } from "../../tools/custom-tools.js";
import type { Delegates } from "../../tools/types.js";
import type { EnsureInput } from "../types.js";

/** The model the reviewer and the architect run on, as the Cursor catalog names it. */
export const SONNET_MODEL = "claude-sonnet-5-5";

/** A builder chat only reads. The list leaves "mcp" out, so its custom tools still work. */
export const BUILDER_DENIED: ToolName[] = [
  "shell",
  "edit",
  "delete",
  "applyAgentDiff",
  "generateImage",
  "task",
];

export async function agentOptions(
  input: EnsureInput,
  ask: AskUser,
  selectionFor: (apiKey: string, modelId: string) => Promise<ModelSelection>,
  runSide: (role: SideRole, prompt: string) => Promise<string>,
  delegates: Delegates,
): Promise<AgentOptions> {
  const settingSources: Array<"project" | "user"> = ["project", "user"];
  return {
    apiKey: input.apiKey,
    model: await selectionFor(input.apiKey, input.modelId),
    mode: input.mode,
    ...(delegates.propose === undefined
      ? {}
      : { disallowedTools: BUILDER_DENIED }),
    local: {
      cwd: input.cwd,
      ...dirsOption(input.dirs),
      settingSources,
      customTools: customTools(ask, runSide, delegates, SONNET_MODEL, PROVIDER_CAPABILITIES.cursor),
    },
  };
}

export function sameDirs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((dir, index) => dir === b[index]);
}

export function dirsOption(dirs: readonly string[] | undefined): {
  dirs?: string[];
} {
  return dirs === undefined || dirs.length === 0 ? {} : { dirs: [...dirs] };
}
