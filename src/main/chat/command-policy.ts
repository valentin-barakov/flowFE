// Decides whether one shell command runs at once or needs the user. Pure: no I/O, no Electron, no SDK.
import path from "node:path";

/** The approval card shows the whole command, so a longer one is refused instead of shown cut. */
export const COMMAND_MAX = 1_500;
export const TIMEOUT_DEFAULT_MS = 120_000;
export const TIMEOUT_MAX_MS = 600_000;

export type Parsed = { simple: true; argv: string[] } | { simple: false };

export type Decision =
  | { run: true; via: "listed" | "rule" }
  /** `remember` is the words "Always allow" would save, or null when that choice is not offered. */
  | { run: false; remember: string[] | null };

type Rule = { argv: readonly string[]; /** A later word that matches makes the command ask. */ unsafe?: RegExp };

// Flags that write a file, or run a program the repo's config names.
const GIT_UNSAFE = /^(--output(=.*)?|--ext-diff|--textconv|--open-files-in-pager(=.*)?)$/;
// --pre runs a program on every file. -z and --search-zip run decompressors. A short cluster with z may hold -z.
const RG_UNSAFE = /^(--pre(=.*)?|--pre-glob(=.*)?|--search-zip|--hostname-bin(=.*)?|-[A-Za-z]*z[A-Za-z]*)$/;

export const DEFAULT_RULES: readonly Rule[] = [
  { argv: ["git", "status"] },
  { argv: ["git", "diff"], unsafe: GIT_UNSAFE },
  { argv: ["git", "log"], unsafe: GIT_UNSAFE },
  { argv: ["git", "show"], unsafe: GIT_UNSAFE },
  { argv: ["git", "rev-parse"] },
  { argv: ["gh", "pr", "view"] },
  { argv: ["gh", "pr", "diff"] },
  { argv: ["gh", "pr", "checks"] },
  { argv: ["gh", "pr", "list"] },
  { argv: ["gh", "issue", "view"] },
  { argv: ["gh", "issue", "list"] },
  { argv: ["ls"] },
  { argv: ["pwd"] },
  { argv: ["rg"], unsafe: RG_UNSAFE },
];

/** Never offered "Always allow": privilege, destructive, network, shells, and programs that run other programs. */
export const NEVER_REMEMBER: ReadonlySet<string> = new Set([
  "sudo", "doas", "su", "rm", "rmdir", "dd", "mkfs", "chmod", "chown",
  "curl", "wget", "ssh", "scp", "sftp", "nc",
  "eval", "exec", "sh", "bash", "zsh", "fish", "env", "xargs", "find", "nohup",
]);

const UNQUOTED = /^[A-Za-z0-9_./:=@%+,-]$/;

/** One simple command, or "not simple". Quotes are allowed when nothing inside them expands. */
export function parseCommand(command: string): Parsed {
  if (command.trim() === "" || /[\0\r\n]/.test(command)) return { simple: false };
  const argv: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (const char of command) {
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "$" || char === "`" || char === "\\") return { simple: false };
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === " " || char === "\t") {
      if (started || current !== "") argv.push(current);
      current = "";
      started = false;
      continue;
    }
    if (!UNQUOTED.test(char)) return { simple: false };
    current += char;
  }
  if (quote !== null) return { simple: false };
  if (started || current !== "") argv.push(current);
  return argv.length === 0 ? { simple: false } : { simple: true, argv };
}

function matches(rule: Rule, argv: readonly string[]): boolean {
  if (!rule.argv.every((word, index) => argv[index] === word)) return false;
  return !argv.slice(rule.argv.length).some((word) => rule.unsafe?.test(word) === true);
}

export function ruleKey(argv: readonly string[]): string {
  return JSON.stringify(argv);
}

export function decide(command: string, saved: readonly (readonly string[])[]): Decision {
  const parsed = parseCommand(command);
  if (!parsed.simple) return { run: false, remember: null };
  const { argv } = parsed;
  if (DEFAULT_RULES.some((rule) => matches(rule, argv))) return { run: true, via: "listed" };
  const never = NEVER_REMEMBER.has(path.posix.basename(argv[0] ?? ""));
  const key = ruleKey(argv);
  if (!never && saved.some((item) => ruleKey(item) === key)) return { run: true, via: "rule" };
  return { run: false, remember: never ? null : argv };
}

export function timeoutMs(seconds: number | null): number {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return TIMEOUT_DEFAULT_MS;
  return Math.min(Math.round(seconds * 1000), TIMEOUT_MAX_MS);
}
