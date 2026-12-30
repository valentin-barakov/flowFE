// Checks the provider plumbing with a fake provider. No Electron, no SDK call, no network.
//   npm run check:providers
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { query, type CanUseTool, type McpSdkServerConfigWithInstance, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import {
  createProviderRegistry,
  createUnavailableAgentService,
} from "../src/main/chat/agent/registry.ts";
import { AgentCallError, Cancelled } from "../src/main/chat/agent/errors.ts";
import type { AgentHooks, AgentService, AgentStreamEvent } from "../src/main/chat/agent/types.ts";
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
import { buildAgentPrompt } from "../src/main/chat/prompts/agent-prompt.ts";
import { buildPrompt, groupLines, linesFor } from "../src/main/chat/prompts/prompt.ts";
import { SessionError } from "../src/main/chat/session/session-error.ts";
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import { SONNET_MODEL } from "../src/main/chat/agent/cursor/cursor-options.ts";
import { buildInstructionIndex, sharedLines } from "../src/main/instructions/instruction-index.ts";
import { createRulesSkills } from "../src/main/instructions/rules-skills-service.ts";
import { createCustomAgentStore } from "../src/main/store/agent-store.ts";
import {
  createSettingsStore,
  type SecretBox,
} from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { SettingsSchema, type FlowEvent } from "../src/shared/ipc.ts";
import { ASK_USER, PROJECT_WINS } from "../src/shared/prompt-lines.ts";
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  PROVIDER_CAPABILITIES,
  unavailableProviderMessage,
} from "../src/shared/providers.ts";
import { normalizeToolName } from "../src/shared/tool-name.ts";
import { createClaudeAgentService } from "../src/main/chat/agent/claude/claude-agent-service.ts";
import { claudeBinaryPath } from "../src/main/chat/agent/claude/claude-binary.ts";
import { claudeEnv, LOGIN_SETTINGS, NOT_SIGNED_IN } from "../src/main/chat/agent/claude/claude-env.ts";
import { createClaudeCatalog } from "../src/main/chat/agent/claude/claude-models.ts";
import { ALWAYS_DENIED, BUILDER_TOOLS, claudeOptions } from "../src/main/chat/agent/claude/claude-options.ts";
import { createPermissionGate, PLAN_STOPPED } from "../src/main/chat/agent/claude/claude-permissions.ts";
import { isReadOnlyCommand } from "../src/main/chat/agent/claude/claude-read-only.ts";
import { createClaudeSideAgent } from "../src/main/chat/agent/claude/claude-side-agent.ts";
import { consumeClaude, createStreamState, windowTokens } from "../src/main/chat/agent/claude/claude-stream.ts";
import { FLOW_PREFIX, FLOW_SERVER, mangoToolName } from "../src/main/chat/agent/claude/claude-tool-names.ts";
import { shapeOf } from "../src/main/chat/agent/claude/claude-tools.ts";
import { buildBuilderPrompt } from "../src/main/instructions/builder-prompt.ts";
import { parseClaudeRule, renderClaudeRule, splitGlobs } from "../src/main/instructions/rules-skills-service.ts";
import { draftChip, draftFile } from "../src/shared/instruction-draft.ts";

/** A throwaway project folder for the rule cases. The file uses `box` for the shared one. */
function tmp(): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-claude-")));
}

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

const box = {
  root: mkdtempSync(path.join(tmpdir(), "flowfe-providers-")),
};
const data = path.join(box.root, "data");
mkdirSync(path.join(box.root, "api", ".git"), { recursive: true });
mkdirSync(data);
const repoPath = realpathSync(path.join(box.root, "api"));

function chatFile(): string {
  const id = createHash("sha256").update(repoPath).digest("hex");
  return path.join(data, "chats", `${id}.json`);
}

function writeRaw(value: unknown): void {
  mkdirSync(path.join(data, "chats"), { recursive: true });
  writeFileSync(chatFile(), JSON.stringify(value, null, 2));
}

function freshStore() {
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data);
  return createSettingsStore({ userDataDir: data, secrets });
}

after(() => rmSync(box.root, { recursive: true, force: true }));

test("an old settings file loads as Cursor and keeps its model", () => {
  const store = freshStore();
  writeFileSync(
    path.join(data, "settings.json"),
    JSON.stringify({ folder: null, model: "composer", theme: "system" }),
  );
  const view = store.view();
  assert.equal(view.provider, "cursor");
  assert.equal(view.model, "composer");
  assert.deepEqual(view.models, { cursor: "composer", claude: null });
  assert.equal(SettingsSchema.safeParse(view).success, true);
});

test("an unknown provider in settings.json reads as Cursor, and Claude is accepted", () => {
  const store = freshStore();
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ folder: null, model: "composer", provider: "gpt", theme: "dark" }));
  assert.equal(store.view().provider, "cursor");
  assert.equal(store.view().theme, "dark");
  assert.equal(readdirSync(data).some((name) => name.endsWith(".corrupt")), false);
  assert.equal(PROVIDERS.claude.available, true);
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ folder: null, model: "composer", claudeModel: "m", provider: "claude", theme: "dark" }));
  assert.equal(store.view().provider, "claude");
  assert.equal(store.view().model, "m");
  assert.deepEqual(store.view().models, { cursor: "composer", claude: "m" });
});

test("Cursor has a key, and Claude uses its own login", () => {
  const store = freshStore();
  assert.equal(store.readKey("cursor"), null);
  assert.equal(store.readKey("claude"), "");
  store.setKey("cursor-key");
  assert.throws(() => store.setKey("k", "claude"), /uses its own login/);
  assert.equal(store.readKey("cursor"), "cursor-key");
  assert.deepEqual(store.view().keys, { cursor: true, claude: true });
  assert.deepEqual(readdirSync(data).filter((name) => name.endsWith(".bin")), ["secrets.bin"]);
  store.clearKey("claude");
  assert.equal(store.readKey("cursor"), "cursor-key");
  store.clearKey();
  assert.equal(store.readKey("cursor"), null);
});

test("chat files from before providers: history reads as Cursor, an empty file stays unpinned", () => {
  const store = freshStore();
  writeRaw({ agentId: null, messages: [], contextTokens: null });
  assert.equal(store.readChat(repoPath).provider, null);
  assert.equal(store.hasChatHistory(repoPath), false);

  writeRaw({ agentId: "agent-1", messages: [], contextTokens: null });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  assert.equal(store.hasChatHistory(repoPath), false);

  const hello = {
    id: "m1",
    role: "user",
    text: "hi",
    at: "2026-12-16T10:00:00.000Z",
  };
  writeRaw({ agentId: null, messages: [hello], contextTokens: null });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  assert.equal(store.hasChatHistory(repoPath), true);
});

test("a null provider in a chat file with history reads as Cursor", () => {
  const store = freshStore();
  const hello = {
    id: "m1",
    role: "user",
    text: "hi",
    at: "2026-12-16T10:00:00.000Z",
  };
  writeRaw({ agentId: null, messages: [hello], contextTokens: null, provider: null });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  writeRaw({ agentId: "agent-1", messages: [], contextTokens: null, provider: null });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  writeRaw({ agentId: null, messages: [], contextTokens: null, provider: null });
  assert.equal(store.readChat(repoPath).provider, null);
});

test("an unknown provider in a chat file reads as the default and the file is not moved aside", () => {
  const store = freshStore();
  writeRaw({
    agentId: "agent-1",
    messages: [],
    contextTokens: null,
    provider: "gpt",
  });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  assert.equal(
    readdirSync(path.join(data, "chats")).some((name) =>
      name.endsWith(".corrupt"),
    ),
    false,
  );
});

test("an unpinned chat is written with the same bytes as before providers existed", () => {
  const store = freshStore();
  store.writeChat(repoPath, {
    agentId: null,
    messages: [],
    contextTokens: null,
    provider: null,
  });
  assert.equal(
    readFileSync(chatFile(), "utf8"),
    JSON.stringify(
      { agentId: null, messages: [], contextTokens: null },
      null,
      2,
    ),
  );
  assert.equal(store.hasChatHistory(repoPath), false);
  store.writeChat(repoPath, {
    agentId: "agent-2",
    messages: [],
    contextTokens: null,
    provider: "claude",
  });
  assert.equal(store.readChat(repoPath).provider, "claude");
  assert.equal(store.hasChatHistory(repoPath), false);
});

test("the Cursor prompt is the old prompt, and Claude has its own lines", () => {
  const implementPlan =
    "When the user asks to implement a plan, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/implement-plan/SKILL.md and follow that skill.";
  const prReview =
    "When the user asks to review a pull request, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/pr-review/SKILL.md and follow that skill.";
  const sideAgent =
    "When a skill tells you to run the architect or the reviewer on claude-sonnet-5-5-high, call run_architect or run_review with the filled prompt and wait. The tool result is that agent's report. Do not launch a Task for that role.";
  const expected = [
    PROJECT_WINS,
    ASK_USER,
    implementPlan,
    prReview,
    sideAgent,
    "do it",
  ].join("\n\n");
  assert.equal(buildPrompt("do it", null), expected);
  assert.equal(buildPrompt("do it", null, [], "cursor"), expected);
  const claude = linesFor("claude");
  assert.notDeepEqual(claude, linesFor("cursor"));
  assert.ok(claude.implementPlan.includes("~/.claude/skills/implement-plan/SKILL.md"));
  assert.ok(claude.prReview.includes("~/.cursor/skills/pr-review/SKILL.md"));
  assert.ok(claude.sideAgent.includes("Agent tool"));
  assert.equal(claude.sideAgent.includes("Task"), false);
  assert.ok(buildPrompt("do it", null, [], "claude").includes(claude.sideAgent));
});

