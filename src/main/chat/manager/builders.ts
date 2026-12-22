// A builder chat's lifecycle: start, bind its prompt, publish a draft, change its model, discard it.
import { randomBytes } from "node:crypto";
import {
  isBuilderId,
  type InstructionDraft,
  type InstructionKind,
} from "../../../shared/instruction-draft.js";
import { SessionError } from "../session/session-error.js";
import type { AgentBinding } from "../session/session-types.js";
import { buildBuilderPrompt } from "../../instructions/builder-prompt.js";
import { MAX_BUILDERS, type BuilderRecord } from "./types.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

export type BuildersApi = {
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
  publishDraft(name: string, draft: InstructionDraft): void;
  freshBuilderId(): string;
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  discardBuilder(name: string): Promise<void>;
  setBuilderModel(name: string, model: string): void;
  dropBuilderFiles(): void;
};

export function createBuilders(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): BuildersApi {
  const { store, emit, sessions, builders, flags } = state;
  const { resolve } = deps;

  function builderBinding(name: string, record: BuilderRecord): AgentBinding {
    return {
      chatId: name,
      mode: "agent",
      prompt: (text, seed) =>
        buildBuilderPrompt({
          kind: record.kind,
          repoPath: record.repoPath,
          workspaceRoot: record.root,
          text,
          seed,
        }),
      model: () => record.model,
    };
  }

  function publishDraft(name: string, draft: InstructionDraft): void {
    if (!builders.has(name)) return; // discarded while the tool ran
    emit({ type: "builder.draft", repo: name, draft });
  }

  function freshBuilderId(): string {
    for (;;) {
      const name = `bld_${randomBytes(4).toString("hex")}`;
      if (!builders.has(name)) return name;
    }
  }

  function startBuilder(repo: string, kind: InstructionKind): { name: string } {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isBuilderId(repo))
      throw new SessionError(
        "invalid_input",
        "A builder cannot start another builder",
        false,
      );
    if (builders.size >= MAX_BUILDERS)
      throw new SessionError(
        "conflict",
        "Close a builder before you start another",
        false,
      );
    const target = resolve.resolve(repo);
    const name = freshBuilderId();
    builders.set(name, {
      repoPath: target.path,
      root: resolve.workspaceRoot(),
      kind,
      model: null,
    });
    return { name };
  }

  async function discardBuilder(name: string): Promise<void> {
    const record = builders.get(name);
    if (record === undefined) return;
    builders.delete(name);
    const session = sessions.get(name);
    sessions.delete(name);
    if (session !== undefined) await session.dispose();
    try {
      store.deleteChat(record.repoPath, name);
    } catch {
      // The file may never have been written.
    }
  }

  function setBuilderModel(name: string, model: string): void {
    const record = resolve.builderRecord(name);
    if (sessions.get(name)?.isBusy() === true) {
      throw new SessionError(
        "conflict",
        "Wait for the builder to finish",
        false,
      );
    }
    record.model = model;
  }

  function dropBuilderFiles(): void {
    for (const [name, record] of builders) {
      try {
        store.deleteChat(record.repoPath, name);
      } catch {
        // Already gone.
      }
    }
    builders.clear();
  }

  return {
    builderBinding,
    publishDraft,
    freshBuilderId,
    startBuilder,
    discardBuilder,
    setBuilderModel,
    dropBuilderFiles,
  };
}
