// One chat's run_command: decide, ask the user when needed, run, and record.
// No SDK and no Electron. The session manager builds one per chat.
import { AnswersSchema, QuestionRejected, type AskUser } from "../../shared/questions.js";
import type { AuditDecision, AuditLog } from "../store/audit-log.js";
import type { CommandRules } from "../store/command-rules.js";
import type { CommandRunner } from "./command-runner.js";
import { COMMAND_MAX, decide, timeoutMs } from "./command-policy.js";
import type { CommandReply, CommandRequest, RunCommand } from "./custom-tools.js";

const DENIED = "The user denied this command. Do not run it another way. Ask what they want instead.";
const CANCELLED = "The command was cancelled before it ran.";
const BUSY = "A question is already open. Wait for the user to answer it, then call run_command again.";
const NOT_ALLOWED =
  "This agent may only run listed read-only commands (git status, git diff, git log, git show, gh pr view, ls, rg). Use the read, grep, and glob tools, or report what you could not run.";
const WHY_MAX = 300;
const NOTE_MAX = 500;

type Choice = { kind: "once" | "always" | "deny" | "cancelled" | "busy"; note: string };
type Fields = { status: "ok" | "error"; decision: AuditDecision; exitCode?: number | null; durationMs?: number };

export type CommandExecutor = { run: RunCommand; /** Kill every command this chat started. */ halt(): void };

export function createCommandExecutor(options: {
  /** The chat name. It names the audit lines and the runner's process list. */
  chat: string;
  cwd: string;
  /** The folder name shown on the card. */
  label: string;
  ask: AskUser;
  rules: Pick<CommandRules, "list" | "add">;
  runner: Pick<CommandRunner, "run" | "killAll">;
  audit?: Pick<AuditLog, "record">;
  now?: () => number;
}): CommandExecutor {
  const now = options.now ?? Date.now;
  const lock = serial();

  function record(request: CommandRequest, command: string, fields: Fields): void {
    options.audit?.record({
      chat: options.chat,
      tool: "run_command",
      summary: command,
      ...(request.via === "chat" ? {} : { side: request.via }),
      ...fields,
    });
  }

  function end(request: CommandRequest, command: string, decision: AuditDecision, text: string): CommandReply {
    record(request, command, { status: "error", decision });
    return { text, isError: true };
  }

  async function execute(
    request: CommandRequest,
    command: string,
    decision: "listed" | "rule" | "once" | "always",
  ): Promise<CommandReply> {
    const started = now();
    const outcome = await options.runner.run({
      chat: options.chat,
      command,
      cwd: options.cwd,
      timeoutMs: timeoutMs(request.timeoutSeconds),
    });
    record(request, command, {
      status: outcome.exit_code === 0 ? "ok" : "error",
      decision,
      exitCode: outcome.exit_code,
      durationMs: now() - started,
    });
    return { text: JSON.stringify(outcome), isError: false };
  }

  async function approve(request: CommandRequest, command: string, canRemember: boolean): Promise<Choice> {
    const choices = [
      { id: "once", label: "Allow once" },
      ...(canRemember ? [{ id: "always", label: `Always allow this command in ${options.label}` }] : []),
      { id: "deny", label: "Deny" },
    ];
    const why = request.why.trim().slice(0, WHY_MAX);
    try {
      const text = await options.ask({
        title: `Run a command in ${options.label}?`,
        questions: [{ id: "run", prompt: why === "" ? `$ ${command}` : `$ ${command}\n\nWhy: ${why}`, options: choices }],
        ...(request.toolCallId === undefined ? {} : { toolCallId: request.toolCallId }),
      });
      return choiceFrom(text, canRemember);
    } catch (error) {
      if (error instanceof QuestionRejected) return { kind: error.reason === "busy" ? "busy" : "cancelled", note: "" };
      throw error;
    }
  }

  async function run(request: CommandRequest): Promise<CommandReply> {
    const command = request.command.trim();
    if (command === "") return end(request, command, "refused", "Pass the command to run.");
    if (command.length > COMMAND_MAX) {
      return end(request, command, "refused", `The command is longer than ${COMMAND_MAX} characters. Split it into smaller commands.`);
    }
    const decision = decide(command, options.rules.list(options.cwd));
    if (decision.run) return await execute(request, command, decision.via);
    if (!request.prompt) return end(request, command, "refused", NOT_ALLOWED);

    const choice = await lock(async () => {
      const again = decide(command, options.rules.list(options.cwd));
      if (again.run) return { kind: "run" as const, note: "" };
      const answer = await approve(request, command, again.remember !== null);
      if (answer.kind === "always" && again.remember !== null) options.rules.add(options.cwd, again.remember);
      return answer;
    });
    if (choice.kind === "run") return await execute(request, command, "rule");
    if (choice.kind === "cancelled") return end(request, command, "cancelled", CANCELLED);
    if (choice.kind === "busy") return end(request, command, "refused", BUSY);
    if (choice.kind === "deny") {
      return end(request, command, "denied", choice.note === "" ? DENIED : `${DENIED} The user said: ${choice.note}`);
    }
    return await execute(request, command, choice.kind);
  }

  return { run, halt: () => options.runner.killAll(options.chat) };
}

/** The answer JSON of the question form. Anything that is not a clear "once" or "always" is a denial. */
function choiceFrom(text: string, canRemember: boolean): Choice {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "deny", note: "" };
  }
  const parsed = AnswersSchema.safeParse(value);
  const answer = parsed.success ? parsed.data.run : undefined;
  const id = answer?.selected[0];
  if (id === "once" || (id === "always" && canRemember)) return { kind: id, note: "" };
  return { kind: "deny", note: (answer?.other ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) };
}

/** Runs the tasks it is given one after another. The question pipeline holds one open question per chat. */
function serial(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
}
