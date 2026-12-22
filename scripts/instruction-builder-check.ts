// Checks the instruction builder: draft contract, tool, prompt, session manager, file scope, and reducer.
// No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/instruction-builder-check.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { agentOptions } from "../src/main/chat/agent/cursor/cursor-options.ts";
import type { AgentService } from "../src/main/chat/agent/types.ts";
import { SessionError } from "../src/main/chat/session/session-error.ts";
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import type { Delegates } from "../src/main/chat/tools/types.ts";
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
import { proposalLabel } from "../src/main/chat/agent/tool-summary.ts";
import { buildBuilderPrompt } from "../src/main/instructions/builder-prompt.ts";
import { buildInstructionIndex, sharedLines } from "../src/main/instructions/instruction-index.ts";
import { instructionRoot, markWorkspaceDirty } from "../src/main/instructions/instruction-scope.ts";
import { createRulesSkills, renderRule, type RulesSkills } from "../src/main/instructions/rules-skills-service.ts";
import { createSettingsStore, type SecretBox } from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { draftChip, draftFile, InstructionDraftSchema, isBuilderId } from "../src/shared/instruction-draft.ts";
import { COMMANDS, EventSchema, RepoNameSchema, type FlowEvent } from "../src/shared/ipc.ts";
import { emptySlice, initialState, reducer, type AppState } from "../src/renderer/state.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Box = { root: string; data: string };

function sandbox(): Box {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-builder-")));
  for (const repo of ["api", "web"]) mkdirSync(path.join(root, repo, ".git"), { recursive: true });
  return { root, data: path.join(root, "data") };
}

const RULE = { kind: "rule", name: "small-components", description: "Keep components small", alwaysApply: false, globs: "src/**/*.tsx", body: "Keep them short." };
const SKILL = { kind: "skill", name: "release-note", description: "Write a release note", body: "1. List the pull requests." };

test("builder ids and the draft contract", () => {
  assert.equal(isBuilderId("bld_1a2b3c4d"), true);
  assert.equal(isBuilderId("agc_1a2b3c4d"), false);
  assert.equal(isBuilderId("bld_1A2B3C4D"), false);
  assert.equal(RepoNameSchema.safeParse("bld_1a2b3c4d").success, true);
  assert.equal(InstructionDraftSchema.safeParse(SKILL).success, true);
  assert.equal(InstructionDraftSchema.safeParse(RULE).success, true);
  assert.equal(InstructionDraftSchema.safeParse({ ...SKILL, name: "Bad Name" }).success, false);
  assert.equal(InstructionDraftSchema.safeParse({ ...SKILL, body: "" }).success, false);
  assert.equal(InstructionDraftSchema.safeParse({ ...SKILL, description: "   " }).success, false);
  assert.equal(InstructionDraftSchema.safeParse({ ...RULE, alwaysApply: true }).success, false);
  assert.equal(InstructionDraftSchema.safeParse({ ...RULE, alwaysApply: true, globs: "" }).success, true);
});

test("preview helpers", () => {
  assert.equal(draftFile({ kind: "skill", name: "x" }), ".cursor/skills/x/SKILL.md");
  assert.equal(draftFile({ kind: "rule", name: "x" }), ".cursor/rules/x.mdc");
  assert.equal(draftChip({ ...SKILL } as never), null);
  assert.equal(draftChip({ ...RULE, globs: "" } as never), "Agent decides");
  assert.equal(draftChip({ ...RULE, alwaysApply: true, globs: "" } as never), "Always applies");
  assert.equal(draftChip(RULE as never), "Matches src/**/*.tsx");
});

