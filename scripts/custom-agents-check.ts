// Checks custom agents: contract, store, prompt, session manager, and sidebar state. No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/custom-agents-check.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentService } from "../src/main/chat/agent/types.ts";
import { buildAgentPrompt } from "../src/main/chat/prompts/agent-prompt.ts";
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import type { Delegates } from "../src/main/chat/tools/types.ts";
import { SessionError } from "../src/main/chat/session/session-error.ts";
import { buildPrompt } from "../src/main/chat/prompts/prompt.ts";
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
import { openCursorFile } from "../src/main/cursor/cursor-open.ts";
import { locateWorkspaceMarkdown } from "../src/main/markdown/read-repo-markdown.ts";
import {
  agentSkills,
  mergeSkills,
  referredSkills,
} from "../src/main/instructions/skill-merge.ts";
import { AgentStoreError, createCustomAgentStore } from "../src/main/store/agent-store.ts";
import { createSettingsStore, type SecretBox } from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { AGENT_MEMORY_MAX, AgentNameSchema, isAgentChatId } from "../src/shared/custom-agents.ts";
import { BUSY_CAP_MESSAGE, COMMANDS, EventSchema, RepoNameSchema, type ChatStateName, type FlowEvent, type RepoListItem, type Settings } from "../src/shared/ipc.ts";
import type { AskUser } from "../src/shared/questions.ts";
import { initialState, reducer, screenOf, sidebarRows, sidebarVisible, workspaceRepos, type AppState } from "../src/renderer/state.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Sandbox = { root: string; data: string; userSkills: string };

function sandbox(): Sandbox {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-")));
  for (const repo of ["api", "web"]) mkdirSync(path.join(root, repo, ".git"), { recursive: true });
  const data = path.join(root, "data");
  const userSkills = path.join(root, "user-skills");
  mkdirSync(userSkills, { recursive: true });
  return { root, data, userSkills };
}

