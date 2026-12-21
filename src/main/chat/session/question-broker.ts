// One open question per chat: ask, answer, skip, and the cancel that closes it.
import { randomUUID } from "node:crypto";
import type { Answers, Message, PendingQuestion } from "../../../shared/ipc.js";
import {
  QUESTION_BUSY,
  QUESTION_CANCELLED,
  QuestionRejected,
  answerJson,
  checkAnswers,
  skipJson,
  type AskRequest,
} from "../../../shared/questions.js";
import { insertBefore, keepChat } from "./chat-file.js";
import type { SessionCore } from "./session-core.js";
import { SessionError, errorText } from "./session-error.js";
import type { Pending } from "./session-types.js";

export function createQuestionBroker(core: SessionCore) {
  const { live, emit, emitState, readChat, writeChat, repoGone } = core;

  function ask(request: AskRequest): Promise<string> {
    if (live.pending)
      return Promise.reject(new QuestionRejected("busy", QUESTION_BUSY));
    const run = live.run;
    if (
      live.shuttingDown ||
      live.state !== "streaming" ||
      run === null ||
      run.settled ||
      run.abandoned
    ) {
      return Promise.reject(
        new QuestionRejected("cancelled", QUESTION_CANCELLED),
      );
    }
    const questionId = randomUUID();
    const offset = run.text.length;
    const message: Message = {
      id: questionId,
      role: "question",
      questionId,
      ...(request.title ? { title: request.title } : {}),
      questions: request.questions,
      answers: null,
      skipped: false,
      at: new Date().toISOString(),
      offset,
    };
    try {
      const chat = readChat();
      writeChat(
        keepChat(chat, {
          messages: insertBefore(chat.messages, run.agentMessageId, message),
        }),
      );
    } catch (error) {
      return Promise.reject(
        error instanceof Error
          ? error
          : new Error("The question could not be saved"),
      );
    }
    live.state = "awaitingAnswer";
    return new Promise((resolve, reject) => {
      live.pending = {
        questionId,
        questions: request.questions,
        resolve,
        reject,
        ...(request.title ? { title: request.title } : {}),
        ...(request.toolCallId ? { toolCallId: request.toolCallId } : {}),
      };
      emitState();
      emit({
        type: "question.asked",
        runId: run.id,
        questionId,
        questions: request.questions,
        offset,
        ...(request.title ? { title: request.title } : {}),
      });
    });
  }

  function answer(questionId: string, answers: Answers): void {
    const current = live.pending;
    if (current === null || current.questionId !== questionId)
      throw new SessionError("not_found", "That question is closed", false);
    const checked = checkAnswers(current.questions, answers);
    if (!checked.ok)
      throw new SessionError("invalid_input", checked.message, false);
    finish(current, "answered", answerJson(checked.value), (message) => ({
      ...message,
      answers: checked.value,
      skipped: false,
    }));
  }

  function skip(questionId: string): void {
    const current = live.pending;
    if (current === null || current.questionId !== questionId)
      throw new SessionError("not_found", "That question is closed", false);
    finish(current, "skipped", skipJson(), (message) => ({
      ...message,
      answers: null,
      skipped: true,
    }));
  }

  function finish(
    current: Pending,
    reason: "answered" | "skipped",
    result: string,
    patch: (message: Extract<Message, { role: "question" }>) => Message,
  ): void {
    const run = live.run;
    if (run === null)
      throw new SessionError("not_found", "That question is closed", false);
    if (!repoGone()) {
      const chat = readChat();
      const messages = chat.messages.map((message): Message => {
        if (
          message.role !== "question" ||
          message.questionId !== current.questionId
        )
          return message;
        return patch(message);
      });
      try {
        writeChat(keepChat(chat, { messages }));
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    if (live.pending !== current)
      throw new SessionError("not_found", "That question is closed", false);
    live.pending = null;
    if (live.state === "awaitingAnswer") live.state = "streaming";
    emit({
      type: "question.closed",
      runId: run.id,
      questionId: current.questionId,
      reason,
    });
    emitState();
    current.resolve(result);
  }

  function closePending(): void {
    const current = live.pending;
    if (current === null) return;
    live.pending = null;
    emit({
      type: "question.closed",
      runId: live.run?.id ?? "session",
      questionId: current.questionId,
      reason: "cancelled",
    });
    current.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
  }

  /** What the window may see of the open question. */
  function pendingQuestion(): PendingQuestion | null {
    const current = live.pending;
    if (current === null) return null;
    return {
      questionId: current.questionId,
      questions: current.questions,
      ...(current.title ? { title: current.title } : {}),
    };
  }

  return { ask, answer, skip, closePending, pendingQuestion };
}
