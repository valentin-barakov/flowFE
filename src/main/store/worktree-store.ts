// userData/worktrees.json. The checkout directories live in userData/worktrees/<id>/.
import { existsSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const RecordSchema = z.object({
  id: z.string().regex(/^wt_[0-9a-f]{8}$/),
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  branch: z.string().min(1),
  path: z.string().min(1),
});

export type WorktreeRecord = z.infer<typeof RecordSchema>;

const FileSchema = z.array(RecordSchema);

export type WorktreeStore = {
  dir(): string;
  list(): WorktreeRecord[];
  get(id: string): WorktreeRecord | null;
  add(record: WorktreeRecord): void;
  remove(id: string): void;
};

export function createWorktreeStore(options: { userDataDir: string }): WorktreeStore {
  const file = path.join(options.userDataDir, "worktrees.json");
  const directory = path.join(options.userDataDir, "worktrees");

  function read(): WorktreeRecord[] {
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

  function write(records: WorktreeRecord[]): void {
    writeAtomic(file, JSON.stringify(records, null, 2));
  }

  function list(): WorktreeRecord[] {
    return read();
  }

  function get(id: string): WorktreeRecord | null {
    return read().find((record) => record.id === id) ?? null;
  }

  function add(record: WorktreeRecord): void {
    const checked = RecordSchema.parse(record);
    const records = read();
    if (records.some((row) => row.id === checked.id)) throw new Error("That worktree id already exists.");
    records.push(checked);
    write(records);
  }

  function remove(id: string): void {
    write(read().filter((record) => record.id !== id));
  }

  return { dir: () => directory, list, get, add, remove };
}
