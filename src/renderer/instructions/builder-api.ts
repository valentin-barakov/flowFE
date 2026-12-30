import type { Answers, Failure } from "../../shared/ipc.js";
import type {
  InstructionDraft,
  InstructionKind,
  InstructionTarget,
  InstructionTool,
} from "../../shared/instruction-draft.js";
import type { ChatSlice, ModelChoice } from "../state.js";

export type SaveOutcome = { ok: true; pending: boolean } | { ok: false; message: string };

/** What the builder needs from the app. AppScreen builds it from useChat and the reducer. */
export type BuilderApi = {
  slice(name: string): ChatSlice;
  /** The models the app lists. */
  models: ModelChoice[];
  /** The app model. A builder with no pick of its own uses this one. Empty when none is set. */
  defaultModel: string;
  /** With `edit` the builder changes that saved file. */
  start(
    repo: string,
    kind: InstructionKind,
    tool: InstructionTool,
    edit?: InstructionTarget,
  ): Promise<{ name: string } | { error: string }>;
  send(name: string, text: string): Promise<Failure | null>;
  stop(name: string): Promise<void>;
  answer(name: string, questionId: string, answers: Answers): Promise<string | null>;
  skip(name: string, questionId: string): Promise<string | null>;
  dismissBanner(name: string): void;
  clearProposal(name: string): void;
  /** Resolves to an error text, or null when the model was set. */
  setModel(name: string, model: string): Promise<string | null>;
  discard(name: string): Promise<void>;
};

/** Null when the user would not replace a file: nothing was saved. */
export type BuilderSave = (draft: InstructionDraft) => Promise<SaveOutcome | null>;
