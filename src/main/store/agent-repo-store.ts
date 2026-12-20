// userData/agent-repos.json. Repos that run_repo reached from an agent chat.
import { existsSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const EntrySchema = z.object({
  root: z.string().min(1),
  name: z.string().min(1),
});

const FileSchema = z.array(EntrySchema);

export type AgentRepoStore = {
  has(root: string, name: string): boolean;
  add(root: string, name: string): void;
  remove(root: string, name: string): void;
};

export function createAgentRepoStore(options: {
  userDataDir: string;
}): AgentRepoStore {
  const file = path.join(options.userDataDir, "agent-repos.json");

  function read(): { root: string; name: string }[] {
    if (!existsSync(file)) return [];
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    try {
      const parsed = FileSchema.safeParse(JSON.parse(raw) as unknown);
      if (parsed.success) return parsed.data;
    } catch {
      // Rename the unreadable file and start from an empty list.
    }
    try {
      renameSync(file, `${file}.${Date.now()}.corrupt`);
    } catch {
      // The next add overwrites it through writeAtomic.
    }
    return [];
  }

  function write(entries: { root: string; name: string }[]): void {
    writeAtomic(file, JSON.stringify(entries, null, 2));
  }

  function has(root: string, name: string): boolean {
    return read().some((entry) => entry.root === root && entry.name === name);
  }

  function add(root: string, name: string): void {
    const entries = read();
    if (entries.some((entry) => entry.root === root && entry.name === name))
      return;
    entries.push({ root, name });
    write(entries);
  }

  function remove(root: string, name: string): void {
    write(read().filter((entry) => entry.root !== root || entry.name !== name));
  }

  return { has, add, remove };
}

/** Used when a check does not pass a store. Production always passes the file store. */
export function createMemoryAgentRepoStore(): AgentRepoStore {
  const entries = new Set<string>();
  const key = (root: string, name: string) => `${root}\0${name}`;
  return {
    has: (root, name) => entries.has(key(root, name)),
    add: (root, name) => {
      entries.add(key(root, name));
    },
    remove: (root, name) => {
      entries.delete(key(root, name));
    },
  };
}
