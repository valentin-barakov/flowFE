// Append-only record of tool calls and command decisions, one JSON line each, one file per day in userData/audit.
// No file contents and no tool results. A failed write never breaks a run.
import { appendFileSync, chmodSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { SideRole } from "../../shared/ipc.js";

export const AUDIT_RETENTION_DAYS = 30;
export const AUDIT_SUMMARY_MAX = 500;

export type AuditDecision = "listed" | "rule" | "once" | "always" | "denied" | "refused" | "cancelled";

export type AuditEntry = {
  /** The chat name the window uses: a repo name, `wt_...`, `agc_...`, or `bld_...`. */
  chat: string;
  tool: string;
  summary: string;
  status: "running" | "ok" | "error";
  /** Set when the reviewer or the architect made the call. */
  side?: SideRole;
  /** `run_command` only. */
  decision?: AuditDecision;
  exitCode?: number | null;
  durationMs?: number;
};

export type AuditLog = {
  record(entry: AuditEntry): void;
  /** The folder, created when missing. Setup opens it. */
  folder(): string;
};

/** Hides what looks like a credential. Over-hiding is fine: a summary is a hint, not evidence. */
export function redact(text: string): string {
  return text
    .replace(/\b(authorization)(\s*[=:]\s*|\s+)(?:(?:basic|bearer|token)\s+)?("[^"]*"|'[^']*'|\S+)/gi, "$1=[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/([A-Za-z0-9_]*)(token|secret|password|passwd|api[_-]?key)(\s*[=:]\s*|\s+)("[^"]*"|'[^']*'|\S+)/gi, "$1$2=[redacted]")
    .replace(/:\/\/[^/\s:@]+:[^/\s@]+@/g, "://[redacted]@")
    .replace(/\b(?:ghp|gho|ghs|github_pat|sk|pk|xox[abp])[_-][A-Za-z0-9_-]{8,}/g, "[redacted]");
}

/** Collapses whitespace, hides credentials, and keeps a short summary. Capped before redaction so a long word cannot stall it. */
export function cleanSummary(text: string): string {
  return redact(text.replace(/\s+/g, " ").trim().slice(0, AUDIT_SUMMARY_MAX * 2)).slice(0, AUDIT_SUMMARY_MAX);
}

export function createAuditLog(options: { userDataDir: string; now?: () => Date }): AuditLog {
  const dir = path.join(options.userDataDir, "audit");
  const now = options.now ?? (() => new Date());
  let prunedOn = "";
  let warned = false;

  function dayOf(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  function ensureDir(): void {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  function prune(today: string): void {
    const cutoff = dayOf(new Date(Date.parse(`${today}T00:00:00Z`) - AUDIT_RETENTION_DAYS * 86_400_000));
    for (const name of readdirSync(dir)) {
      const day = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1];
      if (day !== undefined && day < cutoff) rmSync(path.join(dir, name), { force: true });
    }
  }

  function record(entry: AuditEntry): void {
    try {
      const at = now();
      const day = dayOf(at);
      ensureDir();
      if (prunedOn !== day) {
        prune(day);
        prunedOn = day;
      }
      const line = JSON.stringify({ at: at.toISOString(), ...entry, summary: cleanSummary(entry.summary) });
      const file = path.join(dir, `${day}.jsonl`);
      appendFileSync(file, `${line}\n`, { mode: 0o600 });
      chmodSync(file, 0o600);
    } catch {
      if (!warned) {
        warned = true;
        console.warn("The audit log could not be written. Runs go on without it.");
      }
    }
  }

  function folder(): string {
    ensureDir();
    return dir;
  }

  return { record, folder };
}
