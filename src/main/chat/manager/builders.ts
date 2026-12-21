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
import type { BuildersApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createBuilders(
  ctx: Ctx<"resolve" | "workspaceRoot">,
): BuildersApi {
  const { store, emit, sessions, builders, flags, fn } = ctx;

  function builderRecord(name: string): BuilderRecord {
    const record = builders.get(name);
    if (record === undefined || record.root !== fn.workspaceRoot()) {
      throw new SessionError("not_found", "That builder is closed", false);
    }
    return record;
  }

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
    const target = fn.resolve(repo);
    const name = freshBuilderId();
    builders.set(name, {
      repoPath: target.path,
      root: fn.workspaceRoot(),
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
    const record = builderRecord(name);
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
    builderRecord,
    builderBinding,
    publishDraft,
    freshBuilderId,
    startBuilder,
    discardBuilder,
    setBuilderModel,
    dropBuilderFiles,
  };
}
