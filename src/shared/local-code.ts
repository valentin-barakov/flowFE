// Which text is a path to a local code file, with an optional `:line` or `:line:col`.
// Shared by the window and the checks. No I/O. `.md` is handled by local-markdown.ts, not here.

export const CODE_PATH_MAX = 1_024;

// Source and config file extensions a path may end in. `.md` is deliberately absent (D-21 owns it).
export const CODE_EXTENSIONS = [
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "jsonc",
  "css", "scss", "sass", "less", "html", "vue", "svelte",
  "py", "rb", "go", "rs", "java", "kt", "kts", "c", "h", "cc", "cpp", "hpp", "cs",
  "php", "swift", "sh", "bash", "zsh",
  "yml", "yaml", "toml", "ini", "cfg", "conf", "env",
  "sql", "graphql", "gql", "proto", "txt", "xml",
] as const;

export type CodeRef = { path: string; line?: number; col?: number };

// A segment has no space. `.` and `..` are segments too; main refuses any path that leaves the repo.
const SEGMENT = "[A-Za-z0-9._@-]+";
const EXT = CODE_EXTENSIONS.join("|");
// Absolute (`/a/b.ts`) or relative with optional `./` and `../` prefixes, ending in a code extension.
const PATH = `(?:/|(?:\\.{1,2}/)*)(?:${SEGMENT}/)*${SEGMENT}\\.(?:${EXT})`;
// An optional trailing `:line` or `:line:col`.
const LINECOL = "(?::(\\d{1,7})(?::(\\d{1,7}))?)?";
// Not preceded by a character that would make it the tail of a URL or a longer word.
const BEFORE = "(?<![A-Za-z0-9_@./:~-])";
// Not followed by more name (`a.tsx` after `a.ts`) or an extension (`a.ts.bak`). A final `.` is fine.
const AFTER = "(?![A-Za-z0-9_@/-]|\\.[A-Za-z0-9])";

const WHOLE = new RegExp(`^(${PATH})${LINECOL}$`);

export type CodePart = { kind: "text"; value: string } | { kind: "code"; value: string; ref: CodeRef };

function refFrom(path: string, line: string | undefined, col: string | undefined): CodeRef {
  const ref: CodeRef = { path };
  if (line !== undefined) ref.line = Number(line);
  if (col !== undefined) ref.col = Number(col);
  return ref;
}

/** The code reference for `value` when it is, as a whole, a path to a code file (with optional line/col). */
export function parseCodePath(value: string): CodeRef | null {
  if (value.length > CODE_PATH_MAX) return null;
  const match = WHOLE.exec(value);
  if (match === null || match[1] === undefined) return null;
  return refFrom(match[1], match[2], match[3]);
}

/** The code reference of a link `href` (a `#fragment` or `?query` is dropped), or null when it is not one. */
export function codeRefFromHref(href: string): CodeRef | null {
  const end = href.search(/[#?]/);
  const target = end === -1 ? href : href.slice(0, end);
  return parseCodePath(target);
}

/** Cuts `text` into plain text and code paths, in order. Joined, the parts give `text` back. */
export function splitLocalCode(text: string): CodePart[] {
  const pattern = new RegExp(`${BEFORE}(${PATH})${LINECOL}${AFTER}`, "g");
  const parts: CodePart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const found = match[0];
    const path = match[1];
    if (path === undefined || found.length > CODE_PATH_MAX) continue;
    if (match.index > last) parts.push({ kind: "text", value: text.slice(last, match.index) });
    parts.push({ kind: "code", value: found, ref: refFrom(path, match[2], match[3]) });
    last = match.index + found.length;
  }
  if (last < text.length) parts.push({ kind: "text", value: text.slice(last) });
  return parts;
}
