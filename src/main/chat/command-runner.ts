// Runs one shell command for run_command: a login shell, a short environment, a timeout, and a cap on the output.
// No SDK and no Electron. killAll stops every command one chat started.
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

/** Both streams together. Each keeps its first and last half of its share. */
export const OUTPUT_MAX = 30_000;
const EXIT_GRACE_MS = 500;
const KILL_GRACE_MS = 2_000;
const ENV_KEYS = ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "PATH", "SSH_AUTH_SOCK"] as const;

export type CommandOutcome = {
  exit_code: number | null;
  signal: string | null;
  timed_out: boolean;
  stdout: string;
  stderr: string;
  truncated: boolean;
};

type RunInput = { chat: string; command: string; cwd: string; timeoutMs: number };

export type CommandRunner = {
  run(input: RunInput): Promise<CommandOutcome>;
  /** Stop every command this chat started. */
  killAll(chat: string): void;
};

/** Only what a command needs. Mango's own variables and tokens never reach the child. */
export function commandEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    TERM: "dumb",
    CI: "1",
    NO_COLOR: "1",
    PAGER: "cat",
    GIT_PAGER: "cat",
    GIT_TERMINAL_PROMPT: "0",
    GH_PROMPT_DISABLED: "1",
  };
  for (const key of ENV_KEYS) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export function createCommandRunner(
  options: { shell?: string; args?: readonly string[]; env?: NodeJS.ProcessEnv } = {},
): CommandRunner {
  const shell = options.shell ?? "/bin/zsh";
  const args = options.args ?? ["-lc"];
  const live = new Map<string, Set<ChildProcess>>();

  function run(input: RunInput): Promise<CommandOutcome> {
    return new Promise((resolve) => {
      const out = capture(OUTPUT_MAX / 2);
      const err = capture(OUTPUT_MAX / 2);
      const child = spawn(shell, [...args, input.command], {
        cwd: input.cwd,
        env: commandEnv(options.env ?? process.env),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const set = live.get(input.chat) ?? new Set<ChildProcess>();
      set.add(child);
      live.set(input.chat, set);

      let code: number | null = null;
      let signal: NodeJS.Signals | null = null;
      let timedOut = false;
      let done = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child, "SIGKILL");
      }, input.timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => out.write(chunk));
      child.stderr?.on("data", (chunk: Buffer) => err.write(chunk));

      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (grace !== undefined) clearTimeout(grace);
        child.stdout?.destroy();
        child.stderr?.destroy();
        set.delete(child);
        if (set.size === 0) live.delete(input.chat);
        const stdout = out.result();
        const stderr = err.result();
        resolve({
          exit_code: code,
          signal,
          timed_out: timedOut,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.truncated || stderr.truncated,
        });
      };

      child.once("error", (error) => {
        err.write(`${error.message}\n`);
        finish();
      });
      child.once("exit", (exitCode, exitSignal) => {
        code = exitCode;
        signal = exitSignal;
        grace = setTimeout(finish, EXIT_GRACE_MS);
      });
      child.once("close", finish);
    });
  }

  function killAll(chat: string): void {
    for (const child of live.get(chat) ?? []) {
      killGroup(child, "SIGTERM");
      setTimeout(() => killGroup(child, "SIGKILL"), KILL_GRACE_MS).unref();
    }
  }

  return { run, killAll };
}

/** The shell is the leader of its own group, so the group holds the command and what it started. */
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  // After exit the pid may belong to someone else.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}

/** Keeps the first and the last `limit / 2` characters, and says how much was left out. */
function capture(limit: number): { write(chunk: Buffer | string): void; result(): { text: string; truncated: boolean } } {
  const half = Math.floor(limit / 2);
  const decoder = new StringDecoder("utf8");
  let head = "";
  let tail = "";
  let total = 0;
  const add = (text: string): void => {
    total += text.length;
    if (head.length < half) {
      const room = half - head.length;
      head += text.slice(0, room);
      tail += text.slice(room);
    } else {
      tail += text;
    }
    if (tail.length > half) tail = tail.slice(-half);
  };
  return {
    write: (chunk) => add(typeof chunk === "string" ? chunk : decoder.write(chunk)),
    result() {
      add(decoder.end());
      const kept = head.length + tail.length;
      if (kept >= total) return { text: head + tail, truncated: false };
      return { text: `${head}\n… ${total - kept} characters left out …\n${tail}`, truncated: true };
    },
  };
}
