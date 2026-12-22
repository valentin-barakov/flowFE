// Checks @repo parsing. No network and no Electron.
//   node --experimental-strip-types scripts/mention-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { filterRepoNames, mentionQuery, parseMention } from "../src/shared/mention.ts";
import {
  filterSkills,
  findSkillRefs,
  skillQuery,
} from "../src/shared/skill-command.ts";

const repos = ["api", "web"];

test("an exact mention is removed and the rest is the prompt", () => {
  assert.deepEqual(parseMention("@api add a ping route", repos), {
    ok: true,
    repos: ["api"],
    text: "add a ping route",
  });
});

test("a mention in the middle of a sentence matches", () => {
  assert.deepEqual(parseMention("please @web check the logs", repos), {
    ok: true,
    repos: ["web"],
    text: "please check the logs",
  });
});

test("no mention, a prefix, and the wrong case do not match", () => {
  assert.deepEqual(parseMention("hello", repos), { ok: false, reason: "none" });
  assert.deepEqual(parseMention("@ap hello", repos), { ok: false, reason: "none" });
  assert.deepEqual(parseMention("@API hello", repos), { ok: false, reason: "none" });
});

test("two different repos are both targets and both mentions are removed", () => {
  assert.deepEqual(parseMention("@api @web fix the build", repos), {
    ok: true,
    repos: ["api", "web"],
    text: "fix the build",
  });
  assert.deepEqual(parseMention("@api and @web", repos), { ok: true, repos: ["api", "web"], text: "and" });
  assert.deepEqual(parseMention("compare @web with @api now", repos), {
    ok: true,
    repos: ["web", "api"],
    text: "compare with now",
  });
});

test("the same repo named twice is one target and both mentions are removed", () => {
  assert.deepEqual(parseMention("@api then @api again", repos), { ok: true, repos: ["api"], text: "then again" });
});

test("an email address is not a mention", () => {
  assert.deepEqual(parseMention("mail user@api.com", repos), { ok: false, reason: "none" });
  assert.equal(mentionQuery("mail user@api.com", "mail user@api.com".length), null);
});

test("the open query follows the caret", () => {
  const text = "see @ap";
  assert.deepEqual(mentionQuery(text, text.length), { start: 4, query: "ap" });
  assert.equal(mentionQuery("@api ", 5), null);
  assert.deepEqual(mentionQuery("@", 1), { start: 0, query: "" });
});

test("the popup filters by prefix and hides the root repo name", () => {
  assert.deepEqual(filterRepoNames(["api", "web", "."], "a"), ["api"]);
  assert.deepEqual(filterRepoNames(["api", "web"], ""), ["api", "web"]);
});

test("a name with a space is not a mention and is not listed as a match", () => {
  assert.deepEqual(parseMention("@my repo", ["my repo", "api"]), { ok: false, reason: "none" });
  assert.deepEqual(filterRepoNames(["my repo", "api"], "my"), []);
});

test("an indented multi-line body keeps its indentation", () => {
  const body = "fix this:\n    if (x) {\n\treturn;\n    }";
  assert.deepEqual(parseMention(`@api ${body}`, repos), {
    ok: true,
    repos: ["api"],
    text: body,
  });
});

test("the open query works after a finished mention", () => {
  assert.deepEqual(mentionQuery("@api @we", 8), { start: 5, query: "we" });
});

test("a skill reference starts a word, and a path or a URL is not one", () => {
  assert.deepEqual(findSkillRefs("/pr-review 69"), ["pr-review"]);
  assert.deepEqual(
    findSkillRefs("run /ship, then /pr-review. Then /ship again"),
    ["ship", "pr-review"],
  );
  assert.deepEqual(findSkillRefs("see src/main and /usr/bin and /a.md"), []);
  assert.deepEqual(
    findSkillRefs("review pr https://github.com/o/r/pull/1"),
    [],
  );
});

test("the open skill query follows the caret", () => {
  assert.deepEqual(skillQuery("/", 1), { start: 0, query: "" });
  assert.deepEqual(skillQuery("@api /pr", 8), { start: 5, query: "pr" });
  assert.equal(skillQuery("src/ma", 6), null);
  assert.equal(skillQuery("/ship ", 6), null);
});

test("skills that start with the query come first", () => {
  const skills = [
    { name: "create-pr" },
    { name: "pr-review" },
    { name: "ship" },
  ];
  assert.deepEqual(
    filterSkills(skills, "pr").map((skill) => skill.name),
    ["pr-review", "create-pr"],
  );
  assert.equal(filterSkills(skills, "").length, 3);
});