test("rules and skills commands take an optional scope, and builder commands check their input", () => {
  for (const channel of ["flow:rules.list", "flow:skills.list"] as const) {
    const input = COMMANDS[channel].input;
    assert.equal(input.safeParse({ repo: "api" }).success, true);
    assert.equal(input.safeParse({ repo: "api", scope: "workspace" }).success, true);
    assert.equal(input.safeParse({ repo: "api", scope: "user" }).success, false);
  }
  assert.equal(COMMANDS["flow:builder.start"].input.safeParse({ repo: "api", kind: "rule" }).success, true);
  assert.equal(COMMANDS["flow:builder.start"].input.safeParse({ repo: "api", kind: "agents" }).success, false);
  assert.equal(COMMANDS["flow:builder.discard"].input.safeParse({ name: "bld_1a2b3c4d" }).success, true);
  assert.equal(COMMANDS["flow:builder.discard"].input.safeParse({ name: "../x" }).success, false);
  const model = COMMANDS["flow:builder.model"].input;
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "gpt-5" }).success, true);
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "" }).success, false);
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "x".repeat(201) }).success, false);
  assert.equal(model.safeParse({ name: "../x", model: "gpt-5" }).success, false);
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "gpt-5", extra: 1 }).success, false);
  assert.equal(EventSchema.safeParse({ type: "builder.draft", repo: "bld_1a2b3c4d", draft: SKILL }).success, true);
  assert.equal(EventSchema.safeParse({ type: "builder.draft", repo: "bld_1a2b3c4d", draft: { ...SKILL, name: "" } }).success, false);
});

test("propose_instruction shows a good draft and answers a bad one with the problem", async () => {
  const drafts: unknown[] = [];
  const tools = customTools((async () => "") as never, (async () => "") as never, { propose: (draft) => drafts.push(draft) } as Delegates, "claude-sonnet-5-5");
  assert.deepEqual(Object.keys(tools).sort(), ["ask_user_question", "propose_instruction"]);
  const propose = tools.propose_instruction;
  assert.ok(propose);
  const ok = await propose.execute({ kind: "rule", name: "r1", description: "d", body: "b" }, {});
  assert.equal(typeof ok, "string");
  assert.deepEqual(drafts, [{ kind: "rule", name: "r1", description: "d", alwaysApply: false, globs: "", body: "b" }]);
  const bad = await propose.execute({ kind: "skill", name: "Bad Name", description: "d", body: "b" }, {});
  assert.equal(typeof bad, "object");
  assert.equal((bad as { isError: boolean }).isError, true);
  assert.equal(drafts.length, 1);
  const normal = customTools((async () => "") as never, (async () => "") as never, {}, "claude-sonnet-5-5");
  assert.equal("propose_instruction" in normal, false);
  assert.equal("run_review" in normal, true);
});

test("the tool label names the draft", () => {
  assert.equal(proposalLabel("propose_instruction", { kind: "skill", name: "x" }), "Draft skill: x");
  assert.equal(
    proposalLabel("mcp", { providerIdentifier: "custom-user-tools", toolName: "propose_instruction", args: { kind: "rule", name: "r" } }),
    "Draft rule: r",
  );
  assert.equal(proposalLabel("shell", { command: "ls" }), null);
});

test("the builder prompt names the kind, the folders, the format, and that nothing is saved by the agent", () => {
  const prompt = buildBuilderPrompt({ kind: "rule", repoPath: "/w/api", workspaceRoot: "/w", text: "make a rule", seed: null });
  assert.match(prompt, /\.cursor\/rules\/<name>\.mdc/);
  assert.match(prompt, /\/w\/api/);
  assert.match(prompt, /You cannot write files/);
  assert.ok(prompt.endsWith("make a rule"));
  const skill = buildBuilderPrompt({ kind: "skill", repoPath: "/w", workspaceRoot: "/w", text: "x", seed: null });
  assert.match(skill, /SKILL\.md/);
  assert.doesNotMatch(skill, /workspace folder that holds every repo/);
});

test("a rule renders with the same front matter the editor writes", () => {
  const text = renderRule({ name: "r", description: "d", alwaysApply: true, globs: "", body: "body" });
  assert.match(text, /alwaysApply: true/);
  assert.match(text, /body/);
});

