// Checks run_command: the policy, saved approvals, the runner, the executor, the tool wiring, the audit log, and the session manager.
// No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/command-check.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { agentOptions, emitMessage, type AgentService, type AgentStreamEvent } from "../src/main/chat/agent-service.ts";
import { createRepoSession } from "../src/main/chat/chat-session.ts";
import { createCommandExecutor } from "../src/main/chat/command-executor.ts";
import { COMMAND_MAX, decide, parseCommand, timeoutMs } from "../src/main/chat/command-policy.ts";
import { commandEnv, createCommandRunner, OUTPUT_MAX, type CommandOutcome, type CommandRunner } from "../src/main/chat/command-runner.ts";
import { buildAgentPrompt } from "../src/main/chat/agent-prompt.ts";
import { customTools, sideCommandTools, type CommandRequest, type Delegates } from "../src/main/chat/custom-tools.ts";
import { buildPrompt, RUN_COMMAND } from "../src/main/chat/prompt.ts";
import { createSessionManager } from "../src/main/chat/session-manager.ts";
import { commandLabel } from "../src/main/chat/tool-summary.ts";
import { AUDIT_SUMMARY_MAX, cleanSummary, createAuditLog, redact, type AuditEntry } from "../src/main/store/audit-log.ts";
import { createCommandRules } from "../src/main/store/command-rules.ts";
import { createSettingsStore, type SecretBox } from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { COMMANDS } from "../src/shared/ipc.ts";
import { QuestionRejected, type AskRequest, type AskUser } from "../src/shared/questions.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Box = { root: string; repo: string; data: string };

function sandbox(): Box {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-command-")));
  const repo = path.join(root, "api");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  writeFileSync(path.join(repo, "marker.txt"), "x");
  return { root, repo, data: path.join(root, "data") };
}

const request = (command: string, extra: Partial<CommandRequest> = {}): CommandRequest => ({
  command,
  why: "test",
  timeoutSeconds: null,
  prompt: true,
  via: "chat",
  ...extra,
});

test("parseCommand accepts one simple command and refuses everything that expands, chains, or redirects", () => {
  assert.deepEqual(parseCommand("git status"), { simple: true, argv: ["git", "status"] });
  assert.deepEqual(parseCommand("  git   log  -n 5 "), { simple: true, argv: ["git", "log", "-n", "5"] });
  assert.deepEqual(parseCommand("rg 'a b' src"), { simple: true, argv: ["rg", "a b", "src"] });
  assert.deepEqual(parseCommand('echo "x; y | z"'), { simple: true, argv: ["echo", "x; y | z"] });
  assert.deepEqual(parseCommand("echo ''"), { simple: true, argv: ["echo", ""] });
  for (const bad of [
    "",
    "   ",
    "ls; rm -rf ~",
    "ls && pwd",
    "ls | wc",
    "ls > out",
    "ls < in",
    "echo $(id)",
    "echo `id`",
    'echo "$HOME"',
    'echo "a\\b"',
    "echo $HOME",
    "ls *.ts",
    "ls ?",
    "echo ~",
    "echo a\nb",
    "echo a\rb",
    "echo 'open",
    "FOO=1 ls #c",
    "ls {a,b}",
    "ls (x)",
    "ls\0",
  ]) {
    assert.deepEqual(parseCommand(bad), { simple: false }, JSON.stringify(bad));
  }
});

test("decide runs the default list, honors the unsafe flags, and offers Always allow only for a simple command", () => {
  for (const ok of ["git status", "git diff --stat", "git log -n 3", "git show HEAD", "git rev-parse HEAD", "gh pr view 12", "gh pr diff 12", "ls -la", "pwd", "rg foo src"]) {
    assert.deepEqual(decide(ok, []), { run: true, via: "listed" }, ok);
  }
  for (const ask of [
    "git diff --output=out.txt",
    "git log --ext-diff",
    "git show --textconv HEAD",
    "git -c core.pager=x status",
    "git push",
    "gh pr merge 12",
    "gh api repos/x/y",
    "rg --pre ./x foo",
    "rg -z foo",
    "rg -iz foo",
    "rg --search-zip foo",
    "/usr/bin/git status",
    "git status; ls",
  ]) {
    assert.equal(decide(ask, []).run, false, ask);
  }
  assert.deepEqual(decide("npm test", []), { run: false, remember: ["npm", "test"] });
  assert.deepEqual(decide("npm test && ls", []), { run: false, remember: null });
});

