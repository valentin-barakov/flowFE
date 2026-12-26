// Which text is a path to a local markdown file. Shared by the window and the checks. No I/O.

export const MARKDOWN_PATH_MAX = 1_024;

// A segment has no space. `.` and `..` are segments too; main refuses a path that leaves the repo and that repo's review folder.
const SEGMENT = "[A-Za-z0-9._@-]+";
// Absolute (`/a/b.md`) or relative with optional `./` and `../` prefixes, ending in `.md`.
const PATH = `(?:/|(?:\\.{1,2}/)*)(?:${SEGMENT}/)*${SEGMENT}\\.md`;
// Not preceded by a character that would make it the tail of a URL or a longer word.
const BEFORE = "(?<![A-Za-z0-9_@./:~-])";
// Not followed by more name (`a.mdx`) or an extension (`a.md.bak`). A final `.` is fine.
const AFTER = "(?![A-Za-z0-9_@/-]|\\.[A-Za-z0-9])";

const WHOLE = new RegExp(`^${PATH}$`);

export type TextPart = { kind: "text" | "path"; value: string };

/** True when `value` is, as a whole, a path to a `.md` file. */
export function isLocalMarkdownPath(value: string): boolean {
  return value.length <= MARKDOWN_PATH_MAX && WHOLE.test(value);
}

/** The path of a link `href` (a `#fragment` or `?query` is dropped), or null when it is not one. */
export function markdownPathFromHref(href: string): string | null {
  const end = href.search(/[#?]/);
  const target = end === -1 ? href : href.slice(0, end);
  return isLocalMarkdownPath(target) ? target : null;
}

/** Cuts `text` into plain text and markdown paths, in order. Joined, the parts give `text` back. */
export function splitLocalMarkdown(text: string): TextPart[] {
  const pattern = new RegExp(`${BEFORE}(${PATH})${AFTER}`, "g");
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const found = match[1];
    if (found === undefined || found.length > MARKDOWN_PATH_MAX) continue;
    if (match.index > last) parts.push({ kind: "text", value: text.slice(last, match.index) });
    parts.push({ kind: "path", value: found });
    last = match.index + found.length;
  }
  if (last < text.length) parts.push({ kind: "text", value: text.slice(last) });
  return parts;
}
