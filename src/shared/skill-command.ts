// Pure /skill parsing. No I/O. The composer, main, and scripts/mention-check.ts use this.
import { z } from "zod";

// A reference starts a word, so `src/main` and `https://…` are not one. It may end a sentence.
const REF = /(?<=^|\s)\/([a-z0-9][a-z0-9_-]{0,63})(?=$|\s|[.,;:!?)](?:\s|$))/g;
const OPEN_QUERY = /(^|\s)\/([a-z0-9_-]*)$/i;

/** One row of the `/` menu. It carries no file path. */
export const SkillMenuItemSchema = z.object({
  name: z.string(),
  description: z.string(),
  /** A repo name, "repo", "workspace", "yours", or "agent". */
  from: z.string(),
});
export type SkillMenuItem = z.infer<typeof SkillMenuItemSchema>;

/** The names the text refers to with `/`, each once, in the order written. */
export function findSkillRefs(text: string): string[] {
  return [...new Set([...text.matchAll(REF)].map((match) => match[1] ?? ""))];
}

export function skillQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const before = text.slice(0, Math.max(0, caret));
  const match = OPEN_QUERY.exec(before);
  if (match === null) return null;
  const query = match[2] ?? "";
  return { start: before.length - query.length - 1, query };
}

/** Names that start with the query first, then names that only contain it. */
export function filterSkills<T extends { name: string }>(
  skills: readonly T[],
  query: string,
): T[] {
  const needle = query.toLowerCase();
  const starts = skills.filter((skill) => skill.name.startsWith(needle));
  const holds = skills.filter(
    (skill) => !skill.name.startsWith(needle) && skill.name.includes(needle),
  );
  return [...starts, ...holds];
}