test("a provider without a side agent gets no review or architect tool", () => {
  const ask = () => Promise.resolve("{}");
  const run = () => Promise.resolve("");
  const withSide = Object.keys(customTools(ask, run, {}, SONNET_MODEL));
  assert.deepEqual(withSide.slice(0, 3), [
    "ask_user_question",
    "run_review",
    "run_architect",
  ]);
  const without = Object.keys(
    customTools(ask, run, {}, SONNET_MODEL, {
      ...PROVIDER_CAPABILITIES.cursor,
      sideAgent: false,
    }),
  );
  assert.deepEqual(without, ["ask_user_question"]);
});

test("tool names compare the same way for every spelling", () => {
  assert.equal(normalizeToolName("Run-Review"), "run_review");
  assert.equal(
    normalizeToolName("mcp__flow__run_review").includes("run_review"),
    true,
  );
});

test("the rules service writes the Cursor tree", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "flowfe-rules-"));
  try {
    const files = createRulesSkills();
    const rule = {
      name: "plain",
      description: "d",
      alwaysApply: true,
      globs: "",
      body: "b",
    };
    files.writeRule(folder, rule);
    assert.equal(existsSync(path.join(folder, ".cursor", "rules", "plain.mdc")), true);
    assert.deepEqual(files.listRules(folder).map((item) => item.name), ["plain"]);
    assert.equal(existsSync(path.join(folder, ".claude")), false);
    files.writeAgents(folder, "x");
    assert.equal(readFileSync(path.join(folder, "AGENTS.md"), "utf8"), "x\n");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

function fakeAgents(label: string, log: string[]): AgentService {
  return {
    prepare() {},
    async listModels() {
      return [{ id: label, label }];
    },
    async ensure() {
      return { agentId: `${label}-agent`, restored: false };
    },
    async beginSend(input) {
      log.push(label);
      input.onEvent({ type: "delta", text: "hello" });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  };
}

test("the registry routes by provider, and an unavailable provider fails with a plain message", async () => {
  const log: string[] = [];
  const registry = createProviderRegistry({
    cursor: () => fakeAgents("cursor", log),
    claude: () => fakeAgents("fake", log),
  });
  const hooks: AgentHooks = { ask: () => Promise.resolve("{}") };
  assert.deepEqual(await registry.create("cursor", hooks).listModels("k"), [
    { id: "cursor", label: "cursor" },
  ]);
  assert.deepEqual(await registry.listModels("claude", "k"), [
    { id: "fake", label: "fake" },
  ]);

  const stub = createUnavailableAgentService(
    "Claude Code is not available in this build yet",
  );
  await assert.rejects(
    () =>
      stub.ensure({
        apiKey: "k",
        modelId: "m",
        cwd: "/",
        agentId: null,
        fresh: false,
        mode: "agent",
      }),
    (error) =>
      error instanceof AgentCallError &&
      error.message === "Claude Code is not available in this build yet" &&
      error.retryable === false,
  );
  await assert.rejects(() => stub.listModels("k"), AgentCallError);
  await stub.cancel();
  await stub.dispose();
});

async function settled(read: () => string, want: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (read() === want) return;
    await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  assert.equal(read(), want);
}

function managerFor(
  store: ReturnType<typeof freshStore>,
  seen: string[],
  log: string[],
) {
  const events: FlowEvent[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: (event) => events.push(event),
    listModels: async () => [],
    createAgents(_ask, _delegates, provider) {
      seen.push(provider);
      return fakeAgents(provider, log);
    },
  });
  return { manager, events };
}

test("a chat is pinned to the provider it started with, and a reset clears the pin", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const seen: string[] = [];
  const log: string[] = [];
  const { manager } = managerFor(store, seen, log);
  try {
    // A new chat takes the active provider and is pinned by its first message.
    await manager.send("api", "hello");
    await settled(() => manager.state("api").state, "ready");
    assert.deepEqual(seen, ["cursor"]);
    assert.equal(store.readChat(repoPath).provider, DEFAULT_PROVIDER);

    // A chat pinned to another provider keeps it, even when Setup says Cursor.
    await manager.reset("api");
    assert.equal(store.readChat(repoPath).provider, null);
    store.save({ provider: "claude", model: "claude-model" });
    store.save({ provider: "cursor" });
    store.writeChat(repoPath, {
      agentId: "claude-agent",
      messages: [],
      contextTokens: null,
      provider: "claude",
    });
    await manager.send("api", "again");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(log[log.length - 1], "claude");
    assert.equal(seen[seen.length - 1], "claude");
    assert.equal(store.readChat(repoPath).provider, "claude");

    // A reset clears the pin. The next message is a Cursor chat again, on a new session.
    await manager.reset("api");
    assert.equal(store.readChat(repoPath).provider, null);
    await manager.send("api", "third");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(seen[seen.length - 1], "cursor");
    assert.equal(store.readChat(repoPath).provider, "cursor");
  } finally {
    await manager.shutdown();
  }
});

test("a chat pinned to a provider that is not in this build says so", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  store.writeChat(repoPath, {
    agentId: "claude-agent",
    messages: [],
    contextTokens: null,
    provider: "claude",
  });
  const registry = createProviderRegistry();
  const events: FlowEvent[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: (event) => events.push(event),
    listModels: (provider, key) => registry.listModels(provider, key),
    createAgents: (ask, delegates, provider) => registry.create(provider, { ask, ...delegates }),
  });
  const facts = PROVIDERS.claude;
  PROVIDERS.claude = { ...facts, available: false };
  try {
    await assert.rejects(
      () => manager.send("api", "hello"),
      (error) =>
        error instanceof SessionError &&
        error.code === "agent_error" &&
        error.message === unavailableProviderMessage("claude"),
    );
    assert.equal(manager.state("api").state, "ready");
    assert.equal(store.readChat(repoPath).provider, "claude");
  } finally {
    PROVIDERS.claude = facts;
    await manager.shutdown();
  }
});

test("Setup can select Claude now that its adapter is in the build", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  const { manager } = managerFor(store, [], []);
  try {
    await manager.save({ provider: "claude" });
    assert.equal(manager.view().provider, "claude");
    // Claude has its own login, so nothing is missing and there is no key to save.
    assert.deepEqual(manager.view().keys, { cursor: false, claude: true });
    assert.equal(manager.view().setupComplete, false);
    await manager.save({ model: "haiku" });
    assert.equal(manager.view().setupComplete, true);
    await assert.rejects(() => manager.setKey("k", "claude"), /uses its own login/);
    await manager.save({ provider: "cursor" });
  } finally {
    await manager.shutdown();
  }
});

test("a provider that is not available is still refused", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  const { manager } = managerFor(store, [], []);
  const facts = PROVIDERS.claude;
  PROVIDERS.claude = { ...facts, available: false };
  try {
    await assert.rejects(
      () => manager.save({ provider: "claude" }),
      (error) => error instanceof SessionError && error.code === "not_ready" && error.message === "Claude Code is not available in this build yet",
    );
    assert.equal(manager.view().provider, "cursor");
  } finally {
    PROVIDERS.claude = facts;
    await manager.shutdown();
  }
});

