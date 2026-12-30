// Which shell commands Plan mode runs. The gate is asked about every command (claude-options.ts), so this list is all
// of them. It fails closed: Claude also has the Read, Grep, and Glob tools.
import path from "node:path";

/** What joins, redirects, expands, or continues a command. Refused anywhere in the text, inside quotes too. */
const SHELL_SYNTAX = /[\x00-\x08\x0A-\x1F\x7F;&|<>`$(){}\\!#]/;

/** A `%G` placeholder checks a signature, which starts gpg. git takes a `+`, `-`, or space between the two. */
const SIGNATURE_FORMAT = /%[-+ ]?G/;

/** The only `--sort` that `git branch` takes here, in one word. Sorting by any `signature` key starts gpg. */
const BRANCH_SORT = /^--sort=-?(refname|authordate|committerdate|creatordate|version:refname|v:refname)$/;

/** `short` is one word of letters after a single dash. `long` holds whole names, because git takes abbreviations. */
type Flags = { short: RegExp; long?: ReadonlySet<string> };

/** Where a run works: its own folder, and the repos a group chat gets on top. */
export type RunFolders = { cwd: string; dirs: readonly string[] };

const PROGRAMS = new Map<string, Flags>([
  ["ls", { short: /^-[1A-Za-z@,%]+$/, long: new Set(["--all", "--color"]) }],
  ["pwd", { short: /^-[LP]$/ }],
  ["cat", { short: /^-[AbeEnstTuv]+$/ }],
  ["head", { short: /^-([nc]\d*|\d+|q|v)$/, long: new Set(["--bytes", "--lines"]) }],
  // No -f, -F, or --follow: they never end.
  ["tail", { short: /^-([nc]\d*|\d+|q|r)$/, long: new Set(["--bytes", "--lines"]) }],
  ["wc", { short: /^-[cLlmw]+$/ }],
  ["stat", { short: /^-[FLcflnqrstx]+$/ }],
]);

/** What log, show, and diff share. Nothing here writes a file or starts a program. */
const HISTORY: Flags = {
  short: /^-([bcgimpqsuwzEFR]+|\d+|n\d*|U\d*|[MC]\d*%?|[SGL].*)$/,
  long: new Set(
    (
      "--abbrev --abbrev-commit --after --all --author --before --boundary --branches --cached --cc --cherry-pick " +
      "--color --color-words --committer --date --date-order --decorate --diff-algorithm --diff-filter --dirstat " +
      "--exit-code --extended-regexp --find-renames --first-parent --fixed-strings --follow --format --full-history " +
      "--full-index --function-context --graph --grep --histogram --ignore-all-space --ignore-blank-lines " +
      "--ignore-space-change --invert-grep --left-right --max-count --merge-base --merges --minimal --name-only " +
      "--name-status --no-color --no-decorate --no-ext-diff --no-index --no-merges --no-patch --no-prefix " +
      "--no-renames --no-textconv --numstat --oneline --patch --patience --pretty --quiet --raw " +
      "--regexp-ignore-case --relative --remotes --reverse --root --shortstat --since --skip --staged --stat " +
      "--summary --tags --topo-order --unified --until --word-diff"
    ).split(" "),
  ),
};

const GIT = new Map<string, Flags>([
  ["log", HISTORY],
  ["show", HISTORY],
  ["diff", HISTORY],
  [
    "status",
    {
      short: /^-([bsvz]+|u(no|normal|all)?)$/,
      long: new Set(
        (
          "--ahead-behind --branch --column --find-renames --ignore-submodules --ignored --long --no-ahead-behind " +
          "--no-column --no-renames --null --porcelain --renames --short --show-stash --untracked-files --verbose"
        ).split(" "),
      ),
    },
  ],
  [
    "blame",
    {
      short: /^-([bceflnpstw]+|[MC]\d*|L.*)$/,
      long: new Set(
        (
          "--abbrev --date --first-parent --ignore-rev --ignore-revs-file --incremental --line-porcelain --porcelain " +
          "--reverse --root --show-email --show-name --show-number --show-stats --since"
        ).split(" "),
      ),
    },
  ],
  [
    "rev-parse",
    {
      short: /^-q$/,
      long: new Set(
        (
          "--abbrev-ref --absolute-git-dir --all --branches --git-common-dir --git-dir --is-bare-repository " +
          "--is-inside-git-dir --is-inside-work-tree --is-shallow-repository --quiet --remotes --short --show-cdup " +
          "--show-prefix --show-superproject-working-tree --show-toplevel --symbolic --symbolic-full-name --tags " +
          "--verify"
        ).split(" "),
      ),
    },
  ],
  [
    "ls-files",
    {
      short: /^-[cdikmostuz]+$/,
      long: new Set(
        (
          "--abbrev --cached --deleted --directory --error-unmatch --exclude --exclude-standard --full-name " +
          "--ignored --killed --modified --no-empty-directory --others --stage --unmerged"
        ).split(" "),
      ),
    },
  ],
  // Listing only: none of the flags that create, move, copy, delete, or edit a branch.
  [
    "branch",
    {
      short: /^-[airv]+$/,
      long: new Set(
        (
          "--abbrev --all --color --column --contains --format --ignore-case --list --merged --no-abbrev --no-color " +
          "--no-column --no-contains --no-merged --omit-empty --points-at --remotes --show-current --sort --verbose"
        ).split(" "),
      ),
    },
  ],
]);

/** The words as the shell reads them, quotes removed. Null for an open quote or a word the shell would expand. */
function words(command: string): string[] | null {
  const found: string[] = [];
  let word = "";
  let started = false;
  let quote = "";
  for (const char of command) {
    if (quote !== "") {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === " " || char === "\t") {
      if (started) found.push(word);
      word = "";
      started = false;
    } else {
      // A glob can turn into a file name that looks like a flag. `~`, `=`, and `^` expand where a word or value starts.
      if ("*?[]".includes(char)) return null;
      if (!started && "~=^".includes(char)) return null;
      if (char === "~" && (word.endsWith("=") || word.endsWith(":"))) return null;
      word += char;
      started = true;
    }
  }
  if (quote !== "") return null;
  if (started) found.push(word);
  return found;
}

/**
 * Every word that starts with a dash is checked, after `--` too: a flag that takes a value can swallow the `--`, and
 * git then reads the next word as an option (`git blame -S -- --output=x` writes x).
 */
function flagsAllowed(args: readonly string[], flags: Flags): boolean {
  return args.every((arg) => {
    if (arg === "--" || !arg.startsWith("-")) return true;
    if (arg.startsWith("--")) return flags.long?.has(arg.split("=", 1)[0]) === true;
    return flags.short.test(arg);
  });
}

/**
 * Whether `git -C` may name `dir`: a folder of the run itself. Not one inside it, because a bare repo there brings its
 * own git config. And no `..`: after a symlink it lands somewhere else than the words say.
 */
function isRunFolder(dir: string, { cwd, dirs }: RunFolders): boolean {
  if (dir.split("/").includes("..")) return false;
  const target = path.resolve(cwd, dir);
  return [cwd, ...dirs].some((folder) => path.resolve(folder) === target);
}

/** One simple command that only reads. `folders` are what `git -C` may name. Without them `-C` is refused. */
export function isReadOnlyCommand(command: string, folders?: RunFolders): boolean {
  if (SHELL_SYNTAX.test(command)) return false;
  const [program = "", ...args] = words(command) ?? [];
  if (program === "git") {
    // `-C <folder>`, as two words, is all that may come before the subcommand: `git -c` and the rest change what it does.
    const inFolder = args[0] === "-C";
    if (inFolder && (folders === undefined || !isRunFolder(args[1] ?? "", folders))) return false;
    const [subcommand = "", ...rest] = inFolder ? args.slice(2) : args;
    const flags = GIT.get(subcommand);
    if (flags === undefined || rest.some((arg) => SIGNATURE_FORMAT.test(arg))) return false;
    if (subcommand === "branch") {
      // A name after `git branch` creates that branch.
      if (rest.some((arg) => arg === "--" || !arg.startsWith("-"))) return false;
      if (rest.some((arg) => arg.startsWith("--sort") && !BRANCH_SORT.test(arg))) return false;
    }
    return flagsAllowed(rest, flags);
  }
  const flags = PROGRAMS.get(program);
  if (flags === undefined) return false;
  // `tail +10f` is the old way to say -f.
  if (program === "tail" && args.some((arg) => arg.startsWith("+") && !/^\+\d+$/.test(arg))) return false;
  return flagsAllowed(args, flags);
}