function writeSkill(dir: string, name: string, description: string): void {
  mkdirSync(path.join(dir, name), { recursive: true });
  writeFileSync(path.join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\nSteps for ${name}.\n`);
}

test("agent chat ids and names", () => {
  assert.equal(isAgentChatId("agc_1a2b3c4d"), true);
  assert.equal(isAgentChatId("agt_1a2b3c4d"), false);
  assert.equal(isAgentChatId("agc_1A2B3C4D"), false);
  assert.equal(RepoNameSchema.safeParse("agc_1a2b3c4d").success, true);
  assert.equal(AgentNameSchema.safeParse("   ").success, false);
  assert.equal(AgentNameSchema.safeParse("a\u0007b").success, false);
  assert.equal(AgentNameSchema.parse("  Triage  "), "Triage");
  assert.equal(EventSchema.safeParse({ type: "chat.opened", repo: "agc_1a2b3c4d" }).success, true);
  assert.equal(EventSchema.safeParse({ type: "chat.opened", repo: "../x" }).success, false);
  assert.equal(
    EventSchema.safeParse({ type: "chat.removed", repo: "wt_1a2b3c4d" }).success,
    true,
  );
  assert.equal(
    EventSchema.safeParse({ type: "chat.removed", repo: "api" }).success,
    true,
  );
  assert.equal(
    EventSchema.safeParse({ type: "chat.removed", repo: "../x" }).success,
    false,
  );
});

test("the start command takes only an agent id", () => {
  const input = COMMANDS["flow:customAgents.start"].input;
  assert.equal(input.safeParse({ id: "agt_1a2b3c4d" }).success, true);
  assert.equal(input.safeParse({ id: "../x" }).success, false);
  assert.equal(input.safeParse({ id: "agt_1a2b3c4d", extra: 1 }).success, false);
});

test("the chat and memory commands check their input", () => {
  for (const channel of ["flow:customAgents.closeChat", "flow:customAgents.reopenChat", "flow:customAgents.deleteChat"] as const) {
    const input = COMMANDS[channel].input;
    assert.equal(input.safeParse({ repo: "agc_1a2b3c4d" }).success, true);
    assert.equal(input.safeParse({ repo: "../x" }).success, false);
    assert.equal(input.safeParse({ repo: "agc_1a2b3c4d", extra: 1 }).success, false);
  }
  assert.equal(COMMANDS["flow:customAgents.chats"].input.safeParse({ id: "agt_1a2b3c4d" }).success, true);
  assert.equal(COMMANDS["flow:customAgents.chats"].input.safeParse({ id: "agc_1a2b3c4d" }).success, false);
  const write = COMMANDS["flow:customAgents.memoryWrite"].input;
  assert.equal(write.safeParse({ id: "agt_1a2b3c4d", text: "notes" }).success, true);
  assert.equal(write.safeParse({ id: "agt_1a2b3c4d", text: "x".repeat(AGENT_MEMORY_MAX + 1) }).success, false);
  assert.equal(write.safeParse({ id: "../x", text: "notes" }).success, false);
});

test("agents are saved, renamed, and kept unique by name", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const first = store.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    assert.match(first.id, /^agt_[0-9a-f]{8}$/);
    assert.throws(
      () => store.save({ name: "triage", prompt: "", picks: [] }),
      (error) => error instanceof AgentStoreError && error.code === "conflict",
    );
    const renamed = store.save({ id: first.id, name: "Triage 2", prompt: "x", picks: [] });
    assert.equal(store.list().length, 1);
    assert.equal(store.read(first.id).name, renamed.name);
    assert.throws(
      () => store.save({ id: "agt_00000000", name: "Other", prompt: "", picks: [] }),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("duplicate picks are kept once", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const pick = { source: "user" as const, name: "review" };
    const saved = store.save({ name: "A", prompt: "", picks: [pick, pick] });
    assert.deepEqual(saved.picks, [pick]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent keeps its model, and saving without one clears it", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const saved = store.save({ name: "A", prompt: "", model: "gpt-x", picks: [] });
    assert.equal(store.read(saved.id).model, "gpt-x");
    const cleared = store.save({ id: saved.id, name: "A", prompt: "", picks: [] });
    assert.equal("model" in cleared, false);
    assert.equal(store.read(saved.id).model, undefined);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a corrupt agents file is set aside and treated as empty", () => {
  const box = sandbox();
  try {
    mkdirSync(box.data, { recursive: true });
    writeFileSync(path.join(box.data, "custom-agents.json"), "{not json");
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    assert.deepEqual(store.list(), []);
    assert.ok(readdirSync(box.data).some((file) => file.endsWith(".corrupt")));
    store.save({ name: "After", prompt: "", picks: [] });
    assert.equal(store.list().length, 1);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("private skills are written, listed, read, and deleted, and bad names are refused", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({ name: "A", prompt: "", picks: [] });
    store.writeSkill(agent.id, { name: "triage-flow", description: "Use for triage", body: "1. Look." });
    assert.deepEqual(store.listSkills(agent.id), [{ name: "triage-flow", description: "Use for triage" }]);
    assert.equal(store.readSkill(agent.id, "triage-flow").body.trim(), "1. Look.");
    assert.throws(
      () => store.writeSkill(agent.id, { name: "../evil", description: "x", body: "" }),
      (error) => error instanceof AgentStoreError && error.code === "invalid_input",
    );
    assert.throws(
      () => store.writeSkill(agent.id, { name: "empty", description: "  ", body: "" }),
      (error) => error instanceof AgentStoreError && error.code === "invalid_input",
    );
    store.deleteSkill(agent.id, "triage-flow");
    assert.deepEqual(store.listSkills(agent.id), []);
    store.writeSkill(agent.id, { name: "gone", description: "x", body: "" });
    store.remove(agent.id);
    assert.throws(
      () => store.listSkills(agent.id),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("skills resolve from the agent, the project, and the user, and a missing pick is skipped", () => {
  const box = sandbox();
  try {
    writeSkill(path.join(box.root, ".cursor", "skills"), "proj-skill", "From the project");
    writeSkill(box.userSkills, "my-skill", "From the user");
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({
      name: "A",
      prompt: "",
      picks: [
        { source: "project", name: "proj-skill" },
        { source: "user", name: "my-skill" },
        { source: "user", name: "deleted-skill" },
      ],
    });
    store.writeSkill(agent.id, { name: "own", description: "Own skill", body: "x" });
    const skills = store.resolveSkills(agent, box.root);
    assert.deepEqual(
      skills.map((skill) => [skill.source, skill.name]),
      [
        ["agent", "own"],
        ["project", "proj-skill"],
        ["user", "my-skill"],
      ],
    );
    assert.ok(skills.every((skill) => path.isAbsolute(skill.file)));
    assert.deepEqual(
      store.skillChoices(box.root).map((choice) => [choice.source, choice.name]),
      [
        ["project", "proj-skill"],
        ["user", "my-skill"],
      ],
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("chats are numbered per agent and folder, and follow a rename", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    const one = store.addChat(agent.id, box.root);
    const two = store.addChat(agent.id, box.root);
    const elsewhere = store.addChat(agent.id, path.join(box.root, "other"));
    assert.deepEqual([one.n, two.n, elsewhere.n], [1, 2, 1]);
    assert.deepEqual([store.chatLabel(one), store.chatLabel(two)], ["Triage", "Triage 2"]);
    assert.equal(store.listChats(box.root, "open").length, 2);
    store.save({ id: agent.id, name: "Triager", prompt: "", picks: [] });
    assert.equal(store.chatLabel(two), "Triager 2");
    store.remove(agent.id);
    assert.equal(store.chatLabel(two), "Triage 2");
    store.removeChat(one.id);
    assert.equal(store.getChat(one.id), null);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("closed chats are listed apart, reopened, and numbered without gaps after a delete", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    const one = store.addChat(agent.id, box.root);
    const two = store.addChat(agent.id, box.root);
    assert.equal(one.archived, false);
    assert.ok(!Number.isNaN(Date.parse(one.startedAt)));
    store.setChatClosed(one.id, true);
    assert.deepEqual(
      store.listChats(box.root, "open").map((record) => record.id),
      [two.id],
    );
    assert.deepEqual(
      store.listChats(box.root, "closed").map((record) => record.id),
      [one.id],
    );
    assert.equal(store.listChats(box.root, "all").length, 2);
    assert.equal(store.chatsOf(agent.id).length, 2);
    store.setChatClosed(one.id, false);
    assert.equal(store.listChats(box.root, "closed").length, 0);
    assert.throws(
      () => store.setChatClosed("agc_00000000", true),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
    // Deleting chat 1 must not make the next chat reuse the number 2.
    store.removeChat(one.id);
    assert.equal(store.addChat(agent.id, box.root).n, 3);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the memory file is created empty, saved, size limited, and deleted with the agent", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    assert.equal(store.readMemory(agent.id), "");
    const file = store.ensureMemory(agent.id);
    assert.ok(path.isAbsolute(file));
    assert.equal(readFileSync(file, "utf8"), "");
    store.writeMemory(agent.id, "- retry e2e-web once");
    assert.equal(store.ensureMemory(agent.id), file);
    assert.equal(store.readMemory(agent.id), "- retry e2e-web once");
    assert.throws(
      () => store.writeMemory(agent.id, "x".repeat(AGENT_MEMORY_MAX + 1)),
      (error) => error instanceof AgentStoreError && error.code === "invalid_input",
    );
    assert.equal(store.readMemory(agent.id), "- retry e2e-web once");
    store.remove(agent.id);
    assert.equal(existsSync(file), false);
    assert.throws(
      () => store.readMemory(agent.id),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
    assert.throws(
      () => store.ensureMemory("../evil"),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the settings store keeps an agent chat apart from the default chat and refuses bad ids", () => {
  const box = sandbox();
  try {
    const store = createSettingsStore({ userDataDir: box.data, secrets });
    const chat = store.readChat(box.root);
    const hello = { id: "m1", role: "user" as const, text: "hi", at: "2026-12-16T10:00:00.000Z" };
    store.writeChat(box.root, { ...chat, messages: [hello] }, "agc_1a2b3c4d");
    assert.equal(store.readChat(box.root).messages.length, 0);
    assert.equal(store.readChat(box.root, "agc_1a2b3c4d").messages.length, 1);
    assert.equal(store.hasChatHistory(box.root, "agc_1a2b3c4d"), true);
    assert.equal(store.hasChatHistory(box.root, "agc_ffffffff"), false);
    assert.throws(() => store.writeChat(box.root, chat, "../x"));
    assert.equal(store.readChat(box.root, "../x").messages.length, 0);
    store.deleteChat(box.root, "agc_1a2b3c4d");
    assert.equal(store.hasChatHistory(box.root, "agc_1a2b3c4d"), false);
    store.deleteChat(box.root, "agc_1a2b3c4d"); // already gone: no error
    assert.throws(() => store.deleteChat(box.root, "../x"));
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the agent prompt has the role, skills, shared rules, and the user's text last", () => {
  const text = buildAgentPrompt({
    agentName: "Triage",
    prompt: "Find the cause.",
    skills: [{ source: "agent", name: "flow", description: "Use  for\ntriage", file: "/data/flow/SKILL.md" }],
    memoryFile: "/data/agent-memory/agt_1a2b3c4d.md",
    workspaceRoot: "/work",
    text: "look at the failing job",
    seed: [{ role: "user", text: "earlier" }],
  });
  assert.match(text, /Memory for this agent/);
  assert.match(text, /call run_repo/);
  assert.match(text, /call run_group/);
  assert.match(text, /call remove_group/);
  assert.match(text, /call clear_repo_chat/);
  assert.match(text, /call ask_agent/);
  assert.match(text, /File: \/data\/agent-memory\/agt_1a2b3c4d\.md/);
  assert.ok(text.indexOf("Memory for this agent") < text.indexOf("earlier"));
  assert.match(text, /You are the custom agent "Triage"/);
  assert.match(text, /Find the cause\./);
  assert.match(text, /- flow \(this agent's own skill\): Use for triage\n {2}File: \/data\/flow\/SKILL\.md/);
  assert.ok(text.indexOf("earlier") < text.indexOf("look at the failing job"));
  assert.ok(text.endsWith("look at the failing job"));
  assert.ok(!text.includes("IMPLEMENT"));
  assert.doesNotMatch(
    buildAgentPrompt({
      agentName: "A",
      prompt: "",
      skills: [],
      memoryFile: "/m.md",
      workspaceRoot: "/w",
      text: "x",
      seed: null,
    }),
    /Skills for this agent/,
  );
});

test("an agent prompt says to use only the listed skills, and that an agent with none has none", () => {
  const none = buildAgentPrompt({ agentName: "A", prompt: "", skills: [], memoryFile: "/m.md", workspaceRoot: "/w", text: "go", seed: null });
  assert.match(none, /This agent has no skills\. Do not use any skill/);
  assert.doesNotMatch(none, /Follow a user skill when the project has no skill/);
  const some = buildAgentPrompt({
    agentName: "A",
    prompt: "",
    skills: [{ source: "project", name: "triage", description: "d", file: "/w/.cursor/skills/triage/SKILL.md" }],
    memoryFile: "/m.md",
    workspaceRoot: "/w",
    text: "go",
    seed: null,
  });
  assert.match(some, /Use only the skills listed here/);
});

test("the normal chat prompt still ends with the user's text", () => {
  assert.ok(buildPrompt("hello", null).endsWith("hello"));
});

function fakeAgents(prompts: string[]): (ask: AskUser) => AgentService {
  return () => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      prompts.push(input.prompt);
      // A send stays streaming until done. Finish it so the next send on this chat is accepted.
      input.onEvent({ type: "delta", text: "ok" });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  });
}

function managerFor(box: Sandbox, prompts: string[], providers: string[] = []) {
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({
    userDataDir: box.data,
    userSkillsDir: box.userSkills,
    claudeSkillsDir: path.join(box.root, "claude-user-skills"),
  });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: (ask, _delegates, provider) => {
      providers.push(provider);
      return fakeAgents(prompts)(ask);
    },
    customAgents,
  });
  return { manager, customAgents, store };
}

test("Start adds a row named after the agent, and a second start is numbered", () => {
  const box = sandbox();
  try {
    const { manager, customAgents } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "p", picks: [] });
    const first = manager.startAgent(agent.id);
    const second = manager.startAgent(agent.id);
    assert.deepEqual([first.label, second.label], ["Triage", "Triage 2"]);
    const rows = manager.repos();
    assert.deepEqual(
      rows.filter((row) => row.agent === true).map((row) => row.label),
      ["Triage", "Triage 2"],
    );
    assert.deepEqual(
      rows.filter((row) => row.agent !== true).map((row) => row.name),
      ["api", "web"],
    );
    assert.equal(manager.repoPath(first.name), box.root);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent chat's / menu lists only that agent's skills, and /ship names the file", async () => {
  const box = sandbox();
  const prompts: string[] = [];
  const { manager, customAgents } = managerFor(box, prompts);
  try {
    writeSkill(box.userSkills, "notes", "User notes");
    writeSkill(path.join(box.root, ".cursor", "skills"), "other", "Workspace skill");
    const agent = customAgents.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    customAgents.writeSkill(agent.id, { name: "ship", description: "Ship it", body: "Go." });
    const { name } = manager.startAgent(agent.id);
    assert.deepEqual(manager.skillMenu([name]), [{ name: "ship", description: "Ship it", from: "agent" }]);
    await manager.send(name, "/ship");
    const file = path.join(box.data, "agent-skills", agent.id, "ship", "SKILL.md");
    assert.ok((prompts[0] ?? "").includes(`- /ship: ${file}`));
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a message to an agent chat carries the agent's prompt and skills, and edits apply next time", async () => {
  const box = sandbox();
  const prompts: string[] = [];
  const { manager, customAgents } = managerFor(box, prompts);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    const { name } = manager.startAgent(agent.id);
    await manager.send(name, "first");
    assert.match(prompts[0] ?? "", /Find the cause\./);
    assert.ok((prompts[0] ?? "").endsWith("first"));
    const memory = path.join(box.data, "agent-memory", `${agent.id}.md`);
    assert.ok((prompts[0] ?? "").includes(memory));
    assert.equal(existsSync(memory), true);
    customAgents.save({ id: agent.id, name: "Triage", prompt: "Now be brief.", picks: [] });
    await manager.send(name, "second");
    assert.match(prompts[1] ?? "", /Now be brief\./);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent chat uses the agent's model when it is listed, and the app model otherwise", async () => {
  const box = sandbox();
  const used: string[] = [];
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: () => ({
      prepare() {},
      async listModels() {
        return [{ id: "gpt-x", label: "GPT X" }];
      },
      async ensure() {
        return { agentId: "agent-1", restored: false };
      },
      async beginSend(input) {
        used.push(input.modelId);
        input.onEvent({ type: "delta", text: "ok" });
        input.onEvent({ type: "done", stopReason: "end" });
      },
      async cancel() {},
      async dispose() {},
    }),
    customAgents,
  });
  try {
    const listed = customAgents.save({ name: "Listed", prompt: "", model: "gpt-x", picks: [] });
    const gone = customAgents.save({ name: "Gone", prompt: "", model: "old-model", picks: [] });
    const plain = customAgents.save({ name: "Plain", prompt: "", picks: [] });
    for (const agent of [listed, gone, plain]) {
      await manager.send(manager.startAgent(agent.id).name, "hi");
    }
    assert.deepEqual(used, ["gpt-x", "composer-2", "composer-2"]);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("sending to a deleted agent fails and writes nothing, and the row stays with its old name", async () => {
  const box = sandbox();
  const prompts: string[] = [];
  const { manager, customAgents } = managerFor(box, prompts);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    customAgents.remove(agent.id);
    await assert.rejects(manager.send(name, "hello"), (error) => error instanceof SessionError && error.code === "not_found");
    assert.equal(prompts.length, 0);
    assert.equal(manager.history(name).messages.length, 0);
    assert.equal(manager.repos().find((row) => row.name === name)?.label, "Triage");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("agent chats from another workspace folder are hidden and refused", () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    const other = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-other-")));
    try {
      mkdirSync(path.join(other, "api", ".git"), { recursive: true });
      store.save({ folder: other });
      assert.equal(
        manager.repos().some((row) => row.agent === true),
        false,
      );
      assert.throws(
        () => manager.repoPath(name),
        (error) => error instanceof SessionError && error.code === "not_found",
      );
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

function say(store: ReturnType<typeof createSettingsStore>, root: string, chatId: string, texts: string[]): void {
  const messages = texts.map((text, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? ("user" as const) : ("agent" as const),
    text,
    // Far in the future, so these chats sort before a chat that was only just started.
    at: `2099-12-1${index}T10:00:00.000Z`,
    ...(index % 2 === 0 ? {} : { status: "done" as const }),
  }));
  store.writeChat(root, { agentId: null, messages: messages as never, contextTokens: null, provider: null }, chatId);
}

test("Close chat hides the row and keeps the conversation, and Open brings it back", async () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    say(store, box.root, name, ["look at the failing job", "It is the cache."]);
    await manager.closeAgentChat(name);
    await assert.rejects(
      () => manager.send(name, "again"),
      (error) => error instanceof SessionError && error.code === "conflict" && error.message === "That chat is closed",
    );
    assert.equal(
      manager.repos().some((row) => row.name === name),
      false,
    );
    assert.equal(customAgents.list().length, 1);
    assert.equal(store.hasChatHistory(box.root, name), true);
    assert.equal(manager.history(name).messages.length, 2);
    const reopened = manager.reopenAgentChat(name);
    assert.deepEqual(reopened, { name, label: "Triage" });
    const row = manager.repos().find((item) => item.name === name);
    assert.equal(row?.agent, true);
    assert.equal(row?.hasHistory, true);
    assert.equal(manager.history(name).messages.length, 2);
    await assert.rejects(
      manager.closeAgentChat("api"),
      (error) => error instanceof SessionError && error.code === "invalid_input",
    );
    await assert.rejects(
      manager.closeAgentChat("agc_00000000"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the Past chats list has one summary per chat, newest first, for this agent only", () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const triage = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const other = customAgents.save({ name: "Other", prompt: "", picks: [] });
    const first = manager.startAgent(triage.id);
    const second = manager.startAgent(triage.id);
    manager.startAgent(other.id);
    say(store, box.root, first.name, ["  look at\n the failing   job ", "It is the cache.", "thanks"]);
    const listed = manager.agentChats(triage.id);
    assert.equal(listed.length, 2);
    const withMessages = listed.find((chat) => chat.name === first.name);
    assert.equal(withMessages?.messageCount, 3);
    assert.equal(withMessages?.firstMessage, "look at the failing job");
    assert.equal(withMessages?.closed, false);
    assert.equal(withMessages?.lastAt, "2099-12-12T10:00:00.000Z");
    const empty = listed.find((chat) => chat.name === second.name);
    assert.equal(empty?.messageCount, 0);
    assert.equal(empty?.firstMessage, "");
    assert.equal(empty?.lastAt, null);
    assert.equal(empty?.label, "Triage 2");
    assert.equal(listed[0]?.name, first.name);
    assert.throws(
      () => manager.agentChats("agt_00000000"),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("Delete removes a closed chat for good and refuses a chat that is still in the menu", async () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    say(store, box.root, name, ["hello", "hi"]);
    await assert.rejects(
      () => manager.deleteAgentChat(name),
      (error) => error instanceof SessionError && error.code === "conflict",
    );
    await manager.closeAgentChat(name);
    await manager.deleteAgentChat(name);
    assert.equal(customAgents.getChat(name), null);
    assert.equal(store.hasChatHistory(box.root, name), false);
    assert.equal(manager.agentChats(agent.id).length, 0);
    assert.equal(customAgents.list().length, 1);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("deleting an agent deletes its closed chats and its memory, and keeps chats in the menu", async () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const closed = manager.startAgent(agent.id);
    const open = manager.startAgent(agent.id);
    say(store, box.root, closed.name, ["a", "b"]);
    say(store, box.root, open.name, ["c", "d"]);
    const memory = customAgents.ensureMemory(agent.id);
    await manager.closeAgentChat(closed.name);
    manager.deleteAgent(agent.id);
    assert.equal(customAgents.list().length, 0);
    assert.equal(existsSync(memory), false);
    assert.equal(customAgents.getChat(closed.name), null);
    assert.equal(store.hasChatHistory(box.root, closed.name), false);
    assert.equal(
      manager.repos().some((row) => row.name === open.name),
      true,
    );
    assert.equal(store.hasChatHistory(box.root, open.name), true);
    // The chat that stayed has no agent to come back to, so closing it deletes it.
    await manager.closeAgentChat(open.name);
    assert.equal(customAgents.getChat(open.name), null);
    assert.equal(store.hasChatHistory(box.root, open.name), false);
    assert.throws(
      () => manager.deleteAgent(agent.id),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("run_repo and ask_agent are added only when their callback is given, and they trim the arguments", async () => {
  const ask = () => Promise.resolve("");
  const runSide = () => Promise.resolve("");
  const plain = customTools(ask, runSide, {}, "claude-sonnet-5-5");
  assert.equal("run_repo" in plain, false);
  assert.equal("ask_agent" in plain, false);
  assert.deepEqual(Object.keys(plain).sort(), ["ask_user_question", "run_architect", "run_review"]);

  let seenRepo: { repo: string; prompt: string; branch?: string } | null = null;
  const repoTools = customTools(ask, runSide, {
    runRepo: async (repo, prompt, branch) => {
      seenRepo = branch === undefined ? { repo, prompt } : { repo, prompt, branch };
      return "report";
    },
  }, "claude-sonnet-5-5");
  assert.equal("ask_agent" in repoTools, false);
  const repoTool = repoTools["run_repo"];
  assert.ok(repoTool !== undefined);
  assert.equal(await repoTool.execute({ repo: " api ", prompt: " look " }, {}), "report");
  assert.deepEqual(seenRepo, { repo: "api", prompt: "look" });
  assert.equal(await repoTool.execute({ repo: "api", prompt: "look", branch: " feature/x " }, {}), "report");
  assert.deepEqual(seenRepo, { repo: "api", prompt: "look", branch: "feature/x" });
  assert.equal(typeof (await repoTool.execute({ repo: "", prompt: "x" }, {})), "object");

  let seenAgent: { agent: string; prompt: string } | null = null;
  const agentTools = customTools(ask, runSide, {
    runAgent: async (agent, prompt) => {
      seenAgent = { agent, prompt };
      if (agent === "Gone") throw new Error('No agent is named "Gone". Agents: Triage.');
      return "answer";
    },
  }, "claude-sonnet-5-5");
  assert.equal("run_repo" in agentTools, false);
  const agentTool = agentTools["ask_agent"];
  assert.ok(agentTool !== undefined);
  assert.equal(await agentTool.execute({ agent: " Triage ", prompt: " find it " }, {}), "answer");
  assert.deepEqual(seenAgent, { agent: "Triage", prompt: "find it" });
  assert.equal(typeof (await agentTool.execute({ agent: "Triage", prompt: "  " }, {})), "object");
  // A refusal becomes a tool error that carries the message, so the agent can correct the name.
  const refused = await agentTool.execute({ agent: "Gone", prompt: "x" }, {});
  assert.deepEqual(refused, {
    content: [{ type: "text", text: 'No agent is named "Gone". Agents: Triage.' }],
    isError: true,
  });
});

test("run_group, remove_group and clear_repo_chat are added only when their callback is given, and they trim and check the arguments", async () => {
  const ask = () => Promise.resolve("");
  const runSide = () => Promise.resolve("");
  for (const name of ["run_group", "remove_group", "clear_repo_chat"]) {
    assert.equal(name in customTools(ask, runSide, {}, "claude-sonnet-5-5"), false);
    assert.equal(
      name in customTools(ask, runSide, { runRepo: async () => "" }, "claude-sonnet-5-5"),
      false,
    );
  }
  // A builder is an early return, so it never gets them, even if callbacks are passed.
  const builder = customTools(ask, runSide, {
    propose: () => {},
    runGroup: async () => "",
    removeGroup: async () => "",
    clearRepo: async () => "",
  }, "claude-sonnet-5-5");
  assert.deepEqual(Object.keys(builder).sort(), [
    "ask_user_question",
    "propose_instruction",
  ]);

  let seen: { repos: string[]; branch: string | null; prompt: string } | null = null;
  let removed: string | null = null;
  let cleared: string | null = null;
  const tools = customTools(ask, runSide, {
    runGroup: async (repos, branch, prompt) => {
      seen = { repos, branch, prompt };
      if (branch === "taken")
        throw new Error("api: That branch already exists.");
      return "Group chat wt_1a2b3c4d (api + web · feature/x).\n\nboth done";
    },
    removeGroup: async (group) => {
      removed = group;
      if (group === "wt_00000000")
        throw new Error(
          "run_group did not make that group, so it is not removed.",
        );
      return "removed";
    },
    clearRepo: async (repo) => {
      cleared = repo;
      return "cleared";
    },
  }, "claude-sonnet-5-5");
  const group = tools["run_group"];
  assert.ok(group !== undefined);
  assert.equal(
    await group.execute(
      { repos: [" api ", "web"], branch: " feature/x ", prompt: " fix login " },
      {},
    ),
    "Group chat wt_1a2b3c4d (api + web · feature/x).\n\nboth done",
  );
  assert.deepEqual(seen, {
    repos: ["api", "web"],
    branch: "feature/x",
    prompt: "fix login",
  });

  const missing = {
    content: [
      {
        type: "text",
        text: "Pass repos (the folder names) and prompt.",
      },
    ],
    isError: true,
  };
  assert.equal(
    await group.execute({ repos: ["api", "web"], prompt: " fix login " }, {}),
    "Group chat wt_1a2b3c4d (api + web · feature/x).\n\nboth done",
  );
  assert.deepEqual(seen, { repos: ["api", "web"], branch: null, prompt: "fix login" });
  assert.equal(
    await group.execute({ repos: ["api", "web"], branch: " ", prompt: "y" }, {}),
    "Group chat wt_1a2b3c4d (api + web · feature/x).\n\nboth done",
  );
  assert.deepEqual(seen, { repos: ["api", "web"], branch: null, prompt: "y" });
  assert.deepEqual(
    await group.execute({ repos: [], branch: "x", prompt: "y" }, {}),
    missing,
  );
  assert.deepEqual(
    await group.execute({ repos: ["api", " "], branch: "x", prompt: "y" }, {}),
    missing,
  );
  assert.deepEqual(
    await group.execute({ repos: "api", branch: "x", prompt: "y" }, {}),
    missing,
  );
  assert.deepEqual(
    await group.execute(
      { repos: ["api", "web"], branch: "x", prompt: "  " },
      {},
    ),
    missing,
  );
  // A refusal becomes a tool error that carries the message, so the agent can pick another branch.
  assert.deepEqual(
    await group.execute(
      { repos: ["api", "web"], branch: "taken", prompt: "y" },
      {},
    ),
    {
      content: [{ type: "text", text: "api: That branch already exists." }],
      isError: true,
    },
  );

  const remove = tools["remove_group"];
  assert.ok(remove !== undefined);
  assert.equal(await remove.execute({ group: " wt_1a2b3c4d " }, {}), "removed");
  assert.equal(removed, "wt_1a2b3c4d");
  assert.equal(typeof (await remove.execute({ group: " " }, {})), "object");
  const notMine = await remove.execute({ group: "wt_00000000" }, {});
  assert.deepEqual(notMine, {
    content: [
      {
        type: "text",
        text: "run_group did not make that group, so it is not removed.",
      },
    ],
    isError: true,
  });

  const clear = tools["clear_repo_chat"];
  assert.ok(clear !== undefined);
  assert.equal(await clear.execute({ repo: " api " }, {}), "cleared");
  assert.equal(cleared, "api");
  assert.equal(typeof (await clear.execute({ repo: "" }, {})), "object");
});

test("remove_worktree is absent without its callback, trims worktree, and refuses a user-made worktree", async () => {
  const ask = () => Promise.resolve("");
  const runSide = () => Promise.resolve("");
  assert.equal("remove_worktree" in customTools(ask, runSide, {}, "claude-sonnet-5-5"), false);
  assert.equal("remove_worktree" in customTools(ask, runSide, { runRepo: async () => "" }, "claude-sonnet-5-5"), false);

  let seen: string | null = null;
  const tools = customTools(ask, runSide, {
    removeWorktree: async (worktree) => {
      seen = worktree;
      if (worktree === "wt_00000000") throw new Error("run_repo did not make that worktree, so it is not removed.");
      return "removed";
    },
  }, "claude-sonnet-5-5");
  const remove = tools["remove_worktree"];
  assert.ok(remove !== undefined);
  assert.equal(await remove.execute({ worktree: " wt_1a2b3c4d " }, {}), "removed");
  assert.equal(seen, "wt_1a2b3c4d");
  assert.equal(typeof (await remove.execute({ worktree: " " }, {})), "object");
  assert.deepEqual(await remove.execute({ worktree: "wt_00000000" }, {}), {
    content: [{ type: "text", text: "run_repo did not make that worktree, so it is not removed." }],
    isError: true,
  });
});

function finishingAgents(reply: string): (ask: AskUser) => AgentService {
  return () => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      input.onEvent({ type: "delta", text: reply });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  });
}

test("runRepoChat sends into that repo's chat and returns its reply", async () => {
  const box = sandbox();
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: finishingAgents("the cause is the cache"),
    customAgents,
  });
  try {
    const reply = await manager.runRepoChat("api", "look at the failing job");
    assert.equal(reply, "the cause is the cache");
    const sent = manager.history("api").messages.find((message) => message.role === "user");
    assert.equal(sent?.role === "user" ? sent.text : "", "look at the failing job");
    await assert.rejects(
      () => manager.runRepoChat("nope", "x"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
    await assert.rejects(
      () => manager.runRepoChat("agc_1a2b3c4d", "x"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
    await assert.rejects(
      () => manager.runRepoChat("api", "   "),
      (error) => error instanceof SessionError && error.code === "invalid_input",
    );
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a long repo reply is clipped in the tool result and kept whole in the chat", async () => {
  const box = sandbox();
  const reply = "x".repeat(20_001);
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: finishingAgents(reply),
    customAgents: createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills }),
  });
  try {
    const result = await manager.runRepoChat("web", "go");
    assert.equal(result.startsWith("x".repeat(20_000)), true);
    assert.match(result, /The repo chat has the rest/);
    const full = manager.history("web").messages.find((message) => message.role === "agent");
    assert.equal(full?.role === "agent" ? full.text.length : 0, 20_001);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

// A fake agent whose reply comes from a script. The script gets the whole prompt and the callbacks
// the session manager passed in, so it can call run_repo and ask_agent the way a real agent would.
// A refusal (a thrown SessionError) is turned into the reply text "ERR <message>", so a check can read it.
type Script = (prompt: string, delegates: Delegates) => Promise<string>;

function scriptedAgents(script: Script): (ask: AskUser, delegates?: Delegates) => AgentService {
  return (_ask, delegates = {}) => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      void script(input.prompt, delegates).then(
        (text) => {
          input.onEvent({ type: "delta", text });
          input.onEvent({ type: "done", stopReason: "end" });
        },
        (error: unknown) => {
          input.onEvent({
            type: "delta",
            text: `ERR ${error instanceof Error ? error.message : String(error)}`,
          });
          input.onEvent({ type: "done", stopReason: "end" });
        },
      );
    },
    async cancel() {},
    async dispose() {},
  });
}

function askManager(box: Sandbox, createAgents: (ask: AskUser, delegates?: Delegates) => AgentService, events: FlowEvent[]) {
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
  const worktrees = createWorktreeStore({ userDataDir: box.data });
  const manager = createSessionManager({
    store,
    worktrees,
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: (event) => events.push(event),
    listModels: async () => [],
    createAgents,
    customAgents,
  });
  return { manager, customAgents, store, worktrees };
}

test("ask_agent opens a new chat of the agent on every call and leaves it open", async () => {
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents, store } = askManager(box, scriptedAgents(async () => "the cause is the cache"), events);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    const first = await manager.runAgentChat("api", "triage", "look at the failing job");
    assert.equal(first, "the cause is the cache");
    const second = await manager.runAgentChat("web", "Triage", "and this one");
    assert.equal(second, "the cause is the cache");

    // Two calls, two chats. Neither was closed: both rows are in the menu.
    const chats = customAgents.listChats(box.root, "open").filter((record) => record.agentId === agent.id);
    assert.equal(chats.length, 2);
    assert.equal(customAgents.listChats(box.root, "closed").length, 0);
    const rows = manager.repos().filter((row) => row.agent === true);
    assert.deepEqual(
      rows.map((row) => row.label),
      ["Triage", "Triage 2"],
    );

    // The window is told about each new row, once per call.
    const opened = events.filter((event) => event.type === "chat.opened").map((event) => event.repo);
    assert.deepEqual(
      opened,
      chats.map((record) => record.id),
    );

    // The agent knows who asks. The text of the caller follows.
    const sent = manager.history(chats[0]!.id).messages.find((message) => message.role === "user");
    assert.match(sent?.role === "user" ? sent.text : "", /^Message from the api repo agent\./);
    assert.match(sent?.role === "user" ? sent.text : "", /look at the failing job$/);

    // The user can still close one and bring it back from Past chats.
    await manager.closeAgentChat(chats[0]!.id);
    assert.equal(manager.agentChats(agent.id).filter((chat) => chat.closed).length, 1);
    assert.equal(store.hasChatHistory(box.root, chats[0]!.id), true);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent refuses an unknown agent, an empty message, and a refused send, and leaves no row", async () => {
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents } = askManager(box, scriptedAgents(async () => "ok"), events);
  try {
    customAgents.save({ name: "Triage", prompt: "", picks: [] });
    customAgents.save({ name: "Docs", prompt: "", picks: [] });
    await assert.rejects(
      () => manager.runAgentChat("api", "Nope", "x"),
      (error) =>
        error instanceof SessionError &&
        error.code === "not_found" &&
        /No agent is named "Nope"\. Agents: Triage, Docs\./.test(error.message),
    );
    await assert.rejects(
      () => manager.runAgentChat("api", "Triage", "   "),
      (error) => error instanceof SessionError && error.code === "invalid_input",
    );
    assert.equal(customAgents.listChats(box.root, "all").length, 0);
    assert.equal(
      events.some((event) => event.type === "chat.opened"),
      false,
    );

    // The workspace is shutting down: send refuses, and the record made for the call is dropped again.
    await manager.shutdown();
    await assert.rejects(
      () => manager.runAgentChat("api", "Triage", "x"),
      (error) => error instanceof SessionError && error.code === "not_ready",
    );
    assert.equal(customAgents.listChats(box.root, "all").length, 0);
    // The refused call still tells the window to reload, so a row seen mid-send does not stay.
    const discarded = events.filter((event) => event.type === "chat.opened");
    assert.equal(discarded.length, 1);
    assert.equal(discarded[0] !== undefined && customAgents.getChat(discarded[0].repo), null);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent refuses a call that loops back to an agent that is waiting", async () => {
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      if (prompt.includes("GO_B")) return `got: ${await delegates.runAgent!("B", "GO_A")}`;
      if (prompt.includes("GO_A")) return `got: ${await delegates.runAgent!("A", "GO_B")}`;
      return "leaf";
    }),
    [],
  );
  try {
    customAgents.save({ name: "A", prompt: "", picks: [] });
    customAgents.save({ name: "B", prompt: "", picks: [] });
    // api asks A. A asks B. B asks A, but A is waiting on B, so B's call is refused. B reports that. A reports B.
    const reply = await manager.runAgentChat("api", "A", "GO_B");
    assert.equal(reply, "got: ERR A is already waiting on this call chain.");
    assert.equal(customAgents.listChats(box.root, "open").length, 2);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent refuses a call chain that is more than four chats deep", async () => {
  const box = sandbox();
  const names = ["A", "B", "C", "D", "E"];
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      const step = Number(/GO_(\d)/.exec(prompt)?.[1] ?? "9");
      const next = names[step];
      if (next === undefined) return "leaf";
      return `got: ${await delegates.runAgent!(next, `GO_${step + 1}`)}`;
    }),
    [],
  );
  try {
    for (const name of names) customAgents.save({ name, prompt: "", picks: [] });
    // api (1) -> A (2) -> B (3) -> C (4). C asks D: the chain is already four chats long.
    const reply = await manager.runAgentChat("api", "A", "GO_1");
    assert.equal(reply, "got: got: ERR Agents are nested too deep.");
    assert.equal(customAgents.listChats(box.root, "open").length, 3);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a repo chat gets ask_agent only, and a custom agent chat gets ask_agent, run_repo, run_group, remove_worktree, remove_group and clear_repo_chat", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (_prompt, delegates) => {
      seen.push(delegates);
      return "ok";
    }),
    [],
  );
  try {
    customAgents.save({ name: "Triage", prompt: "", picks: [] });
    await manager.runRepoChat("api", "hello");
    await manager.runAgentChat("api", "Triage", "hello");
    const [repoChat, agentChat] = seen;
    assert.ok(repoChat !== undefined && agentChat !== undefined);
    assert.equal(typeof repoChat.runAgent, "function");
    assert.equal(repoChat.runRepo, undefined);
    assert.equal(typeof agentChat.runAgent, "function");
    assert.equal(typeof agentChat.runRepo, "function");
    for (const key of ["runGroup", "removeWorktree", "removeGroup", "clearRepo"] as const) {
      assert.equal(repoChat[key], undefined);
      assert.equal(typeof agentChat[key], "function");
    }
    const tools = customTools(
      async () => "",
      async () => "",
      agentChat,
      "claude-sonnet-5-5",
    );
    assert.equal("remove_worktree" in tools, true);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the call chain goes through a run_repo call, so a repo cannot ask an agent that is already waiting", async () => {
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      // api asks Triage. Triage runs the web repo (run_repo). web asks Triage again, which is already waiting.
      if (prompt.includes("GO_START")) return `got: ${await delegates.runAgent!("Triage", "GO_WEB")}`;
      if (prompt.includes("GO_WEB")) return `got: ${await delegates.runRepo!("web", "GO_ASK")}`;
      if (prompt.includes("GO_ASK")) return `got: ${await delegates.runAgent!("Triage", "again")}`;
      return "leaf";
    }),
    [],
  );
  try {
    customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const reply = await manager.runRepoChat("api", "GO_START");
    assert.equal(reply, "got: got: ERR Triage is already waiting on this call chain.");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("close is refused while a chat runs", async () => {
  let release = (): void => {};
  let mark = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async () => {
      mark();
      await gate;
      return "done";
    }),
    [],
  );
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    const sent = manager.send(name, "hello");
    await running;
    await assert.rejects(
      () => manager.closeAgentChat(name),
      (error) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message === "Wait for the current message to finish",
    );
    release();
    await sent;
  } finally {
    release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("run_repo refuses a worktree id, an agent chat id, and an unknown repo", async () => {
  const box = sandbox();
  const { manager, customAgents } = askManager(box, scriptedAgents(async () => "nope"), []);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    for (const repo of ["wt_1a2b3c4d", name, "missing"]) {
      await assert.rejects(
        () => manager.runRepoChat(repo, "hello", "api"),
        (error) => error instanceof SessionError && error.code === "not_found",
      );
    }
    assert.equal(manager.history("api").messages.length, 0);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("whenSettled resolves when the run is stopped", async () => {
  let release = (): void => {};
  let mark = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  const box = sandbox();
  const { manager } = askManager(
    box,
    scriptedAgents(async () => {
      mark();
      await gate;
      return "finished";
    }),
    [],
  );
  try {
    const pending = manager.runRepoChat("api", "hold");
    await running;
    await manager.stop("api");
    assert.equal(await pending, "The repo chat was stopped.");
  } finally {
    release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("whenSettled resolves when the session is disposed", async () => {
  let mark = (): void => {};
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  const box = sandbox();
  const { manager } = askManager(
    box,
    scriptedAgents(async () => {
      mark();
      await new Promise<void>(() => {});
      return "finished";
    }),
    [],
  );
  try {
    const pending = manager.runRepoChat("api", "hold");
    await running;
    await manager.shutdown();
    assert.equal(await pending, "The repo chat was stopped.");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a second run_repo on a repo that is already in a call does not drop the first caller", async () => {
  let release = (): void => {};
  let mark = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      if (!prompt.includes("HOLD")) return "leaf";
      mark();
      await gate;
      return `chain: ${await delegates.runAgent!("Keeper", "ping")}`;
    }),
    [],
  );
  try {
    const keeper = customAgents.save({ name: "Keeper", prompt: "", picks: [] });
    const caller = manager.startAgent(keeper.id);
    const pending = manager.runRepoChat("api", "HOLD", caller.name);
    await running;
    await assert.rejects(
      () => manager.runRepoChat("api", "other", "someone-else"),
      (error) => error instanceof SessionError && error.code === "conflict",
    );
    release();
    assert.match(await pending, /already waiting/);
  } finally {
    release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("stopping a caller releases the call chain while the callee keeps running", async () => {
  let release = (): void => {};
  let mark = (): void => {};
  let finish = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  const settled = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let nested = "";
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      if (prompt.includes("GO_B")) return `a: ${await delegates.runAgent!("B", "HOLD")}`;
      if (prompt.includes("HOLD")) {
        mark();
        await gate;
        try {
          nested = await delegates.runAgent!("A", "again");
        } catch (error) {
          nested = `ERR ${error instanceof Error ? error.message : String(error)}`;
        }
        finish();
        return `b: ${nested}`;
      }
      return "leaf";
    }),
    [],
  );
  try {
    customAgents.save({ name: "A", prompt: "", picks: [] });
    customAgents.save({ name: "B", prompt: "", picks: [] });
    const pending = manager.runAgentChat("api", "A", "GO_B");
    await running;
    const caller = customAgents.listChats(box.root, "open").find((record) => record.agentName === "A");
    assert.ok(caller !== undefined);
    await manager.stop(caller.id);
    release();
    assert.match(await pending, /The agent was stopped/);
    await settled;
    assert.equal(nested, "leaf");
    const chatsOfA = customAgents.listChats(box.root, "open").filter((record) => record.agentName === "A");
    assert.equal(chatsOfA.length, 2);
    assert.equal(
      customAgents.listChats(box.root, "open").some((record) => record.agentName === "B"),
      true,
    );
  } finally {
    release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent at seven busy chats is refused and leaves no row", async () => {
  const gates: Array<() => void> = [];
  let mark = (): void => {};
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  let started = 0;
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async () => {
      started += 1;
      if (started === 7) mark();
      await new Promise<void>((resolve) => {
        gates.push(resolve);
      });
      return "done";
    }),
    events,
  );
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) ids.push(manager.startAgent(agent.id).name);
    await Promise.all([manager.send("api", "hold"), manager.send("web", "hold"), ...ids.map((id) => manager.send(id, "hold"))]);
    await running;
    const before = customAgents.listChats(box.root, "all").length;
    await assert.rejects(
      () => manager.runAgentChat("api", "Triage", "one more"),
      (error) => error instanceof SessionError && error.code === "conflict" && error.message === BUSY_CAP_MESSAGE,
    );
    assert.equal(customAgents.listChats(box.root, "all").length, before);
    const opened = events.filter((event) => event.type === "chat.opened");
    assert.equal(opened.length, 1);
    assert.equal(opened[0] !== undefined && customAgents.getChat(opened[0].repo), null);
  } finally {
    for (const release of gates) release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("run_group at seven busy chats is refused before a group is made", async () => {
  const gates: Array<() => void> = [];
  let mark = (): void => {};
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  let started = 0;
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents, worktrees } = askManager(
    box,
    scriptedAgents(async () => {
      started += 1;
      if (started === 7) mark();
      await new Promise<void>((resolve) => {
        gates.push(resolve);
      });
      return "done";
    }),
    events,
  );
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1)
      ids.push(manager.startAgent(agent.id).name);
    await Promise.all([
      manager.send("api", "hold"),
      manager.send("web", "hold"),
      ...ids.map((id) => manager.send(id, "hold")),
    ]);
    await running;

    // A blank task is refused first, then the cap. Neither makes a group.
    await assert.rejects(
      () => manager.runGroupChat(ids[0]!, ["api", "web"], "feature/x", "  "),
      (error) =>
        error instanceof SessionError && error.code === "invalid_input",
    );
    await assert.rejects(
      () =>
        manager.runGroupChat(
          ids[0]!,
          ["api", "web"],
          "feature/x",
          "change both",
        ),
      (error) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message === BUSY_CAP_MESSAGE,
    );
    assert.equal(worktrees.list().length, 0);
    assert.equal(
      events.filter((event) => event.type === "chat.opened").length,
      0,
    );
  } finally {
    for (const release of gates) release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

function seedGit(base: string, name: string): { origin: string; repo: string } {
  const origin = path.join(base, `${name}-origin.git`);
  const repo = path.join(base, name);
  execFileSync("git", ["init", "--bare", "-b", "main", origin], { stdio: "pipe" });
  mkdirSync(repo);
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "agents-check@example.com"]);
  git(repo, ["config", "user.name", "Agents Check"]);
  git(repo, ["remote", "add", "origin", origin]);
  writeFileSync(path.join(repo, "readme.txt"), "one\n");
  git(repo, ["add", "readme.txt"]);
  git(repo, ["commit", "-m", "init"]);
  git(repo, ["push", "-u", "origin", "main"]);
  return { origin, repo };
}

test("run_group without branch starts in place, run_repo with branch makes a worktree, and restart still allows remove_worktree", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-git-")));
  const data = path.join(root, "data");
  const ws = path.join(root, "ws");
  mkdirSync(ws);
  try {
    seedGit(ws, "api");
    seedGit(ws, "web");
    const store = createSettingsStore({ userDataDir: data, secrets });
    store.save({ folder: ws, model: "composer-2" });
    store.setKey("test-key");
    const worktrees = createWorktreeStore({ userDataDir: data });
    const manager = createSessionManager({
      store,
      worktrees,
      files: { seenDirty: () => 0, clearDirty: () => undefined },
      emit: () => undefined,
      listModels: async () => [],
      createAgents: finishingAgents("done"),
    });
    const inPlace = await manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], null, "change both");
    const inPlaceRecord = worktrees.list().find((record) => record.inPlace === true);
    assert.ok(inPlaceRecord !== undefined);
    assert.match(inPlace, /^Multi-repo chat /);
    assert.match(inPlace, /working in the current checkouts/);

    const grouped = await manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], "feature/group", "change both");
    assert.match(grouped, /^Group chat /);

    const repoRun = await manager.runRepoChat("api", "isolate", "agc_1a2b3c4d", "feature/repo");
    const tree = worktrees.list().find((record) => record.members === undefined && record.branch === "feature/repo");
    assert.ok(tree !== undefined);
    assert.equal(tree.fromAgent, true);
    assert.match(repoRun, new RegExp(`^Worktree chat ${tree.id} `));

    const userMade = await manager.addWorktree("api", "feature/user", true, { base: "default" });
    await assert.rejects(
      () => manager.removeWorktreeChat(userMade.name),
      (error: unknown) => error instanceof SessionError && error.code === "not_found",
    );
    await manager.shutdown();

    const again = createSessionManager({
      store,
      worktrees: createWorktreeStore({ userDataDir: data }),
      files: { seenDirty: () => 0, clearDirty: () => undefined },
      emit: () => undefined,
      listModels: async () => [],
      createAgents: finishingAgents("done"),
    });
    const removed = await again.removeWorktreeChat(tree.id);
    assert.match(removed, /feature\/repo/);
    await again.shutdown();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a worktree id resolves through manager.repoPath, and a file inside that checkout is accepted when the extra owner is passed", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-wt-file-")));
  const data = path.join(root, "data");
  const folder = path.join(root, "repo");
  mkdirSync(folder);
  try {
    git(folder, ["init", "-b", "main"]);
    git(folder, ["config", "user.email", "agents-check@example.com"]);
    git(folder, ["config", "user.name", "Agents Check"]);
    writeFileSync(path.join(folder, "readme.txt"), "one\n");
    git(folder, ["add", "readme.txt"]);
    git(folder, ["commit", "-m", "init"]);
    git(folder, ["branch", "feature"]);
    const store = createSettingsStore({ userDataDir: data, secrets });
    store.save({ folder, model: "composer-2" });
    store.setKey("test-key");
    const manager = createSessionManager({
      store,
      worktrees: createWorktreeStore({ userDataDir: data }),
      files: { seenDirty: () => 0, clearDirty: () => undefined },
      emit: () => undefined,
      listModels: async () => [],
      createAgents: finishingAgents("done"),
    });
    const made = await manager.addWorktree(".", "feature", false);
    const checkout = manager.repoPath(made.name);
    writeFileSync(path.join(checkout, "note.ts"), "export {}\n");
    writeFileSync(path.join(checkout, "NOTE.md"), "# Note\n");
    const workspace = manager.workspace();
    assert.equal(workspace.repos.some((entry) => entry.name === made.name), false);
    assert.throws(() => locateWorkspaceMarkdown(workspace, checkout, { path: "NOTE.md" }));
    const owners = { root: workspace.root, repos: [...workspace.repos, ...manager.chatCheckouts(made.name)] };
    assert.deepEqual(locateWorkspaceMarkdown(owners, checkout, { path: "NOTE.md" }), {
      repo: made.name,
      relativePath: "NOTE.md",
    });
    const calls: string[][] = [];
    await openCursorFile(owners, checkout, { path: "note.ts", line: 1 }, {
      exists: () => true,
      start: async (_bin, args) => {
        calls.push(args);
      },
    });
    assert.match(calls[0]?.join(" ") ?? "", /note\.ts:1:1$/);
    await manager.shutdown();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("flow:cursor.openFile and flow:markdown.open resolve an agent chat to the workspace root", async () => {
  const box = sandbox();
  try {
    writeFileSync(path.join(box.root, "api", "note.ts"), "export {}\n");
    writeFileSync(path.join(box.root, "api", "NOTE.md"), "# Note\n");
    const { manager, customAgents } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    assert.equal(isAgentChatId(name), true);
    const workspace = manager.workspace();
    // The same lookup the two commands use: an agc_ id is the workspace root, not a repo folder.
    const root = manager.repoPath(name);
    assert.equal(root, workspace.root);
    const calls: string[][] = [];
    await openCursorFile(workspace, root, { path: "api/note.ts", line: 1 }, {
      exists: () => true,
      start: async (_bin, args) => {
        calls.push(args);
      },
    });
    assert.match(calls[0]?.join(" ") ?? "", /note\.ts:1:1$/);
    assert.deepEqual(locateWorkspaceMarkdown(workspace, root, { path: "api/NOTE.md" }), {
      repo: "api",
      relativePath: "NOTE.md",
    });
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

// Sidebar state. Helpers match scripts/sidebar-check.ts. Settings are set so screenOf can leave "loading".
function repo(name: string, hasHistory: boolean, state: ChatStateName = "ready"): RepoListItem {
  return {
    name,
    label: name,
    worktree: false,
    parent: null,
    state,
    pendingQuestion: state === "awaitingAnswer",
    hasHistory,
  };
}

function app(repos: RepoListItem[], view: AppState["view"], chats: AppState["chats"] = {}): AppState {
  return { ...initialState, booted: true, repos, view, chats };
}

const settings: Settings = {
  folder: "/tmp/ws",
  model: "composer",
  mode: "agent",
  theme: "system",
  keySet: true,
  provider: "cursor",
  keys: { cursor: true, claude: false },
  models: { cursor: "composer", claude: null },
  folderMissing: false,
  setupComplete: true,
};

test("agent rows are pinned in the sidebar and are not repos", () => {
  const triage: RepoListItem = { ...repo("agc_1a2b3c4d", false), label: "Triage", agent: true };
  // The open chat is the agent, so the idle repo with no history is omitted. Close still returns the chat screen.
  const state = { ...app([repo("web", false), triage], { kind: "repo", repo: "agc_1a2b3c4d" }), settings };
  assert.deepEqual(
    sidebarRows(state).map((row) => [row.name, row.agent]),
    [["agc_1a2b3c4d", true]],
  );
  assert.deepEqual(
    workspaceRepos(state.repos).map((row) => row.name),
    ["web"],
  );
  assert.equal(sidebarVisible(state), true);
  const opened = reducer(state, { type: "open-custom-agents" });
  assert.equal(screenOf(opened), "customAgents");
  assert.equal(opened.customAgentsOpen, true);
  assert.equal(opened.instructionsOpen, false);
  assert.equal(opened.jiraOpen, false);
  assert.equal(opened.clickupOpen, false);
  assert.equal(opened.githubPrsOpen, false);
  assert.equal(opened.githubProjectsOpen, false);
  assert.equal(screenOf(reducer(opened, { type: "close-custom-agents" })), "chat");
});

test("an earlier skill layer wins a name, and one layer keeps every file of a name", () => {
  const skill = (name: string, from: string) => ({
    name,
    description: from,
    from,
    files: [`/${from}/${name}`],
  });
  const merged = mergeSkills([
    [skill("ship", "api"), skill("ship", "web")],
    [skill("ship", "workspace"), skill("notes", "yours")],
  ]);
  assert.deepEqual(
    merged.map((item) => [item.name, item.from, item.files]),
    [
      ["notes", "yours", ["/yours/notes"]],
      ["ship", "api, web", ["/api/ship", "/web/ship"]],
    ],
  );
  assert.deepEqual(
    referredSkills(merged, "/ship and /nothing").map((item) => item.name),
    ["ship"],
  );
});

test("an agent's own skill wins over a picked skill of the same name", () => {
  const skills = agentSkills([
    { source: "user", name: "ship", description: "user", file: "/u" },
    { source: "agent", name: "ship", description: "own", file: "/a" },
  ]);
  assert.deepEqual(skills, [
    { name: "ship", description: "own", from: "agent", files: ["/a"] },
  ]);
});

test("the user's own skills are listed with their files", () => {
  const box = sandbox();
  try {
    writeSkill(box.userSkills, "my-skill", "From the user");
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    assert.deepEqual(store.userSkills(), [
      {
        source: "user",
        name: "my-skill",
        description: "From the user",
        file: path.join(box.userSkills, "my-skill", "SKILL.md"),
      },
    ]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});


test("a Claude agent finds its picks in .claude first and in .cursor second, and a Cursor agent never reads .claude", () => {
  const box = sandbox();
  try {
    const claudeSkills = path.join(box.root, "claude-user-skills");
    writeSkill(path.join(box.root, ".cursor", "skills"), "ship", "Cursor project");
    writeSkill(path.join(box.root, ".claude", "skills"), "ship", "Claude project");
    writeSkill(box.userSkills, "notes", "Cursor user");
    writeSkill(claudeSkills, "only-claude", "Claude user");
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
      claudeSkillsDir: claudeSkills,
    });
    const agent = store.save({
      name: "A",
      prompt: "",
      picks: [
        { source: "project", name: "ship" },
        { source: "user", name: "notes" },
        { source: "user", name: "only-claude" },
      ],
    });
    const both = ["claude", "cursor"] as const;
    assert.deepEqual(store.resolveSkills(agent, box.root, both).map((skill) => skill.description), [
      "Claude project",
      "Cursor user",
      "Claude user",
    ]);
    assert.deepEqual(store.resolveSkills(agent, box.root).map((skill) => skill.description), [
      "Cursor project",
      "Cursor user",
    ]);
    assert.deepEqual(store.userSkills(both).map((skill) => skill.name), ["notes", "only-claude"]);
    assert.deepEqual(store.userSkills().map((skill) => skill.name), ["notes"]);
    assert.deepEqual(
      store.skillChoices(box.root, both).map((choice) => [choice.source, choice.name]),
      [["project", "ship"], ["user", "notes"], ["user", "only-claude"]],
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent keeps its provider, and a value this build does not know reads as none without setting the file aside", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const saved = store.save({ name: "A", prompt: "", provider: "claude", picks: [] });
    assert.equal(store.read(saved.id).provider, "claude");
    const cleared = store.save({ id: saved.id, name: "A", prompt: "", picks: [] });
    assert.equal("provider" in cleared, false);
    const file = path.join(box.data, "custom-agents.json");
    const rows = JSON.parse(readFileSync(file, "utf8")) as Array<Record<string, unknown>>;
    writeFileSync(file, JSON.stringify(rows.map((row) => ({ ...row, provider: "gemini" }))));
    assert.equal(store.read(saved.id).provider, undefined);
    assert.deepEqual(readdirSync(box.data).filter((name) => name.endsWith(".corrupt")), []);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent chat answers on its agent's provider, follows Setup when the agent has none, and takes a choice for one chat", async () => {
  const box = sandbox();
  const seen: string[] = [];
  const { manager, customAgents, store } = managerFor(box, [], seen);
  try {
    store.save({ provider: "claude", model: "claude-model" });
    store.save({ provider: "cursor" });
    const onClaude = customAgents.save({ name: "OnClaude", prompt: "", provider: "claude", picks: [] });
    const plain = customAgents.save({ name: "Plain", prompt: "", picks: [] });
    const first = manager.startAgent(onClaude.id).name;
    const second = manager.startAgent(plain.id).name;
    const rows = manager.repos();
    assert.equal(rows.find((row) => row.name === first)?.agentProvider, "claude");
    assert.equal(rows.find((row) => row.name === second)?.agentProvider, undefined);
    assert.equal((await manager.send(first, "hi")).provider, "claude");
    assert.equal((await manager.send(second, "hi")).provider, "cursor");
    // The user picked the other agent for this chat. The custom agent itself stays on Claude.
    const third = manager.startAgent(onClaude.id).name;
    assert.equal((await manager.send(third, "hi", "cursor")).provider, "cursor");
    assert.equal(customAgents.read(onClaude.id).provider, "claude");
    // A started chat keeps its agent when the agent changes, refuses another one, and a reset moves it.
    customAgents.save({ id: onClaude.id, name: "OnClaude", prompt: "", provider: "cursor", picks: [] });
    assert.equal((await manager.send(first, "again")).provider, "claude");
    await assert.rejects(() => manager.send(first, "again", "cursor"), /belongs to Claude Code/);
    await manager.reset(first);
    assert.equal((await manager.send(first, "after reset")).provider, "cursor");
    assert.ok(seen.includes("claude") && seen.includes("cursor"));
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
