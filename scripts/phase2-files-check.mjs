// Checks the rules and skills file service: round trip, name checks, symlink escapes, stale saves,
// front matter that a save keeps, and the "Also save to" write.
// Run from the repo root:
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/phase2-files-check.mjs
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createRulesSkills } from "../src/main/instructions/rules-skills-service.ts";
import { COMMANDS } from "../src/shared/ipc.ts";

test("rules and skills round-trip inside the folder", () => {
  const root = tempFolder();
  try {
    const files = createRulesSkills();
    const rule = files.writeRule(root, {
      name: "pirate",
      description: "Speak like a pirate",
      alwaysApply: true,
      globs: "",
      body: "Always answer in pirate speak.",
    });
    assert.equal(rule.alwaysApply, true);
    assert.equal(rule.body, "Always answer in pirate speak.");
    const disk = readFileSync(path.join(root, ".cursor", "rules", "pirate.mdc"), "utf8");
    assert.match(disk, /alwaysApply: true/);
    assert.match(disk, /Always answer in pirate speak\./);
    assert.deepEqual(
      files.listRules(root).map((item) => item.name),
      ["pirate"],
    );

    const quoted = files.writeRule(root, {
      name: "pirate",
      description: "Note: be brief",
      alwaysApply: false,
      globs: "**/*.{ts,tsx}",
      body: "Be strict.\n",
    });
    assert.equal(quoted.description, "Note: be brief");
    assert.equal(quoted.globs, "**/*.{ts,tsx}");
    assert.equal(quoted.body, "Be strict.");

    const skill = files.writeSkill(root, {
      name: "pirate-voice",
      description: "Answers in pirate speak",
      body: "Use pirate speak for every answer.",
    });
    assert.equal(skill.name, "pirate-voice");
    assert.equal(existsSync(path.join(root, ".cursor", "skills", "pirate-voice", "SKILL.md")), true);
    assert.equal(files.readSkill(root, "pirate-voice").body, "Use pirate speak for every answer.");

    const agents = files.writeAgents(root, "Project notes.\n");
    assert.equal(agents.body, "Project notes.");
    assert.equal(files.readAgents(root).body, "Project notes.");

    files.deleteRule(root, "pirate");
    assert.equal(files.listRules(root).length, 0);
    assert.throws(() => files.readRule(root, "pirate"), (error) => error.code === "not_found");
    files.deleteSkill(root, "pirate-voice");
    assert.equal(existsSync(path.join(root, ".cursor", "skills", "pirate-voice")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("preserveFrontMatter keeps extra keys on a second write and drops them otherwise", () => {
  const root = tempFolder();
  try {
    const files = createRulesSkills();
    files.writeSkill(root, {
      name: "ship",
      description: "Ship it",
      body: "Go.",
    });
    files.writeRule(root, {
      name: "brief",
      description: "Be brief",
      alwaysApply: false,
      globs: "",
      body: "Short.",
    });
    const skillFile = path.join(root, ".cursor", "skills", "ship", "SKILL.md");
    const ruleFile = path.join(root, ".cursor", "rules", "brief.mdc");
    const withExtra = (file) => {
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace("\n---\n", "\ndisable-model-invocation: true\n---\n"));
    };
    withExtra(skillFile);
    withExtra(ruleFile);

    files.writeSkill(root, { name: "ship", description: "Ship it", body: "Go now." }, true);
    files.writeRule(root, {
      name: "brief",
      description: "Be brief",
      alwaysApply: false,
      globs: "",
      body: "Shorter.",
    }, true);
    assert.match(readFileSync(skillFile, "utf8"), /disable-model-invocation: true/);
    assert.match(readFileSync(ruleFile, "utf8"), /disable-model-invocation: true/);

    files.writeSkill(root, { name: "ship", description: "Ship it", body: "Go now." }, false);
    files.writeRule(root, {
      name: "brief",
      description: "Be brief",
      alwaysApply: false,
      globs: "",
      body: "Shorter.",
    }, false);
    assert.doesNotMatch(readFileSync(skillFile, "utf8"), /disable-model-invocation/);
    assert.doesNotMatch(readFileSync(ruleFile, "utf8"), /disable-model-invocation/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unchanged save does not mark the folder dirty again", () => {
  const root = tempFolder();
  try {
    const files = createRulesSkills();
    const rule = {
      name: "plain",
      description: "One",
      alwaysApply: false,
      globs: "",
      body: "Hello",
    };
    files.writeRule(root, rule);
    const seen = files.seenDirty(root);
    assert.notEqual(seen, 0);
    files.writeRule(root, rule);
    assert.equal(files.seenDirty(root), seen);
    files.writeRule(root, { ...rule, body: "Hello again" });
    const next = files.seenDirty(root);
    assert.notEqual(next, seen);
    files.clearDirty(root, seen);
    assert.equal(files.seenDirty(root), next);
    files.clearDirty(root, next);
    assert.equal(files.seenDirty(root), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("existing cursor files are read, and bad names are refused", () => {
  const root = tempFolder();
  try {
    const rulesDir = path.join(root, ".cursor", "rules");
    mkdirSync(rulesDir, { recursive: true });
    writeFileSync(
      path.join(rulesDir, "typescript.mdc"),
      '---\ndescription: TypeScript defaults\nglobs: "**/*.{ts,tsx}"\nalwaysApply: false\n---\n\n# TypeScript\n\nBe strict.\n',
    );
    writeFileSync(path.join(rulesDir, "Bad.mdc"), "nope\n");
    writeFileSync(
      path.join(rulesDir, "listed.mdc"),
      "---\ndescription: From a list\nglobs:\n  - \"**/*.ts\"\n  - \"**/*.tsx\"\nalwaysApply: true\n---\nBody\n",
    );
    const files = createRulesSkills();
    const names = files.listRules(root).map((item) => item.name);
    assert.deepEqual(names, ["listed", "typescript"]);
    const typed = files.readRule(root, "typescript");
    assert.equal(typed.description, "TypeScript defaults");
    assert.equal(typed.globs, "**/*.{ts,tsx}");
    assert.equal(typed.alwaysApply, false);
    assert.match(typed.body, /Be strict\./);
    assert.equal(files.readRule(root, "listed").globs, "**/*.ts, **/*.tsx");
    assert.throws(() => files.writeRule(root, {
      name: "../etc",
      description: "",
      alwaysApply: false,
      globs: "",
      body: "x",
    }), (error) => error.code === "not_allowed");
    assert.equal(files.readAgents(root).body, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a symlink that leaves the folder is refused and not written through", () => {
  const root = tempFolder();
  const outside = tempFolder();
  try {
    const files = createRulesSkills();
    symlinkSync(outside, path.join(root, ".cursor"));
    assert.throws(() => files.writeRule(root, {
      name: "pirate",
      description: "",
      alwaysApply: true,
      globs: "",
      body: "nope",
    }), (error) => error.code === "not_allowed");
    assert.equal(existsSync(path.join(outside, "rules", "pirate.mdc")), false);
    assert.equal(existsSync(path.join(outside, "pirate.mdc")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a rules directory symlink that leaves the folder is refused", () => {
  const root = tempFolder();
  const outside = tempFolder();
  try {
    mkdirSync(path.join(root, ".cursor"));
    symlinkSync(outside, path.join(root, ".cursor", "rules"));
    const files = createRulesSkills();
    assert.throws(() => files.writeRule(root, {
      name: "pirate",
      description: "",
      alwaysApply: true,
      globs: "",
      body: "nope",
    }), (error) => error.code === "not_allowed");
    assert.equal(existsSync(path.join(outside, "pirate.mdc")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

/** A Claude rule written by hand, then a save from the form that changes only the body. */
function claudeRule(source) {
  const root = tempFolder();
  const file = path.join(root, ".claude", "rules", "api.md");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, source);
  return { root, file, files: createRulesSkills() };
}

test("a Claude rule written by hand keeps every path through a save", () => {
  const api = "src/api/**, src/web/**";
  const lists = {
    "a comment first": 'paths:\n  # API code\n  - "src/api/**"\n  # Web code\n  - "src/web/**"',
    "a comment and a blank line in the middle": 'paths:\n  - "src/api/**"\n\n  # Web code\n  - "src/web/**"',
    "a comment at the margin": 'paths:\n# where\n- src/api/**\n- src/web/**',
    "a comment after an item": 'paths:\n  - "src/api/**" # the API\n  - src/web/** # the pages',
    "a comment after paths:": "paths: # where\n  - 'src/api/**'\n  - 'src/web/**'",
    "a list over several lines": 'paths: [\n  "src/api/**", # the API\n\n  # Web code\n  src/web/**,\n]',
    "a list on one line, with a comment": 'paths: ["src/api/**", "src/web/**"] # both',
    "a list on the next line": 'paths:\n  [src/api/**, src/web/**]',
    "one value": "paths: src/api/**, src/web/**",
    "one quoted value": 'paths: "src/api/**, src/web/**" # both',
    "one value on the next line": "paths:\n  src/api/**, src/web/**",
    "other keys around it": 'description: Use it when: editing\ntags:\n- a\npaths:\n- "src/api/**"\n- "src/web/**"\nowner: >\n  web',
    "Windows line ends": 'paths:\r\n  # API code\r\n  - "src/api/**"\r\n  - "src/web/**"',
  };
  for (const [label, list] of Object.entries(lists)) {
    const { root, files } = claudeRule(`---\n${list}\n---\nUse tabs.\n`);
    try {
      const rule = files.readRule(root, "api", "claude");
      assert.deepEqual({ globs: rule.globs, alwaysApply: rule.alwaysApply }, { globs: api, alwaysApply: false }, label);
      files.writeRule(root, { ...rule, body: "Use spaces." }, false, "claude");
      assert.deepEqual(files.readRule(root, "api", "claude"), { ...rule, body: "Use spaces." }, label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("braces, brackets, and stars in a hand-written path stay one path each", () => {
  const forms = {
    'paths:\n  - src/**/*.{ts,tsx}\n  - app/[locale]/**': "src/**/*.{ts,tsx}, app/[locale]/**",
    'paths: [src/**/*.{ts,tsx}, app/[locale]/**]': "src/**/*.{ts,tsx}, app/[locale]/**",
    'paths:\n- **/*.ts\n- {src,test}/**': "**/*.ts, {src,test}/**",
    'paths: **/*.{ts,tsx}': "**/*.{ts,tsx}",
  };
  for (const [list, globs] of Object.entries(forms)) {
    const { root, files } = claudeRule(`---\n${list}\n---\nUse tabs.\n`);
    try {
      const rule = files.readRule(root, "api", "claude");
      assert.equal(rule.globs, globs, list);
      files.writeRule(root, rule, false, "claude");
      assert.equal(files.readRule(root, "api", "claude").globs, globs, list);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("a Claude rule whose paths cannot be read, or do not fit the form, is never written over", () => {
  const long = Array.from({ length: 60 }, (_, index) => `  - "packages/service-${index}/src/**"`).join("\n");
  const sources = {
    "a nested list": "---\npaths:\n  -\n    - src/**\n---\nText.\n",
    "a mapping": "---\npaths:\n  include: src/**\n---\nText.\n",
    "a text block": "---\npaths: |\n  src/**\n---\nText.\n",
    "a list that does not close": '---\npaths: [\n  "src/**"\n---\nText.\n',
    "an open quote": '---\npaths:\n  - "src/**\n---\nText.\n',
    "a comma in a quoted item": '---\npaths:\n  - "src/a,b/**"\n---\nText.\n',
    "paths twice": "---\npaths: a/**\npaths: b/**\n---\nText.\n",
    "a quoted key": '---\n"paths": src/**\n---\nText.\n',
    "text between two rules": "---\nNotes about the API.\n---\nText.\n",
    "more than the form holds": `---\npaths:\n${long}\n---\nText.\n`,
  };
  for (const [label, source] of Object.entries(sources)) {
    const { root, file, files } = claudeRule(source);
    try {
      // Reading stays lenient, for the list and the form.
      assert.deepEqual(files.listRules(root, "claude").map((rule) => [rule.name, rule.alwaysApply]), [["api", false]], label);
      const rule = files.readRule(root, "api", "claude");
      assert.ok(rule.globs.length <= 1000, label);
      const saves = [
        [{ ...rule, body: "New." }, false],
        [{ ...rule, alwaysApply: true, globs: "", body: "New." }, false],
        [{ ...rule, globs: "src/**", body: "New." }, true],
      ];
      for (const [next, keep] of saves) {
        assert.throws(
          () => files.writeRule(root, next, keep, "claude"),
          (error) => error.code === "conflict" && /so the file was not changed/.test(error.message),
          label,
        );
      }
      assert.equal(readFileSync(file, "utf8"), source, label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("an always-on Claude rule whose body starts with --- reads back the same", () => {
  const root = tempFolder();
  try {
    const files = createRulesSkills();
    const rule = { name: "lines", description: "", alwaysApply: true, globs: "", body: "---\npaths: x\n---\nText" };
    assert.deepEqual(files.writeRule(root, rule, false, "claude"), rule);
    assert.deepEqual(files.readRule(root, "lines", "claude"), rule);
    assert.deepEqual(files.writeRule(root, rule, true, "claude"), rule);
    assert.equal(readFileSync(path.join(root, ".claude", "rules", "lines.md"), "utf8"), "---\n---\n---\npaths: x\n---\nText\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const pathsRule = (globs) => `---\npaths:\n${globs.map((glob) => `  - "${glob}"`).join("\n")}\n---\nUse tabs.\n`;
const changedOnDisk = (error) => error.code === "conflict" && /changed on disk.*Open the rule again/.test(error.message);

test("a save does not write over Always apply or Globs that changed since the form read the rule", () => {
  const long = Array.from({ length: 60 }, (_, index) => `packages/service-${index}/src/**`);
  const cases = {
    "paths the form could not read, then fixed": ["---\npaths: >-\n  src/api/**\n---\nUse tabs.\n", pathsRule(["src/api/**"])],
    "paths too long for the form, then shortened": [pathsRule(long), pathsRule(["packages/*/src/**"])],
    "paths changed": [pathsRule(["src/a/**"]), pathsRule(["src/b/**"])],
    "paths removed": [pathsRule(["src/a/**"]), "Use tabs.\n"],
    "paths added": ["Use tabs.\n", pathsRule(["src/a/**"])],
  };
  for (const [label, [before, after]] of Object.entries(cases)) {
    const { root, file, files } = claudeRule(before);
    try {
      const opened = files.readRule(root, "api", "claude");
      writeFileSync(file, after);
      assert.throws(() => files.writeRule(root, { ...opened, body: "New." }, false, "claude", { opened }), changedOnDisk, label);
      assert.equal(readFileSync(file, "utf8"), after, label);
      // Opening the rule again shows the new file, and saving from there works, twice in a row.
      const again = files.readRule(root, "api", "claude");
      const saved = files.writeRule(root, { ...again, body: "New." }, false, "claude", { opened: again });
      files.writeRule(root, { ...saved, body: "Newer." }, false, "claude", { opened: saved });
      assert.deepEqual(files.readRule(root, "api", "claude"), { ...again, body: "Newer." }, label);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("the same holds for a Cursor rule, and a change to the body on disk does not stop a save", () => {
  const rule = (keys, body = "Body.") => `---\ndescription: d\n${keys}\n---\n${body}\n`;
  const { root, files, put } = tree({ ".cursor/rules/a.mdc": rule("alwaysApply: false") });
  try {
    const opened = files.readRule(root, "a");
    for (const keys of ["alwaysApply: true", 'globs: "src/**"\nalwaysApply: false']) {
      put(".cursor/rules/a.mdc", rule(keys));
      assert.throws(() => files.writeRule(root, { ...opened, body: "New." }, false, "cursor", { opened }), changedOnDisk, keys);
    }
    put(".cursor/rules/a.mdc", rule("alwaysApply: false", "Edited outside."));
    files.writeRule(root, { ...opened, body: "New." }, false, "cursor", { opened });
    assert.equal(files.readRule(root, "a").body, "New.");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every save of a Claude skill keeps its other front matter, and the new name and description win", () => {
  const extra = [
    "disable-model-invocation: true",
    '"user-invocable": false',
    "model : haiku",
    "team.owner: web",
    "allowed-tools:\n  - Read\n  - Bash(git log:*)",
    "hooks:\n  PreToolUse:\n    - matcher: Bash\n\n      command: ./check.sh",
    "metadata: >\n  two\n  lines",
  ].join("\n");
  const file = ".claude/skills/release/SKILL.md";
  const { root, files, read } = tree({ [file]: `---\nname: old-name\n"description" : >\n  Old,\n  folded.\n${extra}\n---\nOld steps.\n` });
  try {
    const skill = { name: "release", description: "New description", body: "New steps." };
    const expected = `---\nname: release\ndescription: New description\n${extra}\n---\nNew steps.\n`;
    files.writeSkill(root, skill, false, "claude");
    assert.equal(read(file), expected);
    files.writeSkill(root, skill, true, "claude");
    assert.equal(read(file), expected);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every save of a Claude rule keeps its other front matter", () => {
  const extra = "description: >\n  Two\n  lines.\ntags: [a,\n  b]\nowner:\n- web";
  const file = ".claude/rules/api.md";
  const { root, files, read } = tree({ [file]: `---\n${extra}\npaths:\n  - "src/**"\n---\nOld.\n` });
  try {
    const rule = { name: "api", description: "", alwaysApply: false, globs: "lib/**", body: "New." };
    const expected = `---\npaths:\n  - "lib/**"\n${extra}\n---\nNew.\n`;
    files.writeRule(root, rule, false, "claude");
    assert.equal(read(file), expected);
    files.writeRule(root, rule, false, "claude");
    assert.equal(read(file), expected);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the Also save to write is asked about only when a file of that name would change", () => {
  const { root, files, read } = tree({});
  try {
    const rule = { name: "style", description: "", alwaysApply: true, globs: "", body: "Use tabs." };
    const skill = { name: "ship", description: "Ship it", body: "Go." };
    for (const tool of ["cursor", "claude"]) {
      assert.equal(files.ruleCopyReplaces(root, rule, tool), false);
      assert.equal(files.skillCopyReplaces(root, skill, tool), false);
    }
    // Looking makes no folder.
    assert.equal(existsSync(path.join(root, ".cursor")) || existsSync(path.join(root, ".claude")), false);
    files.writeRule(root, rule, false, "claude", { copy: true });
    files.writeSkill(root, skill, true, "claude");
    assert.equal(files.ruleCopyReplaces(root, rule, "claude"), false);
    assert.equal(files.skillCopyReplaces(root, skill, "claude"), false);
    const before = [read(".claude/rules/style.md"), read(".claude/skills/ship/SKILL.md")];
    assert.equal(files.ruleCopyReplaces(root, { ...rule, body: "Use spaces." }, "claude"), true);
    assert.equal(files.skillCopyReplaces(root, { ...skill, description: "Ship now" }, "claude"), true);
    assert.deepEqual([read(".claude/rules/style.md"), read(".claude/skills/ship/SKILL.md")], before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Claude rule saved over a Cursor one keeps its description, its other keys, and when it applies", () => {
  const file = ".cursor/rules/style.mdc";
  const front = "description: >-\n  When editing\n  TypeScript.\nalwaysApply: false\nowner: web\nnotes:\n  - one";
  const source = `---\n${front}\n---\n\nOld Cursor body.\n`;
  const { root, files, read } = tree({ [file]: source });
  try {
    // A Claude rule with no paths shows "Always apply" in the form, and says no more than that about Cursor.
    const always = { name: "style", description: "", alwaysApply: true, globs: "", body: "New body." };
    assert.equal(files.ruleCopyReplaces(root, always, "cursor", always), true);
    assert.equal(read(file), source);
    files.writeRule(root, always, false, "cursor", { opened: always, copy: true });
    assert.equal(read(file), `---\n${front}\n---\nNew body.\n`);
    assert.equal(files.ruleCopyReplaces(root, always, "cursor", always), false);

    const limited = { ...always, alwaysApply: false, globs: "src/**, docs/**" };
    files.writeRule(root, limited, false, "cursor", { opened: always, copy: true });
    assert.equal(read(file), `---\n${front}\nglobs: "src/**, docs/**"\n---\nNew body.\n`);

    // This save took the paths away, so the rule now applies to every file.
    files.writeRule(root, always, false, "cursor", { opened: limited, copy: true });
    assert.equal(read(file), `---\n${front.replace("alwaysApply: false", "alwaysApply: true")}\n---\nNew body.\n`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Cursor file that already says the same is not asked about, however it was written", () => {
  const source = "---\ndescription: d\nglobs: **/*.ts,**/*.tsx\nalwaysApply: false\n---\nUse tabs.\n";
  const { root, files } = tree({ ".cursor/rules/style.mdc": source });
  try {
    const rule = { name: "style", description: "", alwaysApply: false, globs: "**/*.ts, **/*.tsx", body: "Use tabs." };
    assert.equal(files.ruleCopyReplaces(root, rule, "cursor", rule), false);
    // With no paths before or after, the Cursor file keeps its globs.
    const always = { ...rule, alwaysApply: true, globs: "" };
    assert.equal(files.ruleCopyReplaces(root, always, "cursor", always), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a copy over a Cursor rule with Windows line ends reads every key", () => {
  const file = ".cursor/rules/style.mdc";
  const { root, files, read } = tree({ [file]: "---\r\ndescription: d\r\nalwaysApply: true\r\n---\r\nOld.\r\n" });
  try {
    const rule = { name: "style", description: "", alwaysApply: false, globs: "src/**", body: "New." };
    files.writeRule(root, rule, false, "cursor", { copy: true });
    assert.equal(read(file), '---\ndescription: d\nalwaysApply: false\nglobs: "src/**"\n---\nNew.\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Cursor rule or skill saved over the other tool's keeps that file's other keys", () => {
  const { root, files, read } = tree({
    ".claude/rules/style.md": '---\npaths:\n  - "old/**"\ndescription: Mine\n---\nOld.\n',
    ".cursor/skills/ship/SKILL.md": "---\nname: ship\ndescription: Cursor ship\nmode: manual\n---\nCursor steps.\n",
  });
  try {
    const rule = { name: "style", description: "Cursor text", alwaysApply: false, globs: "src/**", body: "New." };
    assert.equal(files.ruleCopyReplaces(root, rule, "claude"), true);
    files.writeRule(root, rule, false, "claude", { copy: true });
    assert.equal(read(".claude/rules/style.md"), '---\npaths:\n  - "src/**"\ndescription: Mine\n---\nNew.\n');
    const skill = { name: "ship", description: "Claude ship", body: "Claude steps." };
    assert.equal(files.skillCopyReplaces(root, skill, "cursor"), true);
    files.writeSkill(root, skill, true, "cursor");
    assert.equal(read(".cursor/skills/ship/SKILL.md"), "---\nname: ship\ndescription: Claude ship\nmode: manual\n---\nClaude steps.\n");
    assert.equal(files.skillCopyReplaces(root, skill, "cursor"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a copy that would be refused is not asked about, and is refused", () => {
  const source = "---\npaths: |\n  src/**\n---\nOld.\n";
  const { root, files, read } = tree({ ".claude/rules/style.md": source });
  try {
    const rule = { name: "style", description: "", alwaysApply: true, globs: "", body: "New." };
    assert.equal(files.ruleCopyReplaces(root, rule, "claude"), false);
    assert.throws(() => files.writeRule(root, rule, false, "claude", { copy: true }), (error) => error.code === "conflict");
    assert.equal(read(".claude/rules/style.md"), source);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("after a save to both trees, the next save of the same rule or skill is not asked about", () => {
  const file = ".cursor/rules/style.mdc";
  const { root, files, read, put } = tree({
    ".claude/rules/style.md": pathsRule(["src/**"]),
    [file]: "---\ndescription: d\nalwaysApply: false\nowner: web\n---\nCursor body.\n",
  });
  try {
    // The blank line at the end stays in the copy, and is gone from what the form reads back.
    const typed = { ...files.readRule(root, "style", "claude"), body: "Two.\n\n" };
    const was = files.writeRule(root, typed, false, "claude");
    files.writeRule(root, typed, false, "cursor", { copy: true });
    const next = { ...was, body: "Three." };
    assert.equal(files.ruleCopyReplaces(root, next, "cursor", was), false);
    assert.equal(files.ruleCopyReplaces(root, { ...next, globs: "lib/**" }, "cursor", was), false);
    assert.equal(files.ruleCopyReplaces(root, { ...next, alwaysApply: true, globs: "" }, "cursor", was), false);
    // A new rule or draft under that name was not read from any file.
    assert.equal(files.ruleCopyReplaces(root, next, "cursor"), true);

    const synced = read(file);
    put(file, synced.replaceAll("\n", "\r\n"));
    assert.equal(files.ruleCopyReplaces(root, next, "cursor", was), false);
    for (const changed of [synced.replace("Two.", "Edited in Cursor."), synced.replace("src/**", "docs/**")]) {
      put(file, changed);
      assert.equal(files.ruleCopyReplaces(root, next, "cursor", was), true, changed);
    }

    // The other direction: a Cursor rule that was copied to Claude.
    const cursorWas = files.readRule(root, "style");
    const cursorNext = { ...cursorWas, body: "Four." };
    files.writeRule(root, cursorWas, false, "claude", { copy: true });
    assert.equal(files.ruleCopyReplaces(root, cursorNext, "claude", cursorWas), false);
    put(".claude/rules/style.md", "Edited in Claude.\n");
    assert.equal(files.ruleCopyReplaces(root, cursorNext, "claude", cursorWas), true);

    const skill = { name: "ship", description: "Ship it", body: "Go." };
    const skillFile = ".cursor/skills/ship/SKILL.md";
    files.writeSkill(root, skill, true, "cursor");
    assert.equal(files.skillCopyReplaces(root, { ...skill, body: "Go now." }, "cursor", skill), false);
    assert.equal(files.skillCopyReplaces(root, { ...skill, body: "Go now." }, "cursor"), true);
    put(skillFile, read(skillFile).replace("Ship it", "Ship from Cursor"));
    assert.equal(files.skillCopyReplaces(root, { ...skill, body: "Go now." }, "cursor", skill), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a save that adds paths is asked about when the Cursor file has globs of its own", () => {
  const file = ".cursor/rules/style.mdc";
  const own = '---\ndescription: d\nglobs: "docs/**"\nalwaysApply: false\n---\nUse tabs.\n';
  const { root, files, put } = tree({ [file]: own });
  try {
    // A rule with no paths left those globs alone, so the file still holds its copy.
    const was = { name: "style", description: "", alwaysApply: true, globs: "", body: "Use tabs." };
    const limited = { ...was, alwaysApply: false, globs: "src/**" };
    assert.equal(files.ruleCopyReplaces(root, { ...was, body: "Use spaces." }, "cursor", was), false);
    assert.equal(files.ruleCopyReplaces(root, limited, "cursor", was), true);
    assert.equal(files.ruleCopyReplaces(root, { ...limited, globs: "docs/**", body: "Use spaces." }, "cursor", was), false);
    put(file, "---\ndescription: d\nalwaysApply: false\n---\nUse tabs.\n");
    assert.equal(files.ruleCopyReplaces(root, limited, "cursor", was), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the window may send what the form read, and only the two settings of it", () => {
  const input = COMMANDS["flow:rules.write"].input;
  const rule = { repo: "api", tool: "claude", name: "a", description: "", alwaysApply: false, globs: "", body: "b" };
  assert.equal(input.safeParse({ ...rule, opened: { alwaysApply: false, globs: "src/**" }, copy: true }).success, true);
  assert.equal(input.safeParse({ ...rule, opened: undefined }).success, true);
  assert.equal(input.safeParse({ ...rule, opened: { alwaysApply: false, globs: "", body: "x" } }).success, false);
  assert.equal(input.safeParse({ ...rule, opened: { alwaysApply: false, globs: "x".repeat(1_001) } }).success, false);
  const was = { name: "a", description: "", alwaysApply: true, globs: "", body: "b" };
  assert.equal(COMMANDS["flow:rules.copyCheck"].input.safeParse({ ...rule, was }).success, true);
  assert.equal(COMMANDS["flow:skills.copyCheck"].input.safeParse({ repo: "api", name: "a", description: "", body: "b", was }).success, true);
  assert.equal(COMMANDS["flow:skills.copyCheck"].input.safeParse({ repo: "api", name: "../a", description: "", body: "b" }).success, false);
});

test("a skill description on several lines is read whole, and stays as written when a save does not change it", () => {
  const whole = "Use when the user asks to deploy: now.";
  const styles = {
    folded: "description: >-\n  Use when the user\n  asks to deploy: now.",
    literal: "description: |\n  Use when the user\n\n  asks to deploy: now.",
    indicator: "description: >2- # why\n  Use when the user\n  asks to deploy: now.",
    wrapped: "description: Use when the user\n  asks to deploy: now.",
    quoted: 'description: "Use when the user\n  asks to deploy: now."',
    below: "description:\n  Use when the user\n  asks to deploy: now.",
  };
  for (const tool of ["claude", "cursor"]) {
    const file = `.${tool}/skills/ship/SKILL.md`;
    for (const [style, description] of Object.entries(styles)) {
      for (const [from, end] of [["\n", "lf"], ["\r\n", "crlf"]]) {
        // Last in the front matter, and with a key after it.
        for (const extra of ["", "\nallowed-tools: Read"]) {
          const text = `---\nname: ship\n${description}${extra}\n---\nGo.\n`;
          const { root, files, read } = tree({ [file]: text.replaceAll("\n", from) });
          const label = `${tool} ${style} ${end}${extra === "" ? "" : " with a key after it"}`;
          try {
            const skill = files.readSkill(root, "ship", tool);
            assert.equal(skill.description, whole, label);
            assert.equal(files.listSkills(root, tool)[0]?.description, whole, label);
            files.writeSkill(root, { ...skill, body: "Go now." }, true, tool);
            assert.equal(read(file), text.replace("Go.", "Go now."), label);
            assert.equal(files.readSkill(root, "ship", tool).description, whole, label);
            // A plain Cursor save drops the other keys, and still keeps the description.
            files.writeSkill(root, { ...skill, body: "Go again." }, false, tool);
            assert.equal(files.readSkill(root, "ship", tool).description, whole, label);
            // Changed words replace every line of the old description.
            files.writeSkill(root, { ...skill, description: "Ship it" }, true, tool);
            assert.equal(read(file), `---\nname: ship\ndescription: Ship it${tool === "claude" ? extra : ""}\n---\n${skill.body}\n`, label);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      }
    }
  }
});

test("a one-line description reads as before, also above a comment or an empty value", () => {
  const cases = [
    ["description: Ship it\n# a note", "Ship it"],
    ["description: 'Ship it'", "Ship it"],
    ['description: "a: b"', "a: b"],
    ["description:", ""],
    ["description: >-", ""],
    ["other: x", ""],
  ];
  for (const [front, want] of cases) {
    const { root, files } = tree({ ".claude/skills/ship/SKILL.md": `---\nname: ship\n${front}\n---\nGo.\n` });
    try {
      assert.equal(files.readSkill(root, "ship", "claude").description, want, front);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("a Cursor rule keeps every word of a description on several lines", () => {
  const file = ".cursor/rules/style.mdc";
  const { root, files, read } = tree({ [file]: "---\ndescription: >-\n  Use tabs\n  in Go\nglobs: src/**\nalwaysApply: false\n---\nTabs.\n" });
  try {
    const rule = files.readRule(root, "style", "cursor");
    assert.equal(rule.description, "Use tabs in Go");
    files.writeRule(root, { ...rule, body: "Tabs!" }, true, "cursor");
    assert.deepEqual(files.readRule(root, "style", "cursor"), { ...rule, body: "Tabs!" });
    assert.doesNotMatch(read(file), />-/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A folder that holds these files. */
function tree(contents) {
  const root = tempFolder();
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  for (const [file, text] of Object.entries(contents)) put(file, text);
  return { root, files: createRulesSkills(), put, read: (file) => readFileSync(path.join(root, file), "utf8") };
}

function tempFolder() {
  return mkdtempSync(path.join(tmpdir(), "flowfe-phase2-"));
}
