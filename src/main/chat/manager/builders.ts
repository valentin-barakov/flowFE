// A builder chat's lifecycle: start, bind its prompt, publish a draft, change its model, discard it.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  draftFile,
  isBuilderId,
  type InstructionDraft,
  type InstructionKind,
  type InstructionTarget,
  type InstructionTool,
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
  startBuilder(
    repo: string,
    kind: InstructionKind,
    edit?: InstructionTarget,
    tool?: InstructionTool,
  ): { name: string };
  discardBuilder(name: string): Promise<void>;
  setBuilderModel(name: string, model: string): void;
  dropBuilderFiles(): void;
};

/** The absolute path of the saved file an edit builder changes. */
function savedFile(
  kind: InstructionKind,
  edit: InstructionTarget,
  repoPath: string,
  root: string,
  tool: InstructionTool,
): string {
  return path.join(
    edit.scope === "workspace" ? root : repoPath,
    draftFile({ kind, name: edit.name }, tool),
  );
}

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
          tool: record.tool,
          repoPath: record.repoPath,
          workspaceRoot: record.root,
          edit:
            record.edit === null
              ? null
              : {
                  name: record.edit.name,
                  file: savedFile(
                    record.kind,
                    record.edit,
                    record.repoPath,
                    record.root,
                    record.tool,
                  ),
                },
          text,
          seed,
        }),
      model: () => record.model,
    };
  }

  function publishDraft(name: string, draft: InstructionDraft): void {
    const record = builders.get(name);
    if (record === undefined) return; // discarded while the tool ran
    // An edit saves back to the file it opened, whatever name the agent passed.
    const named =
      record.edit === null ? draft : { ...draft, name: record.edit.name };
    emit({ type: "builder.draft", repo: name, draft: named });
  }

  function freshBuilderId(): string {
    for (;;) {
      const name = `bld_${randomBytes(4).toString("hex")}`;
      if (!builders.has(name)) return name;
    }
  }

  function startBuilder(
    repo: string,
    kind: InstructionKind,
    edit?: InstructionTarget,
    tool: InstructionTool = "cursor",
  ): { name: string } {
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
    const root = resolve.workspaceRoot();
    if (edit !== undefined && !existsSync(savedFile(kind, edit, target.path, root, tool))) {
      throw new SessionError("not_found", `That ${kind} is missing`, false);
    }
    const name = freshBuilderId();
    builders.set(name, {
      repoPath: target.path,
      root,
      kind,
      tool,
      edit: edit ?? null,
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