test("preserveFrontMatter keeps extra keys on a second write and drops them otherwise", () => {
  const box = sandbox();
  try {
    const files = createRulesSkills();
    files.writeSkill(box.root, { name: "ship", description: "Ship it", body: "Go." });
    files.writeRule(box.root, {
      name: "brief",
      description: "Be brief",
      alwaysApply: false,
      globs: "",
      body: "Short.",
    });
    const skillFile = path.join(box.root, ".cursor", "skills", "ship", "SKILL.md");
    const ruleFile = path.join(box.root, ".cursor", "rules", "brief.mdc");
    const withExtra = (file: string): void => {
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace("\n---\n", "\ndisable-model-invocation: true\n---\n"));
    };
    withExtra(skillFile);
    withExtra(ruleFile);

    files.writeSkill(box.root, { name: "ship", description: "Ship it", body: "Go now." }, true);
    files.writeRule(
      box.root,
      { name: "brief", description: "Be brief", alwaysApply: false, globs: "", body: "Shorter." },
      true,
    );
    assert.match(readFileSync(skillFile, "utf8"), /disable-model-invocation: true/);
    assert.match(readFileSync(ruleFile, "utf8"), /disable-model-invocation: true/);

    files.writeSkill(box.root, { name: "ship", description: "Ship it", body: "Go now." }, false);
    files.writeRule(
      box.root,
      { name: "brief", description: "Be brief", alwaysApply: false, globs: "", body: "Shorter." },
      false,
    );
    assert.doesNotMatch(readFileSync(skillFile, "utf8"), /disable-model-invocation/);
    assert.doesNotMatch(readFileSync(ruleFile, "utf8"), /disable-model-invocation/);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

function fakeAgents(seen: Delegates[], prompts: string[]): (ask: unknown, delegates?: Delegates) => AgentService {
  return (_ask, delegates = {}) => {
    seen.push(delegates);
    return {
      prepare() {},
      async listModels() {
        return [];
      },
      async ensure() {
        return { agentId: "agent-1", restored: false };
      },
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "delta", text: "ok" });
        input.onEvent({ type: "done", stopReason: "end" });
      },
      async cancel() {},
      async dispose() {},
    };
  };
}

function managerFor(
  box: Box,
  seen: Delegates[],
  prompts: string[],
  events: FlowEvent[],
  files?: RulesSkills,
  agents?: (ask: unknown, delegates?: Delegates) => AgentService,
) {
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: files ?? ({ seenDirty: () => 0, clearDirty: () => {} } as never),
    emit: (event) => events.push(event),
    listModels: async () => [],
    createAgents: (agents ?? fakeAgents(seen, prompts)) as never,
    ...(files === undefined ? {} : { index: (root: string) => buildInstructionIndex(files, root) }),
  });
  return { manager, store };
}

