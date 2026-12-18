// The commands the user chose to always allow, per repo folder, in userData/command-rules.json.
// Never read from a workspace. A missing or damaged file means no rules.
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const MAX_PER_REPO = 200;

const ArgvSchema = z.array(z.string().max(1_500)).min(1).max(60);
const FileSchema = z.object({
  version: z.literal(1),
  repos: z.record(z.string(), z.array(ArgvSchema).max(MAX_PER_REPO)),
});
type RulesFile = z.infer<typeof FileSchema>;

export type CommandRules = {
  /** The saved word lists for one repo path. */
  list(repo: string): string[][];
  /** False when the repo already holds 200 rules or the file could not be written. The command still runs once. */
  add(repo: string, argv: readonly string[]): boolean;
  /** Forgets every saved command. False when the file could not be written. */
  clear(): boolean;
};

export function createCommandRules(options: { userDataDir: string }): CommandRules {
  const file = path.join(options.userDataDir, "command-rules.json");

  function read(): RulesFile {
    try {
      const parsed = FileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (parsed.success) return parsed.data;
    } catch {
      // Missing or unreadable: no rules.
    }
    return { version: 1, repos: {} };
  }

  function write(next: RulesFile): boolean {
    try {
      writeAtomic(file, `${JSON.stringify(next)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  return {
    list: (repo) => read().repos[repo]?.map((argv) => [...argv]) ?? [],
    add(repo, argv) {
      const current = read();
      const rules = current.repos[repo] ?? [];
      const key = JSON.stringify(argv);
      if (rules.some((item) => JSON.stringify(item) === key)) return true;
      if (rules.length >= MAX_PER_REPO) return false;
      return write({ ...current, repos: { ...current.repos, [repo]: [...rules, [...argv]] } });
    },
    clear: () => write({ version: 1, repos: {} }),
  };
}
