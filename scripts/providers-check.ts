// Checks the provider plumbing with a fake provider. No Electron, no SDK call, no network.
//   npm run check:providers
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import {
  createProviderRegistry,
  createUnavailableAgentService,
} from "../src/main/chat/agent/registry.ts";
import { AgentCallError } from "../src/main/chat/agent/errors.ts";
import type { AgentHooks, AgentService } from "../src/main/chat/agent/types.ts";
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
import { buildAgentPrompt } from "../src/main/chat/prompts/agent-prompt.ts";
import { buildPrompt, linesFor } from "../src/main/chat/prompts/prompt.ts";
import { SessionError } from "../src/main/chat/session/session-error.ts";
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import { SONNET_MODEL } from "../src/main/chat/agent/cursor/cursor-options.ts";
import { buildInstructionIndex } from "../src/main/instructions/instruction-index.ts";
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

test("an unknown or unavailable provider in settings.json reads as Cursor and the file is kept", () => {
  const store = freshStore();
  writeFileSync(
    path.join(data, "settings.json"),
    JSON.stringify({
      folder: null,
      model: "composer",
      provider: "gpt",
      theme: "dark",
    }),
  );
  assert.equal(store.view().provider, "cursor");
  assert.equal(store.view().theme, "dark");
  assert.equal(
    readdirSync(data).some((name) => name.endsWith(".corrupt")),
    false,
  );
  assert.equal(PROVIDERS.claude.available, false);
  writeFileSync(
    path.join(data, "settings.json"),
    JSON.stringify({
      folder: null,
      model: "composer",
      claudeModel: "m",
      provider: "claude",
      theme: "dark",
    }),
  );
  assert.equal(store.view().provider, "cursor");
  assert.equal(store.view().model, "composer");
  assert.equal(store.view().models.claude, "m");
});

test("each provider has its own key slot", () => {
  const store = freshStore();
  store.setKey("cursor-key");
  store.setKey("anthropic-key", "claude");
  assert.equal(store.readKey("cursor"), "cursor-key");
  assert.equal(store.readKey("claude"), "anthropic-key");
  assert.deepEqual(store.view().keys, { cursor: true, claude: true });
  assert.equal(existsSync(path.join(data, "secrets.bin")), true);
  assert.equal(existsSync(path.join(data, "anthropic.bin")), true);
  store.clearKey("claude");
  assert.equal(store.readKey("claude"), null);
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

test("the Cursor prompt is the old prompt, and a provider with no lines gets the Cursor lines", () => {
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
  assert.deepEqual(linesFor("claude"), linesFor("cursor"));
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

  const builtIn = createProviderRegistry();
  const unavailable = unavailableProviderMessage("claude");
  await assert.rejects(
    () =>
      builtIn.create("claude", hooks).ensure({
        apiKey: "k",
        modelId: "m",
        cwd: "/",
        agentId: null,
        fresh: false,
        mode: "agent",
      }),
    (error) =>
      error instanceof AgentCallError &&
      error.code === "agent_error" &&
      error.message === unavailable &&
      error.retryable === false,
  );
  await assert.rejects(
    () => builtIn.listModels("claude", "k"),
    (error) =>
      error instanceof AgentCallError &&
      error.code === "agent_error" &&
      error.message === unavailable &&
      error.retryable === false,
  );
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
    store.setKey("anthropic-key", "claude");
    store.save({ provider: "claude", model: "claude-model" });
    store.save({ provider: "cursor" });
    store.writeChat(repoPath, {
      agentId: "claude-agent",
      messages: [],
      contextTokens: null,
      provider: "claude",
    });
    await assert.rejects(
      () => manager.send("api", "again"),
      (error) =>
        error instanceof SessionError &&
        error.message === unavailableProviderMessage("claude"),
    );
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

test("a chat pinned to claude answers that Claude Code is not available", async () => {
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
    await manager.shutdown();
  }
});

test("Setup cannot select a provider that is not in this build", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  const { manager } = managerFor(store, [], []);
  try {
    await assert.rejects(
      () => manager.save({ provider: "claude" }),
      (error) =>
        error instanceof SessionError &&
        error.code === "not_ready" &&
        error.message === "Claude Code is not available in this build yet",
    );
    assert.equal(manager.view().provider, "cursor");
    await manager.setKey("anthropic-key", "claude");
    assert.deepEqual(manager.view().keys, { cursor: false, claude: true });
    await manager.clearKey("claude");
  } finally {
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