test("a repo chat is told the picked reviews folder, and only when one is picked", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const prompts: string[] = [];
  let reviews: string | null = null;
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    reviewsDir: () => reviews,
    createAgents: () => ({
      ...fakeAgents("cursor", []),
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  try {
    await manager.send("api", "review it");
    await settled(() => manager.state("api").state, "ready");
    reviews = "/tmp/my reviews";
    await manager.send("api", "again");
    await settled(() => manager.state("api").state, "ready");
    assert.deepEqual(prompts, [
      buildPrompt("review it", null),
      buildPrompt("again", null, [
        "Save pull request reviews under /tmp/my reviews",
      ]),
    ]);
  } finally {
    await manager.shutdown();
  }
});

test("a custom agent chat gets the reviews folder line only when one is picked", () => {
  const input = {
    agentName: "A",
    prompt: "",
    skills: [],
    memoryFile: "/m.md",
    workspaceRoot: "/w",
    text: "go",
    seed: null,
  };
  const without = buildAgentPrompt(input);
  assert.equal(buildAgentPrompt({ ...input, reviewsDir: null }), without);
  assert.equal(without.includes("Save pull request reviews"), false);
  assert.ok(
    buildAgentPrompt({ ...input, reviewsDir: "/r" }).includes(
      "\nSave pull request reviews under /r\n\ngo",
    ),
  );
});

test("a /name in the message points the agent at that skill's file, and the repo's wins", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const workspaceSkills = path.join(box.root, ".cursor", "skills");
  const repoSkills = path.join(repoPath, ".cursor", "skills");
  const userSkills = path.join(box.root, "user-skills");
  const write = (dir: string, name: string): void => {
    mkdirSync(path.join(dir, name), { recursive: true });
    writeFileSync(
      path.join(dir, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: d\n---\n\nb\n`,
    );
  };
  write(workspaceSkills, "ship");
  write(repoSkills, "ship");
  write(userSkills, "notes");
  const files = createRulesSkills();
  const prompts: string[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    index: (root) => buildInstructionIndex(files, root),
    customAgents: createCustomAgentStore({
      userDataDir: data,
      userSkillsDir: userSkills,
    }),
    createAgents: () => ({
      ...fakeAgents("cursor", []),
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  try {
    assert.deepEqual(manager.skillMenu(["api"]), [
      { name: "notes", description: "d", from: "yours" },
      { name: "ship", description: "d", from: "repo" },
    ]);
    assert.deepEqual(
      manager.skillMenu([]).map((skill) => `${skill.name}:${skill.from}`),
      ["notes:yours", "ship:workspace"],
    );

    await manager.send("api", "/ship it");
    await settled(() => manager.state("api").state, "ready");
    assert.ok(
      (prompts[0] ?? "").includes(
        `- /ship: ${path.join(repoSkills, "ship", "SKILL.md")}`,
      ),
    );
    assert.ok((prompts[0] ?? "").endsWith("\n\n/ship it"));
    const sent = store.readChat(repoPath).messages[0];
    assert.equal(sent?.role === "user" ? sent.text : "", "/ship it");

    await manager.send("api", "no skill /nothing");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(
      (prompts[1] ?? "").includes("The user named these skills"),
      false,
    );
  } finally {
    await manager.shutdown();
    rmSync(path.join(box.root, ".cursor"), { recursive: true, force: true });
    rmSync(path.join(repoPath, ".cursor"), { recursive: true, force: true });
    rmSync(userSkills, { recursive: true, force: true });
  }
});

test("the model of the agent that is not the default can be saved without a switch", () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  const view = store.save({ model: "haiku", modelProvider: "claude" });
  assert.equal(view.provider, "cursor");
  assert.equal(view.model, "composer");
  assert.deepEqual(view.models, { cursor: "composer", claude: "haiku" });
});

// ---- Claude names, environment, models, binary -------------------------------------------

test("Claude tool names become the names the window knows", () => {
  const cases: [string, string][] = [
    ["Bash", "shell"],
    ["Read", "read"],
    ["Edit", "edit"],
    ["Write", "write"],
    ["Grep", "grep"],
    ["Glob", "glob"],
    ["Agent", "task"],
    ["Task", "task"],
    ["WebFetch", "web_fetch"],
    ["WebSearch", "web_search"],
    ["TodoWrite", "todos"],
    ["TaskUpdate", "todos"],
    ["ExitPlanMode", "create_plan"],
    [`${FLOW_PREFIX}ask_user_question`, "ask_user_question"],
    [`${FLOW_PREFIX}run_review`, "run_review"],
    ["SomethingNew", "SomethingNew"],
    ["  ", "tool"],
  ];
  for (const [claude, mango] of cases) assert.equal(mangoToolName(claude), mango, claude);
});

test("the Claude environment holds no credential, keeps the rest, and sets the safety switches", () => {
  const env = claudeEnv({
    PATH: "/bin",
    HOME: "/h",
    ANTHROPIC_API_KEY: "sk-old",
    ANTHROPIC_AUTH_TOKEN: "token",
    ANTHROPIC_BASE_URL: "https://elsewhere.example",
    ANTHROPIC_FOUNDRY_API_KEY: "foundry",
    ANTHROPIC_MODEL: "something",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_USE_MANTLE: "1",
    CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
    CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "0",
  });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.HOME, "/h");
  for (const name of [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_FOUNDRY_API_KEY",
    "ANTHROPIC_MODEL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_MANTLE",
    "CLAUDE_CODE_SKIP_BEDROCK_AUTH",
    // With this one set, Claude Code ignores its login and every run fails.
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
  ]) {
    assert.equal(name in env, false, name);
  }
  assert.equal(env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, "1");
  assert.equal(env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB, "0"); // "1" turns Agent and Plan mode off
  assert.equal(env.DISABLE_AUTOUPDATER, "1");
});

test("the Claude model list keeps Claude Code's order, drops default and repeats, and is read once", async () => {
  let reads = 0;
  const catalog = createClaudeCatalog(async () => {
    reads += 1;
    return {
      signedIn: true,
      models: [
        { value: "default", displayName: "Default (recommended)" },
        { value: "opus", displayName: "Opus" },
        { value: "haiku", displayName: " " },
        { value: "opus", displayName: "Opus again" },
      ],
    };
  });
  const want = [
    { id: "opus", label: "Opus" },
    { id: "haiku", label: "haiku" },
  ];
  assert.deepEqual(await catalog.listModels(), want);
  assert.deepEqual(await catalog.listModels(), want);
  assert.equal(reads, 1);
});

test("a Mac with no Claude login gets an auth error that says what to do, and a later try asks again", async () => {
  let signedIn = false;
  const catalog = createClaudeCatalog(async () => ({ signedIn, models: [{ value: "haiku", displayName: "Haiku" }] }));
  await assert.rejects(
    catalog.listModels(),
    (error: unknown) => error instanceof AgentCallError && error.code === "auth" && error.message === NOT_SIGNED_IN,
  );
  signedIn = true;
  assert.equal((await catalog.listModels()).length, 1);
});

test("the binary path is a file path, and a path inside app.asar is moved to app.asar.unpacked", () => {
  const found = claudeBinaryPath();
  // In dev the platform package may not be resolvable from this file under pnpm, and the SDK then finds it. Both are fine.
  if (found !== undefined) {
    assert.equal(path.basename(found), "claude");
    assert.equal(found.includes(`app.asar${path.sep}`), false);
  }
});

test("Claude is available, has capability values, and the registry gives the real adapter, not the stub", async () => {
  assert.equal(PROVIDERS.claude.available, true);
  assert.equal(typeof PROVIDER_CAPABILITIES.claude.planMode, "boolean");
  assert.equal(typeof PROVIDER_CAPABILITIES.claude.sideAgent, "boolean");
  const folder = tmp();
  try {
    const registry = createProviderRegistry();
    const service = registry.create("claude", { ask: () => Promise.reject(new Error("unused")) });
    // The stub rejects here with "not available in this build yet". The real service opens a new session id, and
    // starts no process: only beginSend does.
    const opened = await service.ensure({ apiKey: "", modelId: "m", cwd: folder, agentId: null, fresh: false, mode: "agent" });
    assert.equal(typeof opened.agentId, "string");
    assert.equal(opened.restored, false);
    await service.dispose();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("the Claude tool map follows the Claude capability flags", () => {
  const ask = () => Promise.resolve("{}");
  const run = () => Promise.resolve("");
  const names = Object.keys(customTools(ask, run, {}, "Sonnet", PROVIDER_CAPABILITIES.claude));
  assert.equal(names.includes("ask_user_question"), true);
  assert.equal(names.includes("run_review"), PROVIDER_CAPABILITIES.claude.sideAgent);
  assert.equal(names.includes("run_architect"), PROVIDER_CAPABILITIES.claude.sideAgent);
});

test("the window comes from the main agent's model, not from a subagent's", () => {
  const usage = {
    "claude-opus-x[1m]": { contextWindow: 1_000_000 },
    "claude-haiku-x-20260101": { canonicalModel: "claude-haiku-x", contextWindow: 200_000 },
  };
  assert.equal(windowTokens(usage, "claude-opus-x"), 1_000_000);
  assert.equal(windowTokens(usage, "claude-haiku-x"), 200_000);
  assert.equal(windowTokens(usage, "claude-other"), null);
  assert.equal(windowTokens(usage, null), null);
  assert.equal(windowTokens(undefined, "claude-opus-x"), null);
  assert.equal(windowTokens({ m: { contextWindow: 0 } }, "m"), null);
});

// ---- the permission gate and the tool schemas --------------------------------------------

const CONTEXT = { toolUseID: "p1", signal: new AbortController().signal } as Parameters<CanUseTool>[2];

test("ExitPlanMode shows the plan card and stops the run, in the order input, last message, run text", async () => {
  const events: AgentStreamEvent[] = [];
  const gate = createPermissionGate({
    onEvent: (event) => events.push(event),
    lastMessage: () => "Step one",
    runText: () => "Looking around. Step one",
  });
  const exit = await gate.canUseTool("ExitPlanMode", {}, CONTEXT);
  assert.deepEqual(exit, { behavior: "deny", message: PLAN_STOPPED, interrupt: true });
  assert.equal(gate.planShown(), true);
  const card = events[0];
  assert.ok(card !== undefined && card.type === "tool");
  assert.equal(card.name, "create_plan");
  assert.equal(card.plan, "Step one");

  const named = createPermissionGate({ onEvent: (event) => events.push(event), lastMessage: () => "ignored", runText: () => "ignored" });
  await named.canUseTool("ExitPlanMode", { plan: "From the input" }, CONTEXT);
  const second = events[1];
  assert.ok(second !== undefined && second.type === "tool");
  assert.equal(second.plan, "From the input");

  const whole = createPermissionGate({ onEvent: (event) => events.push(event), lastMessage: () => "  ", runText: () => "All the text" });
  await whole.canUseTool("ExitPlanMode", {}, CONTEXT);
  const third = events[2];
  assert.ok(third !== undefined && third.type === "tool");
  assert.equal(third.plan, "All the text");
});

test("the plan mode gate allows only reading and the flow tools", async () => {
  const gate = createPermissionGate({ onEvent: () => undefined, lastMessage: () => "", runText: () => "" });
  const answer = async (name: string, input: Record<string, unknown> = {}) => (await gate.canUseTool(name, input, CONTEXT))?.behavior;
  assert.equal(await answer("Bash", { command: "rm -rf x" }), "deny");
  assert.equal(await answer("Bash", { command: "ls -la", description: "list" }), "allow");
  assert.equal(await answer("Bash", { command: "git status" }), "allow");
  // The same commands in the background, or outside the sandbox, do more than read.
  assert.equal(await answer("Bash", { command: "ls", run_in_background: true }), "deny");
  assert.equal(await answer("Bash", { command: "ls", dangerouslyDisableSandbox: true }), "deny");
  assert.equal(await answer("Bash"), "deny");
  assert.equal(await answer("Write", { file_path: "/a" }), "deny");
  assert.equal(await answer("Skill", { skill: "ship" }), "deny");
  assert.equal(await answer("Read", { file_path: "/a" }), "allow");
  assert.equal(await answer(`${FLOW_PREFIX}ask_user_question`), "allow");
  // The ask rules send these here in spite of an allow rule (PLAN_ASK).
  for (const name of ["mcp__github__create_issue", "PowerShell", "Artifact", "RemoteTrigger"]) assert.equal(await answer(name), "deny", name);
  // A group chat's own folder is not a repo, so git names one of the run's folders, which the gate is given.
  const group = createPermissionGate({ onEvent: () => undefined, lastMessage: () => "", runText: () => "", folders: { cwd: "/w/group", dirs: ["/w/group/api"] } });
  assert.equal((await group.canUseTool("Bash", { command: "git -C api status" }, CONTEXT))?.behavior, "allow");
  assert.equal(await answer("Bash", { command: "git -C api status" }), "deny");
});

test("plan mode runs one plain reading command, and refuses whatever could write, run, or expand", () => {
  const reads = [
    "ls",
    "ls -la src",
    "ls -1 --color=never",
    "pwd",
    "cat package.json",
    'cat "my file.txt"',
    "cat 'app/[locale]/page.tsx'",
    "head -n 20 src/a.ts",
    "head -20 src/a.ts",
    "tail -n +5 a.log",
    "tail -50 a.log",
    "wc -l src/a.ts",
    "stat -f '%z' a.ts",
    "git status",
    "git status -sb",
    "git status --porcelain=v2 -uall",
    "git log --oneline -n 5",
    "git log -5 --format='%h %s' main..HEAD",
    "git log -p -S'needle' -- src",
    "git diff",
    "git diff HEAD~3 --stat -- src",
    "git diff --cached --name-only",
    "git show HEAD^:src/a.ts",
    "git blame -L 10,20 src/a.ts",
    "git rev-parse --abbrev-ref HEAD",
    "git ls-files '*.ts'",
    "git branch",
    "git branch -a -vv",
    "git branch --show-current",
    "git branch --sort=-committerdate",
    "git branch --merged=main",
    "git branch --sort=refname",
    "git branch --sort=-authordate",
    "git branch --sort=creatordate",
    "git branch --sort=version:refname",
    "git branch --sort=-v:refname",
    "git log '--format=%h%+d'",
  ];
  for (const command of reads) assert.equal(isReadOnlyCommand(command), true, command);

  const refused = [
    "",
    "   ",
    // Chaining, redirects, expansion, and comments.
    "ls; touch x",
    "ls && touch x",
    "ls | tee x",
    "ls > x",
    "cat < x",
    "ls &",
    "ls\ntouch x",
    "ls\rtouch x",
    "cat `touch x`",
    "cat $(touch x)",
    "cat ${HOME}",
    "ls (x)",
    "ls {a,b}",
    "ls \\; touch x",
    "ls !!",
    "ls # comment",
    "git log --format='%h (%an)'",
    // Quotes left open, globs, and expansions at the start of a word or value.
    "cat 'x",
    'cat "x',
    "ls *",
    "ls src/?.ts",
    "git diff [ab]",
    "cat ~/x",
    "cat =ls",
    "ls ^x",
    "git log --grep=~x",
    // Assignments, other programs, and other ways to name one.
    "FOO=1 ls",
    "GIT_EXTERNAL_DIFF=x git diff",
    "touch x",
    "rm x",
    "echo hi",
    "find . -delete",
    "rg x",
    "sed -i s/a/b/ x",
    "awk x",
    "sort -o x y",
    "env",
    "xargs rm",
    "/bin/ls",
    "cd src",
    "constructor",
    "__proto__",
    // tail that never ends.
    "tail -f a.log",
    "tail -F a.log",
    "tail -5f a.log",
    "tail -qf a.log",
    "tail --follow a.log",
    "tail -- -f a.log",
    "tail +10f a.log",
    // git: a flag before the subcommand, a subcommand that writes, and flags that write or run a program.
    "git",
    "git commit -m x",
    "git checkout main",
    "git config user.name x",
    "git -C /tmp status",
    "git -c core.pager=x log",
    "git --no-pager log",
    "git diff --output=x",
    "git diff --output x",
    "git diff '--output=x'",
    "git diff --out''put=x",
    "git log --outp=x",
    "git blame --output=x a.ts",
    "git blame -S -- --output=x a.ts",
    "git blame -L -- --output=x a.ts",
    "git diff --no-index -S -- --output=x a b",
    "git log -Oorder",
    "git diff --ext-diff",
    "git show --textconv",
    "git log --show-signature",
    "git log --format=%G?",
    "git diff --exec=x",
    "git grep --open-files-in-pager=x y",
    "git status --help",
    "git log -h",
    // git branch: only listing.
    "git branch x",
    "git branch -d x",
    "git branch -D x",
    "git branch -m a b",
    "git branch -c a b",
    "git branch -u origin/main",
    "git branch --set-upstream-to=origin/main",
    "git branch --unset-upstream",
    "git branch --edit-description",
    "git branch -f x HEAD",
    "git branch --delete x",
    "git branch -- x",
    "git branch --merged main",
    "git branch --list 'feat'",
    // The other ways to ask for a signature, which starts gpg.
    "git log '--format=%+G?'",
    "git log '--format=%-G?'",
    "git log '--format=% G?'",
    "git log '--pretty=%+GS'",
    "git show '--format=format:% GK'",
    "git branch --sort=signature",
    "git branch --sort=-signature:grade",
    "git branch --sort=signature:key",
    "git branch --sort=version:signature",
    "git branch '--sort=*signature'",
    // The sort key in a word of its own.
    "git branch --sort",
    "git branch --sort -a",
  ];
  for (const command of refused) assert.equal(isReadOnlyCommand(command), false, JSON.stringify(command));
});

test("plan mode takes git -C only for a folder the run works in, named as a whole", () => {
  const folders = { cwd: "/w/group", dirs: ["/w/group/api", "/Users/me/My Repos/web"] };
  const reads = [
    "git -C api status",
    "git -C ./api/ log --oneline",
    "git -C /w/group/api diff --stat",
    'git -C "/Users/me/My Repos/web" branch --show-current',
    "git -C /w/group status",
  ];
  for (const command of reads) {
    assert.equal(isReadOnlyCommand(command, folders), true, command);
    assert.equal(isReadOnlyCommand(command), false, command);
  }

  const refused = [
    // Any other folder: a bare repo there brings its own git config.
    "git -C api/src status",
    "git -C web status",
    "git -C / status",
    "git -C /w status",
    "git -C '/Users/me/My Repos' status",
    // No `..`, also where on paper it ends in a folder of the run.
    "git -C api/.. status",
    "git -C api/link/.. status",
    "git -C ../group/api status",
    // Before the subcommand: one -C with its folder as the next word, and nothing else.
    "git -C api -C / status",
    "git -C api -C api status",
    "git -Capi status",
    "git -C=api status",
    "git -C api -c core.pager=x log",
    "git -c core.pager=x -C api log",
    "git -C api --no-pager log",
    "git -C api",
    "git -C",
    // After the subcommand the same checks run as without -C.
    "git -C api diff --output=x",
    "git -C api commit -m x",
    "git -C api status && touch x",
    "git -C api log '--format=%+G?'",
    "git -C api branch x",
    "git -C api branch --sort=signature",
  ];
  for (const command of refused) assert.equal(isReadOnlyCommand(command, folders), false, command);
});

test("only plan mode has the gate, and a builder run can only read", () => {
  const gate = createPermissionGate({ onEvent: () => undefined, lastMessage: () => "", runText: () => "" });
  const run = {
    modelId: "m",
    cwd: "/w/repo",
    dirs: [],
    mode: "agent" as const,
    session: { kind: "new" as const, id: "s" },
    abort: new AbortController(),
    tools: {},
    builder: false,
    canUseTool: gate.canUseTool,
  };
  const agent = claudeOptions(run);
  assert.equal(agent.permissionMode, "bypassPermissions");
  // A callback here would approve what bypassPermissions refuses to approve by itself.
  assert.equal(agent.canUseTool, undefined);
  assert.equal(agent.tools, undefined);
  assert.deepEqual(agent.allowedTools, ["Grep", "Glob"]);
  // Subagents are part of what a Claude chat must do.
  assert.equal(ALWAYS_DENIED.includes("Agent") || ALWAYS_DENIED.includes("Task"), false);
  assert.deepEqual(agent.disallowedTools, ALWAYS_DENIED);
  const plan = claudeOptions({ ...run, mode: "plan" });
  assert.equal(plan.permissionMode, "plan");
  assert.equal(plan.canUseTool, gate.canUseTool);
  // A repo's own settings must not move the login to another address, in either mode.
  assert.deepEqual(agent.settings, LOGIN_SETTINGS);
  // Every shell command and MCP tool of a plan run reaches the gate, whatever allow rules the user or the repo has.
  assert.deepEqual(plan.settings, {
    ...LOGIN_SETTINGS,
    useAutoModeDuringPlan: false,
    permissions: { ask: ["Bash", "PowerShell", "mcp__*", "Artifact", "RemoteTrigger"] },
  });
  const builder = claudeOptions({ ...run, builder: true });
  assert.deepEqual(builder.tools, BUILDER_TOOLS);
  for (const name of ["Bash", "Edit", "Write", "Agent"]) assert.equal(BUILDER_TOOLS.includes(name), false, name);
  assert.deepEqual(Object.keys(builder.mcpServers ?? {}), [FLOW_SERVER]);
});

test("an error result decides the outcome when the SDK throws after it", async () => {
  // The SDK yields the synthetic error message, then the error result, then throws.
  async function* stream(error: string, text: string): AsyncGenerator<SDKMessage> {
    yield { type: "assistant", parent_tool_use_id: null, error, message: { id: "m1", content: [{ type: "text", text }] } } as unknown as SDKMessage;
    yield { type: "result", subtype: "success", is_error: true, result: text } as unknown as SDKMessage;
    throw new Error(`Claude Code returned an error result: ${text}`);
  }
  const run = async (error: string, text: string) => {
    const events: AgentStreamEvent[] = [];
    const outcome = await consumeClaude(stream(error, text), createStreamState(), {
      cwd: "/w/repo",
      abort: new AbortController(),
      isCancelRequested: () => false,
      planShown: () => false,
      onEvent: (event) => events.push(event),
    });
    return { events, outcome };
  };
  const limited = await run("rate_limit", "API Error: 429");
  assert.deepEqual(limited.outcome, { status: "error", message: "API Error: 429", retryable: true });
  assert.deepEqual(limited.events.map((event) => event.type), ["error"]);
  const rejected = await run("authentication_failed", "Not logged in");
  assert.deepEqual(rejected.events, [{ type: "error", code: "auth", message: NOT_SIGNED_IN, retryable: false }]);
});

test("a tool's JSON Schema becomes a Zod shape that accepts what the tool accepts", () => {
  const small = z.object(shapeOf({ type: "object", properties: { a: { type: "string" }, n: { type: "number" } }, required: ["a"] }));
  assert.equal(small.safeParse({ a: "x" }).success, true);
  assert.equal(small.safeParse({ n: 1 }).success, false);
  assert.equal(small.safeParse({ a: "x", n: "no" }).success, false);
  const nested = z.object(
    shapeOf({
      type: "object",
      properties: {
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, prompt: { type: "string" }, options: { type: "array", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" } }, required: ["id", "label"] } } },
            required: ["id", "prompt", "options"],
          },
        },
      },
      required: ["questions"],
    }),
  );
  assert.equal(nested.safeParse({ questions: [{ id: "q", prompt: "Pick", options: [{ id: "y", label: "Y" }] }] }).success, true);
  assert.equal(nested.safeParse({}).success, false);
  assert.equal(nested.safeParse({ questions: [{ id: "q" }] }).success, false);
});

// ---- Stop and dispose wait for the Claude Code process -----------------------------------

/** Stands in for the `claude` program: it logs its start, keeps working for a while after its input closes, logs its end. */
const SLOW_CLAUDE = `
import { appendFileSync } from "node:fs";
appendFileSync("log", "start\\n");
process.stdin.on("end", () => setTimeout(() => { appendFileSync("log", "end\\n"); process.exit(0); }, 400));
process.stdin.resume();
`;

const HOOKS: AgentHooks = { ask: () => Promise.reject(new Error("unused")) };

/** Fails instead of hanging when a wait never ends. */
async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("This wait never ended")), 10_000);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function openClaude(service: AgentService, cwd: string): Promise<void> {
  service.prepare();
  await service.ensure({ apiKey: "", modelId: "m", cwd, agentId: null, fresh: false, mode: "agent" });
}

function claudeSend(events: AgentStreamEvent[], onEvent?: (event: AgentStreamEvent) => void) {
  return {
    apiKey: "",
    modelId: "m",
    prompt: "p",
    mode: "agent" as const,
    onEvent: (event: AgentStreamEvent) => {
      events.push(event);
      onEvent?.(event);
    },
    onSide: () => undefined,
  };
}

test("Stop, dispose and a new send wait until the old Claude process has ended", async () => {
  const folder = realpathSync(tmp());
  const program = path.join(folder, "claude.mjs");
  writeFileSync(program, SLOW_CLAUDE);
  const log = (): string => (existsSync(path.join(folder, "log")) ? readFileSync(path.join(folder, "log"), "utf8").trim().replaceAll("\n", " ") : "");
  // The real SDK with the slow program, so this also checks that the SDK's stream ends no earlier than the process.
  const start: typeof query = ({ prompt, options }) => query({ prompt, options: { ...options, pathToClaudeCodeExecutable: program } });
  const service = createClaudeAgentService(HOOKS, start);
  const events: AgentStreamEvent[] = [];
  const stopped = { type: "done", stopReason: "stopped" };
  try {
    await openClaude(service, folder);
    await service.beginSend(claudeSend(events));
    await settled(log, "start");
    await inTime(service.cancel());
    assert.equal(log(), "start end");
    assert.deepEqual(events, [stopped]);

    await openClaude(service, folder);
    await service.beginSend(claudeSend(events));
    await settled(log, "start end start");
    // A send right after dispose, before the old process is gone. dispose must not reset what this send opened.
    const disposed = service.dispose();
    await openClaude(service, folder);
    await inTime(service.beginSend(claudeSend(events)));
    await inTime(disposed);
    await settled(log, "start end start end start");
    await inTime(service.dispose());
    assert.equal(log(), "start end start end start end");
    assert.deepEqual(events, [stopped, stopped, stopped]);

    const side = createClaudeSideAgent(
      { isCancelRequested: () => false, context: () => ({ apiKey: "", cwd: folder, dirs: [], onSide: null }) },
      start,
    );
    const report = assert.rejects(side.run("architect", "p"), Cancelled);
    await settled(log, "start end start end start end start");
    await inTime(side.cancel());
    assert.equal(log(), "start end start end start end start end");
    await report;
  } finally {
    await service.dispose();
    rmSync(folder, { recursive: true, force: true });
  }
});

/** Runs that end only when the check says so. They end the way an aborted SDK stream does. */
function heldRuns() {
  const runs: { options: Options; aborted: boolean; end(): void }[] = [];
  const start = (({ options = {} }: { options?: Options }) => {
    let end = (): void => undefined;
    const gone = new Promise<void>((resolve) => {
      end = resolve;
    });
    const run = { options, aborted: false, end };
    options.abortController?.signal.addEventListener("abort", () => {
      run.aborted = true;
    });
    runs.push(run);
    return (async function* () {
      yield { type: "system", subtype: "init", apiKeySource: "none", model: "m" } as unknown as SDKMessage;
      await gone;
      throw new Error("Claude Code process aborted by user");
    })();
  }) as unknown as typeof query;
  return { runs, start };
}

test("a stopped Claude run is done only after its side agent, and a send that was stopped while it waited never starts", async () => {
  const { runs, start } = heldRuns();
  const folder = tmp();
  const service = createClaudeAgentService(HOOKS, start);
  const events: AgentStreamEvent[] = [];
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
  try {
    await openClaude(service, folder);
    await service.beginSend(claudeSend(events));
    const flow = runs[0]?.options.mcpServers?.[FLOW_SERVER] as McpSdkServerConfigWithInstance;
    const [near, far] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "check", version: "1" });
    await Promise.all([flow.instance.connect(far), client.connect(near)]);
    const report = client.callTool({ name: "run_architect", arguments: { prompt: "p" } });
    await settled(() => String(runs.length), "2");

    let done = false;
    const cancelled = service.cancel().then(() => {
      done = true;
    });
    assert.deepEqual(runs.map((run) => run.aborted), [true, true]);
    runs[0]?.end();
    await pause();
    assert.deepEqual(events, []);
    assert.equal(done, false);
    // A new send waits, and a Stop during that wait holds although the send after it calls prepare.
    await openClaude(service, folder);
    const waiting = assert.rejects(service.beginSend(claudeSend(events)), Cancelled);
    await pause();
    assert.equal(runs.length, 2);
    const again = service.cancel();
    service.prepare();
    runs[1]?.end();
    await inTime(Promise.all([cancelled, waiting, again]));
    assert.equal(runs.length, 2);
    assert.deepEqual(events, [{ type: "done", stopReason: "stopped" }]);
    assert.match(JSON.stringify(await report), /The architect was stopped/);

    // An auth failure makes the session dispose from inside the run's own last event.
    await openClaude(service, folder);
    let inside: Promise<void> | undefined;
    await service.beginSend(
      claudeSend(events, () => {
        inside = service.dispose();
      }),
    );
    runs[2]?.end();
    await settled(() => String(inside !== undefined), "true");
    await inTime(inside ?? Promise.reject(new Error("dispose was not called")));
  } finally {
    for (const run of runs) run.end();
    await service.dispose();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a run that is stopped for its API key reports it only after the process has ended", async () => {
  const log: string[] = [];
  const abort = new AbortController();
  async function* stream(): AsyncGenerator<SDKMessage> {
    yield { type: "system", subtype: "init", apiKeySource: "user", model: "m" } as unknown as SDKMessage;
    assert.equal(abort.signal.aborted, true);
    log.push("ended");
  }
  await consumeClaude(stream(), createStreamState(), {
    cwd: "/w/repo",
    abort,
    isCancelRequested: () => false,
    planShown: () => false,
    onEvent: (event) => log.push(event.type),
  });
  assert.deepEqual(log, ["ended", "error"]);
});

// ---- rules and skills for both tools -----------------------------------------------------

test("a comma inside braces is one glob", () => {
  assert.deepEqual(splitGlobs("src/**/*.{ts,tsx}, docs/**"), ["src/**/*.{ts,tsx}", "docs/**"]);
  assert.deepEqual(splitGlobs("a,, b ,"), ["a", "b"]);
  assert.deepEqual(splitGlobs(""), []);
});

test("a Claude rule has paths and no description, and parse and render agree", () => {
  const rule = { name: "style", description: "", alwaysApply: false, globs: "src/**/*.ts, test/**/*.ts", body: "Use two spaces." };
  const text = renderClaudeRule(rule);
  assert.equal(text, '---\npaths:\n  - "src/**/*.ts"\n  - "test/**/*.ts"\n---\nUse two spaces.\n');
  assert.deepEqual(parseClaudeRule("style", text), rule);
  const braces = { ...rule, globs: "src/**/*.{ts,tsx}" };
  const rendered = renderClaudeRule(braces);
  assert.equal(rendered, '---\npaths:\n  - "src/**/*.{ts,tsx}"\n---\nUse two spaces.\n');
  assert.deepEqual(parseClaudeRule("style", rendered), braces);
  const always = renderClaudeRule({ ...rule, alwaysApply: true, globs: "" });
  assert.equal(always, "Use two spaces.\n");
  assert.deepEqual(parseClaudeRule("style", always), { name: "style", description: "", alwaysApply: true, globs: "", body: "Use two spaces." });
});

test("a Claude rule written by hand opens with its paths, whatever YAML list form it uses", () => {
  const globs = "src/**/*.{ts,tsx}, docs/**";
  for (const list of [
    '  - "src/**/*.{ts,tsx}"\n  - "docs/**"',
    '- "src/**/*.{ts,tsx}"\n- "docs/**"',
  ]) {
    assert.equal(parseClaudeRule("r", `---\npaths:\n${list}\n---\nb\n`).globs, globs);
  }
  assert.equal(parseClaudeRule("r", '---\npaths: ["src/**/*.{ts,tsx}", "docs/**"]\n---\nb\n').globs, globs);
  // Brackets inside a glob are not the brackets of an inline list.
  for (const dynamic of ["[locale]/[id]", "[locale]/**, pages/[id]", "[abc]"]) {
    const rule = { name: "r", description: "", alwaysApply: false, globs: dynamic, body: "b" };
    assert.equal(parseClaudeRule("r", renderClaudeRule(rule)).globs, dynamic);
  }
});

test("a Claude rule keeps its extra front matter on a plain save and on Edit with AI", () => {
  const root = tmp();
  try {
    const files = createRulesSkills();
    const file = path.join(root, ".claude", "rules", "style.md");
    const rule = { name: "style", description: "", alwaysApply: false, globs: "src/**", body: "one" };
    files.writeRule(root, rule, false, "claude");
    writeFileSync(file, '---\npaths:\n  - "src/**"\nowner: web\n---\none\n');
    files.writeRule(root, { ...rule, body: "two" }, true, "claude");
    assert.equal(readFileSync(file, "utf8"), '---\npaths:\n  - "src/**"\nowner: web\n---\ntwo\n');
    // Always-on has no paths, and the extra line still needs its front matter.
    files.writeRule(root, { ...rule, alwaysApply: true, globs: "", body: "two" }, true, "claude");
    assert.equal(readFileSync(file, "utf8"), "---\nowner: web\n---\ntwo\n");
    files.writeRule(root, { ...rule, body: "three" }, false, "claude");
    assert.equal(readFileSync(file, "utf8"), '---\npaths:\n  - "src/**"\nowner: web\n---\nthree\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a /name in a Claude chat finds the .claude skill first, and a Cursor chat never lists .claude", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  store.save({ provider: "claude", model: "claude-model" });
  store.save({ provider: "cursor" });
  const write = (tree: string, name: string): void => {
    const dir = path.join(repoPath, tree, "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: d\n---\n\nb\n`);
  };
  write(".cursor", "ship");
  write(".cursor", "only-cursor");
  write(".claude", "ship");
  write(".claude", "only-claude");
  const files = createRulesSkills();
  const prompts: string[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    index: (root, tools) => buildInstructionIndex(files, root, tools),
    createAgents: () => ({
      ...fakeAgents("fake", []),
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  const names = (provider?: "cursor" | "claude") =>
    manager.skillMenu(["api"], provider).map((skill) => skill.name).sort();
  try {
    assert.deepEqual(names("claude"), ["only-claude", "only-cursor", "ship"]);
    assert.deepEqual(names("cursor"), ["only-cursor", "ship"]);
    assert.deepEqual(names(), ["only-cursor", "ship"]); // Setup says Cursor
    await manager.send("api", "/ship it", "claude");
    await settled(() => manager.state("api").state, "ready");
    assert.ok((prompts[0] ?? "").includes(`- /ship: ${path.join(repoPath, ".claude", "skills", "ship", "SKILL.md")}`));
  } finally {
    await manager.shutdown();
    rmSync(path.join(repoPath, ".cursor"), { recursive: true, force: true });
    rmSync(path.join(repoPath, ".claude"), { recursive: true, force: true });
  }
});

// ---- what a Claude chat is told about files it does not load by itself -------------------

/** A workspace of two repos, each with a .git folder. */
function workspace(): string {
  const root = tmp();
  for (const name of ["api", "web"]) mkdirSync(path.join(root, name, ".git"), { recursive: true });
  return root;
}

function put(root: string, file: string, text = `---\ndescription: d\nalwaysApply: true\n---\nb\n`): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

/** A manager over `folder` whose agents keep the prompt of each send. */
function promptManager(folder: string, worktreeData = data) {
  const store = freshStore();
  store.save({ folder, model: "composer" });
  store.setKey("cursor-key");
  store.save({ provider: "claude", model: "claude-model" });
  const files = createRulesSkills();
  const prompts: string[] = [];
  const worktrees = createWorktreeStore({ userDataDir: worktreeData });
  const customAgents = createCustomAgentStore({ userDataDir: data, userSkillsDir: path.join(data, "user-skills") });
  const manager = createSessionManager({
    store,
    worktrees,
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    index: (root, tools) => buildInstructionIndex(files, root, tools),
    customAgents,
    createAgents: () => ({
      ...fakeAgents("fake", []),
      async beginSend(input) {
        prompts.push(input.prompt);
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  /** The prompt of one first message, in a new chat of `name`. */
  const send = async (name: string, provider: "cursor" | "claude"): Promise<string> => {
    await manager.send(name, "go", provider);
    await settled(() => manager.state(name).state, "ready");
    await manager.reset(name);
    return prompts.at(-1) ?? "";
  };
  return { manager, worktrees, customAgents, files, send };
}

test("a Claude repo chat is told the repo's .cursor files that have no .claude twin, and a Cursor prompt is unchanged", async () => {
  const root = workspace();
  const api = path.join(root, "api");
  put(root, ".cursor/rules/shared.mdc");
  for (const tree of [".cursor", ".claude"]) put(api, `${tree}/skills/both/SKILL.md`);
  put(api, ".cursor/skills/own-skill/SKILL.md");
  put(api, ".cursor/rules/own-rule.mdc");
  put(api, ".cursor/rules/both.mdc");
  put(api, ".claude/rules/both.md", "b\n");
  put(api, "CLAUDE.md", "Claude Code loads this by itself.\n");
  const { manager, files, send } = promptManager(root);
  try {
    const claude = await send("api", "claude");
    assert.ok(claude.includes(path.join(api, ".cursor", "rules", "own-rule.mdc")));
    assert.ok(claude.includes(path.join(api, ".cursor", "skills", "own-skill", "SKILL.md")));
    assert.ok(claude.includes("Rules in this folder's .cursor, which you do not load by yourself."));
    // Claude Code reads the .claude twins and CLAUDE.md of its own folder.
    assert.equal(claude.includes(path.join(api, ".cursor", "rules", "both.mdc")), false);
    assert.equal(claude.includes(path.join(api, ".cursor", "skills", "both")), false);
    assert.equal(claude.includes(path.join(api, ".claude")), false);
    assert.equal(claude.includes("CLAUDE.md"), false);
    const cursor = await send("api", "cursor");
    assert.equal(cursor, buildPrompt("go", null, sharedLines(buildInstructionIndex(files, root, ["cursor"])), "cursor"));
  } finally {
    await manager.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Claude group chat is told each repo's project file, rules, and .cursor skills", async () => {
  const root = workspace();
  const api = path.join(root, "api");
  const web = path.join(root, "web");
  put(api, "CLAUDE.md", "Use tabs.\n");
  put(api, "AGENTS.md", "Not read when there is a CLAUDE.md.\n");
  put(api, ".claude/rules/style.md", "b\n");
  put(api, ".cursor/rules/style.mdc");
  put(api, ".cursor/rules/tests.mdc");
  put(api, ".cursor/skills/api-skill/SKILL.md");
  put(api, ".claude/skills/listed-by-claude/SKILL.md");
  // A common setup: CLAUDE.md is a link to AGENTS.md. The service reads no link, so the real file is named.
  put(web, "AGENTS.md", "Use spaces.\n");
  symlinkSync("AGENTS.md", path.join(web, "CLAUDE.md"));
  const { manager, worktrees, files, send } = promptManager(root);
  try {
    const { name } = await manager.addInPlaceGroup(["api", "web"]);
    const claude = await send(name, "claude");
    assert.ok(claude.includes("The files below were not loaded for you. Before you work in a repo, read its instructions file and its rules, and follow them."));
    assert.ok(claude.includes(`Instructions of api, which apply to all work in api. Read this file first: ${path.join(api, "CLAUDE.md")}`));
    assert.ok(claude.includes(`Instructions of web, which apply to all work in web. Read this file first: ${path.join(web, "AGENTS.md")}`));
    assert.ok(claude.includes(`File: ${path.join(api, ".claude", "rules", "style.md")}`));
    assert.ok(claude.includes(`File: ${path.join(api, ".cursor", "rules", "tests.mdc")}`));
    assert.ok(claude.includes(`File: ${path.join(api, ".cursor", "skills", "api-skill", "SKILL.md")}`));
    assert.equal(claude.includes(path.join(api, ".cursor", "rules", "style.mdc")), false);
    assert.equal(claude.includes("listed-by-claude"), false);
    assert.equal(claude.includes(path.join(api, "AGENTS.md")), false);
    const record = worktrees.get(name);
    assert.ok(record?.members !== undefined);
    const layout = {
      folder: record.path,
      branch: record.branch,
      inPlace: true as const,
      members: record.members.map((member) => ({ name: member.parentName, dir: member.path, base: "" })),
    };
    const cursor = await send(name, "cursor");
    assert.equal(cursor, buildPrompt("go", null, [...groupLines(layout), ...sharedLines(buildInstructionIndex(files, root, ["cursor"]))], "cursor"));
  } finally {
    await manager.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Claude chat over worktree copies is told the files of the copies, not of the checkouts", async () => {
  const root = workspace();
  const userData = tmp();
  const group = path.join(userData, "worktrees", "wt_0badf00d");
  const members = ["api", "web"].map((name) => ({ parentName: name, parentPath: path.join(root, name), base: "main", path: path.join(group, name) }));
  for (const member of members) {
    put(member.path, ".cursor/rules/in-copy.mdc");
    put(member.parentPath, ".cursor/rules/in-checkout.mdc");
  }
  const { manager, worktrees, send } = promptManager(root, userData);
  worktrees.add({ id: "wt_0badf00d", parentName: "api", parentPath: path.join(root, "api"), branch: "feature/x", path: group, members });
  try {
    const claude = await send("wt_0badf00d", "claude");
    for (const member of members) assert.ok(claude.includes(`File: ${path.join(member.path, ".cursor", "rules", "in-copy.mdc")}`), member.parentName);
    assert.equal(claude.includes("in-checkout"), false);
  } finally {
    await manager.shutdown();
    rmSync(root, { recursive: true, force: true });
    rmSync(userData, { recursive: true, force: true });
  }
});

test("a Claude custom agent is told the workspace's .cursor rules, not its skills, and a Cursor prompt is unchanged", async () => {
  const root = workspace();
  put(root, ".cursor/rules/shared.mdc");
  put(root, ".cursor/skills/not-picked/SKILL.md");
  const { manager, customAgents, send } = promptManager(root);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    const { name } = manager.startAgent(agent.id);
    const claude = await send(name, "claude");
    assert.ok(claude.includes(`File: ${path.join(root, ".cursor", "rules", "shared.mdc")}`));
    assert.equal(claude.includes("not-picked"), false);
    const cursor = await send(name, "cursor");
    assert.equal(
      cursor,
      buildAgentPrompt({
        agentName: "Triage",
        prompt: "Find the cause.",
        skills: [],
        referred: [],
        memoryFile: customAgents.ensureMemory(agent.id),
        workspaceRoot: root,
        reviewsDir: null,
        text: "go",
        seed: null,
      }),
    );
  } finally {
    await manager.shutdown();
    rmSync(root, { recursive: true, force: true });
  }
});

test("the Cursor and Claude trees are separate, and each has its own project file", () => {
  const root = tmp();
  try {
    const files = createRulesSkills();
    files.writeRule(root, { name: "style", description: "Cursor style", alwaysApply: false, globs: "src/**/*.ts", body: "Cursor body." });
    files.writeRule(root, { name: "style", description: "", alwaysApply: false, globs: "src/**/*.ts", body: "Claude body." }, false, "claude");
    files.writeRule(root, { name: "brief", description: "", alwaysApply: true, globs: "", body: "Be brief." }, false, "claude");
    files.writeRule(root, { name: "only-cursor", description: "Only here", alwaysApply: true, globs: "", body: "Cursor only." });
    assert.equal(existsSync(path.join(root, ".cursor", "rules", "style.mdc")), true);
    assert.equal(existsSync(path.join(root, ".claude", "rules", "style.md")), true);
    assert.equal(files.readRule(root, "style").body, "Cursor body.");
    assert.equal(files.readRule(root, "style", "claude").body, "Claude body.");
    assert.equal(files.readRule(root, "brief", "claude").alwaysApply, true);
    assert.deepEqual(files.listRules(root, "claude").map((rule) => rule.name).sort(), ["brief", "style"]);
    assert.deepEqual(files.listRules(root).map((rule) => rule.name).sort(), ["only-cursor", "style"]);
    files.writeSkill(root, { name: "release", description: "Write a release note", body: "List the pull requests." }, false, "claude");
    assert.equal(existsSync(path.join(root, ".claude", "skills", "release", "SKILL.md")), true);
    assert.deepEqual(files.listSkills(root), []);
    assert.equal(files.listSkills(root, "claude").length, 1);
    files.writeAgents(root, "Cursor project file");
    files.writeAgents(root, "Claude project file", "claude");
    assert.equal(readFileSync(path.join(root, "AGENTS.md"), "utf8"), "Cursor project file\n");
    assert.equal(readFileSync(path.join(root, "CLAUDE.md"), "utf8"), "Claude project file\n");
    assert.equal(files.readAgents(root, "claude").body, "Claude project file");
    assert.throws(() => files.readRule(root, "../x", "claude"));
    files.deleteRule(root, "brief", "claude");
    assert.deepEqual(files.listRules(root, "claude").map((rule) => rule.name), ["style"]);
    assert.equal(files.listRules(root).length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the instruction index merges the trees, the first tool wins a shared name, and each file path is its own", () => {
  const root = tmp();
  try {
    const files = createRulesSkills();
    files.writeRule(root, { name: "style", description: "Cursor style", alwaysApply: true, globs: "", body: "c" });
    files.writeRule(root, { name: "style", description: "", alwaysApply: true, globs: "", body: "k" }, false, "claude");
    files.writeRule(root, { name: "only-cursor", description: "Only here", alwaysApply: true, globs: "", body: "c" });
    const cursorOnly = buildInstructionIndex(files, root);
    assert.deepEqual(cursorOnly.rules.map((rule) => rule.file).sort(), [
      path.join(root, ".cursor", "rules", "only-cursor.mdc"),
      path.join(root, ".cursor", "rules", "style.mdc"),
    ]);
    const merged = buildInstructionIndex(files, root, ["claude", "cursor"]);
    assert.deepEqual(merged.rules.map((rule) => rule.file).sort(), [
      path.join(root, ".claude", "rules", "style.md"),
      path.join(root, ".cursor", "rules", "only-cursor.mdc"),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the builder prompt names the files of the chosen tool", () => {
  const input = { kind: "rule" as const, repoPath: "/w/api", workspaceRoot: "/w", text: "make a rule", seed: null };
  const cursor = buildBuilderPrompt(input);
  assert.ok(cursor.includes(".cursor/rules/<name>.mdc"));
  assert.ok(cursor.includes("alwaysApply: true or false"));
  assert.equal(cursor.includes(".claude"), false);
  const claude = buildBuilderPrompt({ ...input, tool: "claude" });
  assert.ok(claude.includes(".claude/rules/<name>.md"));
  assert.ok(claude.includes("paths:"));
  assert.ok(claude.includes("CLAUDE.md"));
  assert.equal(claude.includes(".cursor/rules"), false);
  const skill = buildBuilderPrompt({ ...input, kind: "skill", tool: "claude" });
  assert.ok(skill.includes(".claude/skills/<name>/SKILL.md"));
  const file = "/w/api/.claude/rules/style.md";
  assert.ok(buildBuilderPrompt({ ...input, tool: "claude", edit: { name: "style", file } }).includes(file));
});

test("the draft file and chip follow the tool", () => {
  assert.equal(draftFile({ kind: "rule", name: "style" }), ".cursor/rules/style.mdc");
  assert.equal(draftFile({ kind: "rule", name: "style" }, "claude"), ".claude/rules/style.md");
  assert.equal(draftFile({ kind: "skill", name: "" }, "claude"), ".claude/skills/<name>/SKILL.md");
  const open = { kind: "rule" as const, name: "x", description: "d", alwaysApply: false, globs: "", body: "b" };
  assert.equal(draftChip(open), "Agent decides");
  assert.equal(draftChip(open, "claude"), "Always applies");
  assert.equal(draftChip({ ...open, globs: "src/**" }, "claude"), "Matches src/**");
});

test("the first message picks the agent of a chat, and a pinned chat refuses another", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  store.save({ provider: "claude", model: "claude-model" });
  store.save({ provider: "cursor" });
  const seen: string[] = [];
  const { manager } = managerFor(store, seen, []);
  try {
    // Setup says Cursor. The window picked Claude for this new chat.
    const first = await manager.send("api", "hello", "claude");
    assert.equal(first.provider, "claude");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(seen[seen.length - 1], "claude");
    assert.equal(store.readChat(repoPath).provider, "claude");
    // The chat is pinned. A stale window cannot move it, and a send with no choice keeps it.
    await assert.rejects(
      () => manager.send("api", "again", "cursor"),
      (error) => error instanceof SessionError && error.code === "conflict",
    );
    const again = await manager.send("api", "again");
    assert.equal(again.provider, "claude");
    await settled(() => manager.state("api").state, "ready");
    // Reset clears the pin. With no choice, the Setup agent answers.
    await manager.reset("api");
    const third = await manager.send("api", "third");
    assert.equal(third.provider, "cursor");
    await settled(() => manager.state("api").state, "ready");
  } finally {
    await manager.shutdown();
  }
});

test("a chat keeps its own model, null goes back to the default, and a reset clears it", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const used: string[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    createAgents: () => ({
      ...fakeAgents("fake", []),
      async listModels() {
        return [{ id: "composer", label: "Composer" }, { id: "fast", label: "Fast" }];
      },
      async beginSend(input) {
        used.push(input.modelId);
        input.onEvent({ type: "window", tokens: 1_000_000 });
        input.onEvent({ type: "done", stopReason: "end" });
      },
    }),
  });
  const send = async (model?: string | null) => {
    await manager.send("api", "hi", undefined, model);
    await settled(() => manager.state("api").state, "ready");
  };
  try {
    await send();
    await send("fast");
    await send();
    assert.equal(manager.repos().find((row) => row.name === "api")?.model, "fast");
    assert.equal(store.view().model, "composer"); // Setup is not touched
    await send("gone"); // not in the list: the default answers
    await send(null);
    assert.deepEqual(used, ["composer", "fast", "fast", "composer", "composer"]);
    assert.equal(store.readChat(repoPath).model, undefined);
    // The window a run reported is saved with the chat, and a reset forgets it.
    assert.equal(manager.history("api").contextWindow, 1_000_000);
    await send("fast");
    await manager.reset("api");
    assert.equal(store.readChat(repoPath).model, undefined);
    assert.equal(manager.history("api").contextWindow, null);
  } finally {
    await manager.shutdown();
  }
});

test("a send that was stopped while the models were listed does not replace the agent of the next send", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  let dirty = 1;
  let showModels = (): void => undefined;
  const listed = new Promise<void>((resolve) => {
    showModels = resolve;
  });
  const opened: { modelId: string; fresh: boolean }[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    // A rule changed, so the next send opens a new agent.
    files: { seenDirty: () => dirty, clearDirty: () => void (dirty = 0) },
    emit: () => undefined,
    listModels: async () => [],
    createAgents: () => ({
      ...fakeAgents("fake", []),
      async listModels() {
        await listed;
        return [{ id: "composer", label: "Composer" }, { id: "fast", label: "Fast" }];
      },
      async ensure({ modelId, fresh }) {
        opened.push({ modelId, fresh });
        return { agentId: `agent-${opened.length}`, restored: false };
      },
    }),
  });
  try {
    const first = manager.send("api", "one", undefined, "fast");
    await settled(() => manager.state("api").state, "streaming");
    await manager.stop("api");
    await manager.send("api", "two", undefined, null);
    await settled(() => manager.state("api").state, "ready");
    showModels();
    await first;
    assert.deepEqual(opened, [{ modelId: "composer", fresh: true }]);
    assert.equal(store.readChat(repoPath).agentId, "agent-1");
  } finally {
    showModels();
    await manager.shutdown();
  }
});

// ---- what the window is told about a chat that a tool sends into -------------------------

/** A workspace of real git repos with an origin. run_repo and run_group cut their worktrees from the default branch. */
function gitWorkspace(names: string[]): string {
  const root = tmp();
  const folder = path.join(root, "ws");
  mkdirSync(folder);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
  for (const name of names) {
    const origin = path.join(root, `${name}.git`);
    const repo = path.join(folder, name);
    git(root, "init", "--bare", "-b", "main", origin);
    git(root, "init", "-b", "main", repo);
    git(repo, "-c", "user.name=c", "-c", "user.email=c@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "init");
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-u", "origin", "main");
  }
  return folder;
}

/** A manager whose agents open only when the test says so. `told` holds the pin the list showed at each chat.opened. */
function heldManager(folder: string) {
  const store = freshStore();
  store.save({ folder, model: "composer" });
  store.setKey("cursor-key");
  const told: { repo: string; pin: string | undefined }[] = [];
  const held: { open: () => void; fail: (error: Error) => void }[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: (event) => {
      if (event.type !== "chat.opened") return;
      told.push({ repo: event.repo, pin: manager.repos().find((row) => row.name === event.repo)?.provider });
    },
    listModels: async () => [],
    createAgents: () => ({
      ...fakeAgents("cursor", []),
      ensure: () =>
        new Promise((resolve, reject) => {
          held.push({ open: () => resolve({ agentId: "cursor-agent", restored: false }), fail: reject });
        }),
    }),
  });
  return { manager, store, told, held };
}

test("a send by a tool lists its chat once, with its pin, while the agent is still opening", async () => {
  const folder = gitWorkspace(["api", "web"]);
  const { manager, told, held } = heldManager(folder);
  // run_repo, run_repo with a branch, run_group in place, run_group with a branch.
  const sends = [
    () => manager.runRepoChat("api", "go"),
    () => manager.runRepoChat("api", "go", undefined, "feature/one"),
    () => manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], null, "go"),
    () => manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], "feature/both", "go"),
  ];
  try {
    for (const send of sends) {
      told.length = 0;
      const reply = send();
      await settled(() => `${told.length} ${held.length}`, "1 1");
      assert.equal(told[0]?.pin, "cursor");
      held.pop()?.open();
      assert.match(await reply, /hello/);
      assert.equal(told.length, 1);
    }
  } finally {
    await manager.shutdown();
    rmSync(path.dirname(folder), { recursive: true, force: true });
  }
});

test("a send by a tool that fails still lists its chat, once", async () => {
  const { manager, told, held } = heldManager(box.root);
  try {
    // The agent does not open. The chat file has the message and the pin by then.
    const failed = manager.runRepoChat("api", "go");
    await settled(() => String(held.length), "1");
    held.pop()?.fail(new AgentCallError("agent_error", "no agent", false));
    await assert.rejects(() => failed, /no agent/);
    assert.deepEqual(told, [{ repo: "api", pin: "cursor" }]);
    // The session refuses with no key, and the manager refuses before it while the app closes. Neither pins.
    await manager.reset("api");
    await manager.clearKey("cursor");
    told.length = 0;
    await assert.rejects(() => manager.runRepoChat("api", "go"), /Finish setup first/);
    assert.deepEqual(told, [{ repo: "api", pin: undefined }]);
    await manager.shutdown();
    told.length = 0;
    await assert.rejects(() => manager.runRepoChat("api", "go"), /closing/);
    assert.deepEqual(told, [{ repo: "api", pin: undefined }]);
  } finally {
    await manager.shutdown();
  }
});