test("a saved rule matches the exact words only, and a never-remember command ignores a saved rule", () => {
  const saved = [["npm", "test"], ["rm", "-rf", "x"], ["echo", "a b"]];
  assert.deepEqual(decide("npm  test", saved), { run: true, via: "rule" });
  assert.equal(decide("npm test -- -u", saved).run, false);
  assert.equal(decide("echo a b", saved).run, false); // two words, not one
  assert.deepEqual(decide("echo 'a b'", saved), { run: true, via: "rule" });
  assert.deepEqual(decide("rm -rf x", saved), { run: false, remember: null });
  assert.deepEqual(decide("sudo ls", saved), { run: false, remember: null });
  assert.deepEqual(decide("/bin/rm x", []), { run: false, remember: null });
});

test("timeoutMs defaults, clamps, and ignores nonsense", () => {
  assert.equal(timeoutMs(null), 120_000);
  assert.equal(timeoutMs(0), 120_000);
  assert.equal(timeoutMs(-5), 120_000);
  assert.equal(timeoutMs(Number.NaN), 120_000);
  assert.equal(timeoutMs(30), 30_000);
  assert.equal(timeoutMs(99_999), 600_000);
});

test("saved approvals are per repo, exact, capped, private, and a damaged file reads as none", () => {
  const box = sandbox();
  try {
    const rules = createCommandRules({ userDataDir: box.data });
    assert.deepEqual(rules.list("/a"), []);
    assert.equal(rules.add("/a", ["npm", "test"]), true);
    assert.equal(rules.add("/a", ["npm", "test"]), true); // again: still one rule
    assert.deepEqual(rules.list("/a"), [["npm", "test"]]);
    assert.deepEqual(rules.list("/b"), []);
    assert.equal(statSync(path.join(box.data, "command-rules.json")).mode & 0o777, 0o600);
    for (let index = 0; index < 199; index += 1) assert.equal(rules.add("/a", ["echo", String(index)]), true);
    assert.equal(rules.add("/a", ["echo", "over"]), false);
    assert.equal(rules.clear(), true);
    assert.deepEqual(rules.list("/a"), []);
    writeFileSync(path.join(box.data, "command-rules.json"), "{ not json");
    assert.deepEqual(rules.list("/a"), []);
    writeFileSync(path.join(box.data, "command-rules.json"), JSON.stringify({ version: 2, repos: { "/a": [["x"]] } }));
    assert.deepEqual(rules.list("/a"), []);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

const sh = () => createCommandRunner({ shell: "/bin/sh", args: ["-c"] });

test("the runner returns output and the exit code, in the repo folder", async () => {
  const box = sandbox();
  try {
    const runner = sh();
    const ok = await runner.run({ chat: "api", command: "echo hi; echo err 1>&2; pwd", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(ok.exit_code, 0);
    assert.equal(ok.stdout, `hi\n${box.repo}\n`);
    assert.equal(ok.stderr, "err\n");
    assert.equal(ok.timed_out, false);
    const failed = await runner.run({ chat: "api", command: "exit 3", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(failed.exit_code, 3);
    const missing = await runner.run({ chat: "api", command: "ls", cwd: path.join(box.root, "gone"), timeoutMs: 5_000 });
    assert.equal(missing.exit_code, null);
    assert.match(missing.stderr, /ENOENT|gone/);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the runner times out, caps the output, and passes a short environment", async () => {
  const box = sandbox();
  process.env.FLOWFE_CHECK_SECRET = "s3cret";
  try {
    const runner = sh();
    const slow = await runner.run({ chat: "api", command: "sleep 5", cwd: box.repo, timeoutMs: 200 });
    assert.equal(slow.timed_out, true);
    assert.equal(slow.signal, "SIGKILL");
    const big = await runner.run({ chat: "api", command: "yes x | head -c 200000", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(big.truncated, true);
    assert.ok(big.stdout.length < OUTPUT_MAX / 2 + 200);
    assert.match(big.stdout, /characters left out/);
    const env = await runner.run({ chat: "api", command: "printenv FLOWFE_CHECK_SECRET; printenv CI; printenv TERM", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(env.stdout, "1\ndumb\n");
    assert.equal(commandEnv({ HOME: "/h", FLOWFE_CHECK_SECRET: "x" }).FLOWFE_CHECK_SECRET, undefined);
    assert.equal(commandEnv({ HOME: "/h" }).HOME, "/h");
  } finally {
    delete process.env.FLOWFE_CHECK_SECRET;
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("killAll stops the commands of one chat and leaves another alone", async () => {
  const box = sandbox();
  try {
    const runner = sh();
    const mine = runner.run({ chat: "api", command: "sleep 30", cwd: box.repo, timeoutMs: 60_000 });
    const other = runner.run({ chat: "web", command: "sleep 1; echo done", cwd: box.repo, timeoutMs: 60_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    runner.killAll("api");
    const killed = await mine;
    assert.equal(killed.signal, "SIGTERM");
    assert.equal((await other).stdout, "done\n");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

function answering(...answers: Array<{ selected: string[]; other?: string }>): { ask: AskUser; asked: AskRequest[] } {
  const asked: AskRequest[] = [];
  const queue = [...answers];
  return {
    asked,
    ask: async (req) => {
      asked.push(req);
      return JSON.stringify({ run: queue.shift() ?? { selected: ["deny"] } });
    },
  };
}

function executorFor(box: Box, ask: AskUser, entries: AuditEntry[] = [], runner: CommandRunner = sh()) {
  const rules = createCommandRules({ userDataDir: box.data });
  const executor = createCommandExecutor({
    chat: "api",
    cwd: box.repo,
    label: "api",
    ask,
    rules,
    runner,
    audit: { record: (entry) => entries.push(entry) },
  });
  return { executor, rules };
}

test("a listed command runs without a question and comes back as JSON", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering();
    const entries: AuditEntry[] = [];
    const { executor } = executorFor(box, ask, entries);
    const reply = await executor.run(request("ls"));
    assert.equal(reply.isError, false);
    assert.match((JSON.parse(reply.text) as CommandOutcome).stdout, /marker\.txt/);
    assert.equal(asked.length, 0);
    assert.deepEqual(entries.map((entry) => [entry.tool, entry.decision, entry.status]), [["run_command", "listed", "ok"]]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a command that is not listed asks, shows the whole command, and runs once on Allow once", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering({ selected: ["once"] });
    const { executor } = executorFor(box, ask);
    const reply = await executor.run(request("echo one; echo two", { why: "print two lines" }));
    assert.equal(reply.isError, false);
    assert.equal((JSON.parse(reply.text) as CommandOutcome).stdout, "one\ntwo\n");
    const card = asked[0];
    assert.equal(card?.title, "Run a command in api?");
    assert.equal(card?.questions[0]?.prompt, "$ echo one; echo two\n\nWhy: print two lines");
    assert.deepEqual(card?.questions[0]?.options.map((option) => option.id), ["once", "deny"]); // compound: no Always allow
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("Always allow saves the exact words, so the same command runs without a question and a variation asks", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering({ selected: ["always"] }, { selected: ["deny"] });
    const { executor, rules } = executorFor(box, ask);
    assert.equal((await executor.run(request("echo hi"))).isError, false);
    assert.deepEqual(rules.list(box.repo), [["echo", "hi"]]);
    assert.equal((await executor.run(request("echo  hi"))).isError, false); // the same words
    assert.equal(asked.length, 1);
    assert.equal((await executor.run(request("echo hi there"))).isError, true); // a different command asks, and is denied
    assert.equal(asked.length, 2);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a never-remember command is not offered Always allow, and an unlisted one cannot be saved by typing it", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering({ selected: ["always"] });
    const { executor, rules } = executorFor(box, ask);
    const reply = await executor.run(request("rm marker.txt"));
    assert.equal(reply.isError, true); // "always" was not an offered id, so it is a denial
    assert.equal(existsSync(path.join(box.repo, "marker.txt")), true);
    assert.deepEqual(asked[0]?.questions[0]?.options.map((option) => option.id), ["once", "deny"]);
    assert.deepEqual(rules.list(box.repo), []);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("Deny, Skip, and a typed note come back to the agent as an error, and nothing runs", async () => {
  const box = sandbox();
  try {
    const entries: AuditEntry[] = [];
    const { ask } = answering({ selected: ["deny"], other: "use  git status\nplease" });
    const { executor } = executorFor(box, ask, entries);
    const denied = await executor.run(request("touch ran.txt"));
    assert.equal(denied.isError, true);
    assert.match(denied.text, /The user denied this command/);
    assert.match(denied.text, /The user said: use git status please/);
    assert.equal(existsSync(path.join(box.repo, "ran.txt")), false);
    const skipped = await executorFor(box, async () => JSON.stringify({ skipped: true })).executor.run(request("touch ran.txt"));
    assert.equal(skipped.isError, true);
    assert.equal(entries[0]?.decision, "denied");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a side agent runs listed commands and is refused the rest without a question", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering();
    const entries: AuditEntry[] = [];
    const { executor } = executorFor(box, ask, entries);
    const listed = await executor.run(request("git status", { prompt: false, via: "review" }));
    assert.equal(listed.isError, false); // git status may fail in a bare folder: the reply is still a result
    const refused = await executor.run(request("touch ran.txt", { prompt: false, via: "review" }));
    assert.equal(refused.isError, true);
    assert.match(refused.text, /only run listed read-only commands/);
    assert.equal(asked.length, 0);
    assert.equal(existsSync(path.join(box.repo, "ran.txt")), false);
    assert.deepEqual(entries.map((entry) => [entry.side, entry.decision]), [["review", "listed"], ["review", "refused"]]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an empty command, a command over the limit, a busy question, and a cancelled one never run", async () => {
  const box = sandbox();
  try {
    const { executor } = executorFor(box, async () => {
      throw new QuestionRejected("busy", "a question is already open");
    });
    assert.match((await executor.run(request("   "))).text, /Pass the command/);
    const long = await executor.run(request(`echo ${"x".repeat(COMMAND_MAX)}`));
    assert.match(long.text, /Split it into smaller commands/);
    const busy = await executor.run(request("touch ran.txt"));
    assert.equal(busy.isError, true);
    assert.match(busy.text, /already open/);
    const cancelled = await executorFor(box, async () => {
      throw new QuestionRejected("cancelled", "The question was cancelled.");
    }).executor.run(request("touch ran.txt"));
    assert.match(cancelled.text, /cancelled/);
    assert.equal(existsSync(path.join(box.repo, "ran.txt")), false);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("two calls in one turn are asked one after the other", async () => {
  const box = sandbox();
  try {
    let open = 0;
    let most = 0;
    const ask: AskUser = async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 50));
      open -= 1;
      return JSON.stringify({ run: { selected: ["once"] } });
    };
    const { executor } = executorFor(box, ask);
    const replies = await Promise.all([executor.run(request("echo a;")), executor.run(request("echo b;"))]);
    assert.equal(most, 1);
    assert.deepEqual(replies.map((reply) => reply.isError), [false, false]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("halt kills the command a chat started", async () => {
  const box = sandbox();
  try {
    const { executor } = executorFor(box, answering({ selected: ["once"] }).ask);
    const running = executor.run(request("sleep 30; echo late"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    executor.halt();
    const reply = await running;
    assert.equal((JSON.parse(reply.text) as CommandOutcome).signal, "SIGTERM");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("run_command is in a chat's map only when the chat can run one, and the side map holds nothing else", async () => {
  const seen: CommandRequest[] = [];
  const runCommand = async (req: CommandRequest) => {
    seen.push(req);
    return { text: "done", isError: false };
  };
  const ask = (async () => "") as never;
  const runSide = (async () => "") as never;
  assert.equal("run_command" in customTools(ask, runSide, {}), false);
  assert.equal("run_command" in customTools(ask, runSide, { propose() {} }), false);
  assert.equal("run_command" in customTools(ask, runSide, { propose() {}, runCommand }), false); // a builder never gets it
  const tools = customTools(ask, runSide, { runCommand });
  assert.equal("run_command" in tools, true);
  assert.equal(await tools.run_command?.execute({ command: "ls", why: " list   it ", timeout_seconds: 30 }, { toolCallId: "t1" }), "done");
  assert.deepEqual(seen[0], { command: "ls", why: "list it", timeoutSeconds: 30, prompt: true, via: "chat", toolCallId: "t1" });
  const side = sideCommandTools(runCommand, "review");
  assert.deepEqual(Object.keys(side), ["run_command"]);
  await side.run_command?.execute({ command: "ls", why: "" }, {});
  assert.equal(seen[1]?.prompt, false);
  assert.equal(seen[1]?.via, "review");
  assert.deepEqual(sideCommandTools(undefined, "review"), {});
  const failing = customTools(ask, runSide, { runCommand: async () => ({ text: "The user denied this command.", isError: true }) });
  const result = await failing.run_command?.execute({ command: "ls", why: "" }, {});
  assert.equal((result as { isError: boolean }).isError, true);
});

test("the tool line for a run_command call is the command, and only Mango's own tool counts", () => {
  assert.equal(commandLabel("run_command", { command: "git  status", why: "x" }), "$ git status");
  assert.equal(commandLabel("mcp", { providerIdentifier: "custom-user-tools", toolName: "run_command", args: { command: "ls" } }), "$ ls");
  assert.equal(commandLabel("mcp", { serverIdentifier: "custom-user-tools", toolName: "run-command", args: { command: "pwd" } }), "$ pwd");
  assert.equal(commandLabel("mcp", { providerIdentifier: "github", toolName: "run_command", args: { command: "ls" } }), null);
  assert.equal(commandLabel("mcp", { toolName: "run-command", command: "ls" }), null);
  assert.equal(commandLabel("run_command", {}), "Command");
  assert.equal(commandLabel("shell", { command: "ls" }), null);
  assert.equal(commandLabel("run_review", { prompt: "x" }), null);
  const events: AgentStreamEvent[] = [];
  emitMessage(
    {
      type: "tool_call",
      agent_id: "agent",
      run_id: "run",
      call_id: "call",
      name: "mcp",
      status: "running",
      args: { providerIdentifier: "custom-user-tools", toolName: "run_command", args: { command: "ls" } },
    },
    "",
    "/repo",
    (_next, event) => {
      if (event) events.push(event);
    },
  );
  const event = events[0];
  assert.equal(event?.type, "tool");
  if (event?.type !== "tool") return;
  assert.equal(event.summary, "$ ls");
  assert.equal(event.command, true);
});

test("every chat loses the built-in shell, a builder loses the edit tools too, and the prompts tell the agent", async () => {
  const input = { apiKey: "k", modelId: "composer-2", cwd: "/repo", agentId: null, fresh: true, mode: "agent" as const };
  const select = async () => ({}) as never;
  const ask = (async () => "") as never;
  const run = async () => "";
  assert.deepEqual((await agentOptions(input, ask, select, run, {})).disallowedTools, ["shell"]);
  assert.deepEqual((await agentOptions(input, ask, select, run, { runCommand: async () => ({ text: "", isError: false }) })).disallowedTools, ["shell"]);
  assert.deepEqual((await agentOptions(input, ask, select, run, { propose() {} })).disallowedTools, ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"]);
  assert.ok(buildPrompt("hello", null).includes(RUN_COMMAND));
  const agentPrompt = buildAgentPrompt({ agentName: "A", prompt: "", skills: [], memoryFile: "/m", workspaceRoot: "/w", text: "hello", seed: null });
  assert.ok(agentPrompt.includes(RUN_COMMAND));
});

test("the audit log writes private JSON lines, hides secrets, prunes old days, and never throws", () => {
  const box = sandbox();
  try {
    let moment = new Date("2026-12-17T10:00:00Z");
    const log = createAuditLog({ userDataDir: box.data, now: () => moment });
    const dir = path.join(box.data, "audit");
    mkdirSync(dir, { recursive: true, mode: 0o700 }); // the log keeps a folder that already exists as it is
    for (const day of ["2026-10-01", "2026-12-01"]) writeFileSync(path.join(dir, `${day}.jsonl`), "{}\n");
    log.record({ chat: "api", tool: "run_command", summary: "curl -H 'Authorization: Bearer abc123' https://x", status: "ok", decision: "once", exitCode: 0, durationMs: 12 });
    log.record({ chat: "api", tool: "read", summary: "src/a.ts", status: "ok", side: "review" });
    moment = new Date("2026-12-18T10:00:00Z");
    log.record({ chat: "web", tool: "edit", summary: "a.ts", status: "error" });
    assert.deepEqual(readdirSync(dir).sort(), ["2026-12-01.jsonl", "2026-12-17.jsonl", "2026-12-18.jsonl"]);
    assert.equal(statSync(path.join(dir, "2026-12-17.jsonl")).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    const rows = readFileSync(path.join(dir, "2026-12-17.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(rows.length, 2);
    assert.equal(String(rows[0]?.summary).includes("abc123"), false);
    assert.equal(rows[0]?.decision, "once");
    assert.equal(rows[0]?.exitCode, 0);
    assert.equal(rows[1]?.side, "review");
    assert.equal(redact("export API_KEY=sk-live_abcdef123456 && run").includes("abcdef123456"), false);
    assert.equal(redact("GITHUB_TOKEN=abc123xyz npm test"), "GITHUB_TOKEN=[redacted] npm test");
    assert.equal(redact("MY_API_KEY=abc node x"), "MY_API_KEY=[redacted] node x");
    assert.equal(redact("DB_PASSWORD=hunter2 ./run"), "DB_PASSWORD=[redacted] ./run");
    assert.equal(redact("psql postgres://u:pw@host/db"), "psql postgres://[redacted]@host/db");
    assert.equal(redact("Authorization: Basic dXNlcjpwYXNz"), "Authorization=[redacted]");
    assert.equal(redact("git status"), "git status");
    assert.equal(cleanSummary(`  ${"x ".repeat(400)}`).length, 500);
    const long = "a".repeat(10_000);
    const summary = cleanSummary(long);
    assert.ok(summary.length <= AUDIT_SUMMARY_MAX);
    log.record({ chat: "api", tool: "run_command", summary: long, status: "error", decision: "refused" });
    const stored = JSON.parse(readFileSync(path.join(dir, "2026-12-18.jsonl"), "utf8").trim().split("\n").pop() ?? "") as { summary: string };
    assert.equal(stored.summary, summary);
    const blocked = createAuditLog({ userDataDir: path.join(box.data, "audit", "2026-12-17.jsonl") }); // a file where the folder should be
    assert.doesNotThrow(() => blocked.record({ chat: "api", tool: "read", summary: "x", status: "ok" }));
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the two new commands take no input", () => {
  for (const channel of ["flow:audit.open", "flow:commands.clear"] as const) {
    assert.equal(COMMANDS[channel].input.safeParse({}).success, true);
    assert.equal(COMMANDS[channel].input.safeParse({ extra: 1 }).success, false);
    assert.equal(COMMANDS[channel].output.safeParse({}).success, true);
  }
});

function holdingAgents(seen: Delegates[]): (ask: unknown, delegates?: Delegates) => AgentService {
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
      async beginSend() {
        // No done event: the run stays open until Stop.
      },
      async cancel() {},
      async dispose() {},
    };
  };
}

function toolEvent(id: string, name: string, status: "running" | "ok", command = false): Extract<AgentStreamEvent, { type: "tool" }> {
  return { type: "tool", toolCallId: id, name, status, summary: name, ...(command ? { command: true as const } : {}) };
}

test("a chat writes one audit line per call and phase, skips run_command, tags the reviewer, and halts on done, error, and dispose", async () => {
  const box = sandbox();
  const entries: AuditEntry[] = [];
  const halts: string[] = [];
  let script: "tools" | "error" | "hold" = "tools";
  const agents: AgentService = {
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      if (script === "hold") return;
      if (script === "error") {
        input.onEvent({ type: "error", code: "agent_error", message: "boom", retryable: false });
        return;
      }
      input.onEvent(toolEvent("read-1", "read", "running"));
      input.onEvent(toolEvent("read-1", "read", "running"));
      input.onEvent(toolEvent("read-1", "read", "ok"));
      input.onEvent(toolEvent("read-1", "read", "ok"));
      input.onEvent(toolEvent("cmd-1", "run_command", "running", true));
      input.onEvent(toolEvent("cmd-1", "run_command", "ok", true));
      input.onSide({ type: "started", role: "review" });
      input.onSide(toolEvent("grep-1", "grep", "running"));
      input.onSide(toolEvent("grep-1", "grep", "ok"));
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  };
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const session = createRepoSession({
    repoName: "api",
    repoPath: box.repo,
    store,
    agents,
    files: { seenDirty: () => 0, clearDirty: () => {} },
    emit: () => {},
    audit: { record: (entry) => entries.push(entry) },
    halt: () => halts.push("halt"),
  });
  try {
    await session.send("hello");
    assert.deepEqual(
      entries.map((entry) => ({ tool: entry.tool, status: entry.status, side: entry.side ?? null })),
      [
        { tool: "read", status: "running", side: null },
        { tool: "read", status: "ok", side: null },
        { tool: "grep", status: "running", side: "review" },
        { tool: "grep", status: "ok", side: "review" },
      ],
    );
    assert.equal(entries.some((entry) => entry.tool === "run_command"), false);
    assert.deepEqual(halts, ["halt"]);

    script = "error";
    halts.length = 0;
    await session.send("again");
    assert.deepEqual(halts, ["halt"]);

    script = "hold";
    halts.length = 0;
    await session.send("stay");
    assert.deepEqual(halts, []);
    await session.dispose();
    assert.deepEqual(halts, ["halt"]);
  } finally {
    await session.dispose();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a second identical command in the same turn sees Always allow and does not ask again", async () => {
  const box = sandbox();
  try {
    const asked: AskRequest[] = [];
    let release: (value: string) => void = () => {};
    const ask: AskUser = (req) => {
      asked.push(req);
      if (asked.length > 1) return Promise.resolve(JSON.stringify({ run: { selected: ["deny"] } }));
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const { executor, rules } = executorFor(box, ask);
    const first = executor.run(request("echo hi"));
    const second = executor.run(request("echo hi"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(asked.length, 1);
    release(JSON.stringify({ run: { selected: ["always"] } }));
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.isError, false);
    assert.equal(b.isError, false);
    assert.equal(asked.length, 1);
    assert.deepEqual(rules.list(box.repo), [["echo", "hi"]]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a repo chat gets run_command, a builder does not, and Stop kills that chat's commands", async () => {
  const box = sandbox();
  mkdirSync(path.join(box.root, "web", ".git"), { recursive: true });
  const seen: Delegates[] = [];
  const killed: string[] = [];
  const entries: AuditEntry[] = [];
  const runner: CommandRunner = {
    run: async () => ({ exit_code: 0, signal: null, timed_out: false, stdout: "ok", stderr: "", truncated: false }),
    killAll: (chat) => killed.push(chat),
  };
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => 0, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: holdingAgents(seen) as never,
    commands: { rules: createCommandRules({ userDataDir: box.data }), runner },
    audit: { record: (entry) => entries.push(entry), folder: () => box.data },
  });
  try {
    await manager.send("api", "hello");
    const runCommand = seen[0]?.runCommand;
    assert.equal(typeof runCommand, "function");
    const reply = await runCommand?.(request("git status"));
    assert.equal((JSON.parse(reply?.text ?? "{}") as CommandOutcome).stdout, "ok");
    assert.equal(entries.at(-1)?.decision, "listed");
    await manager.stop("api");
    assert.deepEqual(killed, ["api"]);
    const builder = manager.startBuilder("web", "skill");
    await manager.send(builder.name, "make a skill");
    assert.equal(seen.at(-1)?.runCommand, undefined);
    assert.equal(manager.auditFolder(), box.data);
    manager.clearCommandRules();
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("without commands or an audit log the manager refuses the two actions and chats get no command tool", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => 0, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: holdingAgents(seen) as never,
  });
  try {
    await manager.send("api", "hello");
    assert.equal(seen[0]?.runCommand, undefined);
    assert.throws(() => manager.auditFolder(), /not available/);
    assert.throws(() => manager.clearCommandRules(), /not available/);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
