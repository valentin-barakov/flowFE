// userData/worktrees.json. The checkout directories live in userData/worktrees/<id>/.
import { existsSync, readFileSync, realpathSync, renameSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const MemberSchema = z.object({
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  /** The default branch the copy was cut from, without `origin/`. Absent on an in-place member. */
  base: z.string().min(1).optional(),
  path: z.string().min(1),
});

export type WorktreeMember = z.infer<typeof MemberSchema>;

const RecordSchema = z
  .object({
    id: z.string().regex(/^wt_[0-9a-f]{8}$/),
    parentName: z.string().min(1),
    parentPath: z.string().min(1),
    branch: z.string(),
    path: z.string().min(1),
    members: z.array(MemberSchema).min(1).max(8).optional(),
    fromAgent: z.literal(true).optional(),
    base: z.string().min(1).optional(),
    /** True when this group chat edits the real checkouts. `path` is then an empty container folder. */
    inPlace: z.literal(true).optional(),
  })
  .superRefine((record, ctx) => {
    if (record.inPlace === true) {
      if (record.members === undefined) {
        ctx.addIssue({ code: "custom", message: "An in-place chat needs members.", path: ["members"] });
      }
      return;
    }
    if (record.branch.trim() === "") {
      ctx.addIssue({ code: "custom", message: "Bad branch", path: ["branch"] });
    }
    if (record.members !== undefined) {
      for (const [index, member] of record.members.entries()) {
        if (member.base === undefined) {
          ctx.addIssue({ code: "custom", message: "A worktree member needs a base.", path: ["members", index, "base"] });
        }
      }
    }
  });

export type WorktreeRecord = z.infer<typeof RecordSchema>;

const FileSchema = z.array(RecordSchema);

export type WorktreeStore = {
  dir(): string;
  list(): WorktreeRecord[];
  get(id: string): WorktreeRecord | null;
  add(record: WorktreeRecord): void;
  /** Rewrites a record that is already stored. Throws when the id is unknown. */
  replace(record: WorktreeRecord): void;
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

  function replace(record: WorktreeRecord): void {
    const checked = RecordSchema.parse(record);
    const records = read();
    const index = records.findIndex((row) => row.id === checked.id);
    if (index === -1) throw new Error("That worktree id is unknown.");
    records[index] = checked;
    write(records);
  }

  function remove(id: string): void {
    write(read().filter((record) => record.id !== id));
  }

  function dir(): string {
    try {
      return realpathSync(directory);
    } catch {
      try {
        return path.join(realpathSync(options.userDataDir), "worktrees");
      } catch {
        return path.resolve(directory);
      }
    }
  }

  return { dir, list, get, add, replace, remove };
}