/** Lists two models and records the model of every send. `hold` keeps a send running. */
function modelAgents(used: string[], hold = false): (ask: unknown, delegates?: Delegates) => AgentService {
  return () => ({
    prepare() {},
    async listModels() {
      return [
        { id: "composer-2", label: "Composer 2" },
        { id: "gpt-5", label: "GPT 5" },
      ];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      used.push(input.modelId);
      if (hold) return;
      input.onEvent({ type: "delta", text: "ok" });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  });
}

function repoSandbox(): Box {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-builder-")));
  mkdirSync(path.join(root, ".git"), { recursive: true });
  return { root, data: path.join(root, "data") };
}

test("a builder chat has its own id, prompt, tools, and chat file, and Discard removes it", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const prompts: string[] = [];
  const events: FlowEvent[] = [];
  const { manager } = managerFor(box, seen, prompts, events);
  try {
    const { name } = manager.startBuilder("api", "skill");
    assert.equal(isBuilderId(name), true);
    assert.equal(manager.repoPath(name), path.join(box.root, "api"));
    assert.deepEqual(manager.repos().map((row) => row.name), ["api", "web"]);
    await manager.send(name, "a skill for releases");
    assert.match(prompts[0] ?? "", /SKILL\.md/);
    assert.ok((prompts[0] ?? "").endsWith("a skill for releases"));
    const delegates = seen.at(-1);
    assert.equal(typeof delegates?.propose, "function");
    assert.equal(delegates?.runRepo, undefined);
    delegates?.propose?.({ kind: "skill", name: "release-note", description: "d", body: "b" });
    assert.ok(events.some((event) => event.type === "builder.draft" && event.repo === name));
    assert.equal(manager.history(name).messages.length > 0, true);
    await manager.discardBuilder(name);
    assert.throws(() => manager.history(name), (error) => error instanceof SessionError && error.code === "not_found");
    await manager.discardBuilder(name); // closing twice is fine
    const files = existsSync(box.data) ? readdirSync(box.data, { recursive: true }).map(String) : [];
    assert.equal(files.some((file) => file.includes(name)), false);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a builder cannot start a builder, and at most four are open", () => {
  const box = sandbox();
  const { manager } = managerFor(box, [], [], []);
  try {
    const first = manager.startBuilder("api", "rule");
    assert.throws(() => manager.startBuilder(first.name, "rule"), (error) => error instanceof SessionError && error.code === "invalid_input");
    manager.startBuilder("api", "rule");
    manager.startBuilder("web", "skill");
    manager.startBuilder("web", "skill");
    assert.throws(() => manager.startBuilder("api", "rule"), (error) => error instanceof SessionError && error.code === "conflict");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a draft for a closed builder is dropped", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const events: FlowEvent[] = [];
  const { manager } = managerFor(box, seen, [], events);
  try {
    const { name } = manager.startBuilder("api", "rule");
    await manager.send(name, "x");
    const propose = seen.at(-1)?.propose;
    await manager.discardBuilder(name);
    propose?.({ kind: "skill", name: "late", description: "d", body: "b" });
    assert.equal(events.some((event) => event.type === "builder.draft"), false);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a builder chat uses its own model from the next message, and falls back to the app model", async () => {
  const box = sandbox();
  const used: string[] = [];
  const { manager } = managerFor(box, [], [], [], undefined, modelAgents(used));
  try {
    const first = manager.startBuilder("api", "skill");
    const other = manager.startBuilder("web", "rule");
    await manager.send(first.name, "one");
    manager.setBuilderModel(first.name, "gpt-5");
    await manager.send(first.name, "two");
    await manager.send(other.name, "three"); // another builder keeps the app model
    manager.setBuilderModel(first.name, "not-listed");
    await manager.send(first.name, "four"); // unlisted: the app model is used
    assert.deepEqual(used, ["composer-2", "gpt-5", "composer-2", "composer-2"]);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the builder model cannot change while it is busy or after it is closed", async () => {
  const box = sandbox();
  const { manager } = managerFor(box, [], [], [], undefined, modelAgents([], true));
  try {
    const { name } = manager.startBuilder("api", "skill");
    await manager.send(name, "x"); // stays running
    assert.throws(() => manager.setBuilderModel(name, "gpt-5"), (error) => error instanceof SessionError && error.code === "conflict");
    await manager.discardBuilder(name);
    assert.throws(() => manager.setBuilderModel(name, "gpt-5"), (error) => error instanceof SessionError && error.code === "not_found");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("disallowedTools is set only when propose is present", async () => {
  const input = { apiKey: "k", modelId: "composer-2", cwd: "/repo", agentId: null, fresh: true, mode: "agent" as const };
  const select = async () => ({}) as never;
  const ask = (async () => "") as never;
  const runSide = async () => "";
  const denied = ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"];
  const builder = await agentOptions(input, ask, select, runSide, { propose() {} });
  assert.deepEqual(builder.disallowedTools, denied);
  const delegated = await agentOptions(input, ask, select, runSide, { runRepo: async () => "" });
  assert.equal("disallowedTools" in delegated, false);
  const plain = await agentOptions(input, ask, select, runSide, {});
  assert.equal("disallowedTools" in plain, false);
});

test("sharedLines names the skill and rule files", () => {
  const box = sandbox();
  const files = createRulesSkills();
  try {
    files.writeAgents(box.root, "UNIQUE-AGENTS-BODY");
    files.writeSkill(box.root, { name: "release-note", description: "Write a release note", body: "List the pull requests." });
    files.writeRule(box.root, {
      name: "small-components",
      description: "Keep components small",
      alwaysApply: false,
      globs: "src/**/*.tsx",
      body: "UNIQUE-RULE-BODY",
    });
    const lines = sharedLines(buildInstructionIndex(files, box.root)).join("\n");
    assert.ok(lines.includes(path.join(box.root, ".cursor", "skills", "release-note", "SKILL.md")));
    assert.ok(lines.includes(path.join(box.root, ".cursor", "rules", "small-components.mdc")));
    assert.equal(lines.includes("UNIQUE-AGENTS-BODY"), false);
    assert.equal(lines.includes("UNIQUE-RULE-BODY"), false);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a child repo chat lists workspace skills and rules, and a repo that is the workspace lists none", async () => {
  const box = sandbox();
  const files = createRulesSkills();
  files.writeSkill(box.root, { name: "shared-skill", description: "Shared skill", body: "Do the shared thing." });
  files.writeRule(box.root, { name: "shared-rule", description: "Shared rule", alwaysApply: true, globs: "", body: "Always do this." });
  const prompts: string[] = [];
  const { manager } = managerFor(box, [], prompts, [], files);
  try {
    await manager.send("api", "hello from the child");
    const prompt = prompts[0] ?? "";
    assert.ok(prompt.includes(path.join(box.root, ".cursor", "skills", "shared-skill", "SKILL.md")));
    assert.ok(prompt.includes(path.join(box.root, ".cursor", "rules", "shared-rule.mdc")));
    assert.match(prompt, /Workspace skills/);
    assert.match(prompt, /Workspace rules/);
    assert.ok(prompt.indexOf("call run_architect") < prompt.indexOf("Workspace skills"));
    assert.ok(prompt.indexOf("Workspace skills") < prompt.indexOf("Workspace rules"));
    assert.ok(prompt.indexOf("Workspace rules") < prompt.indexOf("hello from the child"));
    assert.ok(prompt.endsWith("hello from the child"));
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }

  const alone = repoSandbox();
  const aloneFiles = createRulesSkills();
  aloneFiles.writeSkill(alone.root, { name: "shared-skill", description: "Shared skill", body: "Do the shared thing." });
  aloneFiles.writeRule(alone.root, { name: "shared-rule", description: "Shared rule", alwaysApply: false, globs: "", body: "Sometimes." });
  const alonePrompts: string[] = [];
  const { manager: aloneManager } = managerFor(alone, [], alonePrompts, [], aloneFiles);
  try {
    await aloneManager.send(".", "hello from the repo");
    const prompt = alonePrompts[0] ?? "";
    assert.doesNotMatch(prompt, /Workspace skills/);
    assert.doesNotMatch(prompt, /Workspace rules/);
    assert.equal(prompt.includes("shared-skill"), false);
    assert.ok(prompt.endsWith("hello from the repo"));
  } finally {
    await aloneManager.shutdown();
    rmSync(alone.root, { recursive: true, force: true });
  }
});

test("instructionRoot picks the folder, and a workspace save marks repos but not agent chats", async () => {
  const box = sandbox();
  const files = createRulesSkills();
  const { manager } = managerFor(box, [], [], []);
  try {
    assert.equal(instructionRoot(manager, "api", "workspace"), manager.workspace().root);
    assert.equal(instructionRoot(manager, "api", "repo"), manager.repoPath("api"));
    assert.equal(instructionRoot(manager, "web", undefined), manager.repoPath("web"));
    markWorkspaceDirty(manager, files, "repo");
    assert.equal(files.seenDirty(manager.repoPath("api")), 0);
    markWorkspaceDirty(manager, files, undefined);
    assert.equal(files.seenDirty(manager.repoPath("web")), 0);
    markWorkspaceDirty(manager, files, "workspace");
    assert.notEqual(files.seenDirty(manager.repoPath("api")), 0);
    assert.notEqual(files.seenDirty(manager.repoPath("web")), 0);
    const marked: string[][] = [];
    markWorkspaceDirty(
      {
        repos: () => [{ name: "api" }, { name: "wt_abcdef12" }, { name: "agc_1a2b3c4d", agent: true }, { name: "gone" }],
        repoPath(name: string) {
          if (name === "gone") throw new Error("missing");
          return `/repos/${name}`;
        },
      } as never,
      {
        markDirty(folders) {
          marked.push([...folders]);
        },
      },
      "workspace",
    );
    assert.deepEqual(marked, [["/repos/api", "/repos/wt_abcdef12"]]);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a workspace write marks every folder, and a missing folder is skipped", () => {
  const box = sandbox();
  try {
    const files = createRulesSkills();
    files.writeSkill(box.root, { name: "shared", description: "d", body: "b" });
    assert.equal(existsSync(path.join(box.root, ".cursor", "skills", "shared", "SKILL.md")), true);
    const api = path.join(box.root, "api");
    assert.equal(files.seenDirty(api), 0);
    files.markDirty([api, path.join(box.root, "gone")]);
    assert.notEqual(files.seenDirty(api), 0);
    assert.equal(files.seenDirty(path.join(box.root, "gone")), 0);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

function withBuilder(state: AppState, name: string): AppState {
  return reducer(state, { type: "open-builder", name });
}

test("the reducer keeps a proposal, drops a closed builder, and ignores a draft for no chat", () => {
  const name = "bld_1a2b3c4d";
  const draft = InstructionDraftSchema.parse(SKILL);
  const open = withBuilder({ ...initialState, settings: { setupComplete: true } as never }, name);
  assert.equal(open.chats[name]?.loaded, true);
  assert.equal(open.chats[name]?.proposal, null);
  const drafted = reducer(open, { type: "event", event: { type: "builder.draft", repo: name, draft } });
  assert.deepEqual(drafted.chats[name]?.proposal, draft);
  const cleared = reducer(drafted, { type: "set-proposal", repo: name, draft: null });
  assert.equal(cleared.chats[name]?.proposal, null);
  const dropped = reducer(drafted, { type: "drop-chat", repo: name });
  assert.equal(dropped.chats[name], undefined);
  const late = reducer(dropped, { type: "event", event: { type: "builder.draft", repo: name, draft } });
  assert.equal(late.chats[name], undefined);
});

test("a message in a builder does not clear the New chat box, and a repo message still does", () => {
  const name = "bld_1a2b3c4d";
  const state = withBuilder({ ...initialState, homeDraft: "typed", settings: { setupComplete: true } as never }, name);
  assert.equal(reducer(state, { type: "sending", repo: name, text: "hi" }).homeDraft, "typed");
  const repoState = { ...state, chats: { ...state.chats, api: emptySlice() } };
  assert.equal(reducer(repoState, { type: "sending", repo: "api", text: "hi" }).homeDraft, "");
});

test("builder.start takes an optional file to edit, and the prompt names it only then", () => {
  const input = COMMANDS["flow:builder.start"].input;
  const edit = { name: "release-note", scope: "repo" };
  assert.equal(
    input.safeParse({ repo: "api", kind: "skill", edit }).success,
    true,
  );
  assert.equal(
    input.safeParse({
      repo: "api",
      kind: "skill",
      edit: { ...edit, name: "../x" },
    }).success,
    false,
  );
  assert.equal(
    input.safeParse({
      repo: "api",
      kind: "skill",
      edit: { ...edit, scope: "user" },
    }).success,
    false,
  );
  assert.equal(
    input.safeParse({
      repo: "api",
      kind: "skill",
      edit: { ...edit, path: "/tmp" },
    }).success,
    false,
  );

  const base = {
    kind: "skill" as const,
    repoPath: "/w/api",
    workspaceRoot: "/w",
    text: "x",
    seed: null,
  };
  assert.equal(
    buildBuilderPrompt({ ...base, edit: null }),
    buildBuilderPrompt(base),
  );
  const prompt = buildBuilderPrompt({
    ...base,
    edit: {
      name: "release-note",
      file: "/w/api/.cursor/skills/release-note/SKILL.md",
    },
  });
  assert.match(prompt, /changing a saved skill/);
  assert.match(prompt, /\/w\/api\/\.cursor\/skills\/release-note\/SKILL\.md/);
});

test("an edit builder needs a saved file, points the agent at it, and keeps its name", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const prompts: string[] = [];
  const events: FlowEvent[] = [];
  const { manager } = managerFor(box, seen, prompts, events);
  const missing = (error: unknown): boolean =>
    error instanceof SessionError && error.code === "not_found";
  try {
    assert.throws(
      () =>
        manager.startBuilder("api", "skill", {
          name: "release-note",
          scope: "repo",
        }),
      missing,
    );
    createRulesSkills().writeSkill(box.root, {
      name: "release-note",
      description: "d",
      body: "b",
    });
    assert.throws(
      () =>
        manager.startBuilder("api", "skill", {
          name: "release-note",
          scope: "repo",
        }),
      missing,
    );
    const { name } = manager.startBuilder("api", "skill", {
      name: "release-note",
      scope: "workspace",
    });
    await manager.send(name, "make it shorter");
    assert.ok(
      (prompts[0] ?? "").includes(
        path.join(box.root, ".cursor", "skills", "release-note", "SKILL.md"),
      ),
    );
    seen.at(-1)?.propose?.({
      kind: "skill",
      name: "renamed",
      description: "d2",
      body: "b2",
    });
    const drafted = events.find((event) => event.type === "builder.draft");
    assert.equal(
      drafted?.type === "builder.draft" ? drafted.draft.name : null,
      "release-note",
    );
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
