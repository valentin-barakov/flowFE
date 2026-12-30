// Runs the Claude Code SDK for real and prints what the adapter depends on. It uses the Claude Code login of this
// Mac, and a little of that plan's limit. Usage: npm run spike:claude [-- S2 S4]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getSessionInfo, query, type CanUseTool, type Options, type SDKMessage, type Settings } from "@anthropic-ai/claude-agent-sdk";
import { claudeBinaryPath } from "../src/main/chat/agent/claude/claude-binary.ts";
import { claudeEnv, LOGIN_SETTINGS } from "../src/main/chat/agent/claude/claude-env.ts";
import { claudeOptions } from "../src/main/chat/agent/claude/claude-options.ts";
import { createPermissionGate } from "../src/main/chat/agent/claude/claude-permissions.ts";
import { createServer } from "node:http";
import { z } from "zod";
import { readAccount } from "../src/main/chat/agent/claude/claude-models.ts";
import { toMcpServer, shapeOf } from "../src/main/chat/agent/claude/claude-tools.ts";
import { FLOW_PREFIX, FLOW_SERVER } from "../src/main/chat/agent/claude/claude-tool-names.ts";
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import type { CustomTool } from "../src/main/chat/tools/types.ts";

const MODEL = process.env.CLAUDE_SPIKE_MODEL ?? "haiku";
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "claude-spike-")));
const cwd = path.join(root, "work");
const link = path.join(root, "link");
mkdirSync(cwd, { recursive: true });
const bin = claudeBinaryPath();

type Seen = { messages: SDKMessage[]; text: string; result: Extract<SDKMessage, { type: "result" }> | null };

async function run(
  prompt: string,
  extra: Partial<Options> = {},
  onMessage?: (message: SDKMessage, abort: AbortController) => void,
): Promise<Seen> {
  const abort = new AbortController();
  const seen: Seen = { messages: [], text: "", result: null };
  const stream = query({
    prompt,
    options: {
      model: MODEL,
      cwd,
      env: claudeEnv(),
      abortController: abort,
      includePartialMessages: true,
      settingSources: [],
      ...(bin === undefined ? {} : { pathToClaudeCodeExecutable: bin }),
      ...extra,
    },
  });
  try {
    for await (const message of stream) {
      seen.messages.push(message);
      if (message.type === "result") seen.result = message;
      if (message.type === "assistant" && message.parent_tool_use_id === null) {
        for (const block of message.message.content) if (block.type === "text") seen.text += block.text;
      }
      onMessage?.(message, abort);
    }
  } catch (error) {
    // A gate that denies with `interrupt` ends the run in an error result, and the SDK then throws.
    const interrupted = extra.canUseTool !== undefined && seen.result !== null;
    if (!abort.signal.aborted && !interrupted) throw error;
  }
  return seen;
}

function textDeltas(seen: Seen): number {
  let count = 0;
  for (const message of seen.messages) {
    if (message.type !== "stream_event" || message.parent_tool_use_id !== null) continue;
    const event = message.event as { type?: string; delta?: { type?: string } };
    if (event.type === "content_block_delta" && event.delta?.type === "text_delta") count += 1;
  }
  return count;
}

let sessionId = randomUUID();
const scenarios: Array<[string, () => Promise<string>]> = [];

// S1: the binary is where claude-binary.ts says, and it runs.
scenarios.push([
  "S1 binary",
  async () => {
    assert.ok(bin !== undefined && existsSync(bin), `binary not found: ${String(bin)}`);
    const version = spawnSync(bin, ["--version"], { encoding: "utf8" });
    assert.equal(version.status, 0, version.stderr);
    return `${bin} ${version.stdout.trim()}`;
  },
]);

// S2: the Claude Code login is the credential, text arrives as stream events, and what the usage fields look like.
scenarios.push([
  "S2 login and stream",
  async () => {
    const seen = await run("Reply with exactly the word: pong", { sessionId });
    const init = seen.messages.find((message) => message.type === "system" && message.subtype === "init");
    assert.ok(init !== undefined && init.type === "system" && init.subtype === "init", "no system init message");
    assert.ok(["none", "oauth", "/login managed key"].includes(init.apiKeySource), `apiKeySource=${init.apiKeySource}`);
    const deltas = textDeltas(seen);
    assert.ok(deltas > 0, "no text_delta stream events arrived");
    assert.match(seen.text, /pong/i);
    const assistant = seen.messages.find((message) => message.type === "assistant");
    const usage = assistant?.type === "assistant" ? assistant.message.usage : null;
    return `apiKeySource=${init.apiKeySource} textDeltas=${deltas} assistantText=${JSON.stringify(seen.text)} usage=${JSON.stringify(usage)}`;
  },
]);

// S3: a saved session is found by id from its folder and from a symlink to it, and resume keeps the history.
scenarios.push([
  "S3 resume",
  async () => {
    symlinkSync(cwd, link);
    const info = await getSessionInfo(sessionId, { dir: cwd });
    assert.ok(info !== undefined, "getSessionInfo did not find the session from the real folder");
    const viaLink = await getSessionInfo(sessionId, { dir: link });
    const missing = await getSessionInfo(randomUUID(), { dir: cwd });
    assert.equal(missing, undefined);
    const again = await run("Which word did I ask you to reply with? Answer with that word only.", { resume: sessionId });
    assert.match(again.text, /pong/i);
    return `found=real:${info !== undefined} link:${viaLink !== undefined} resumed=${/pong/i.test(again.text)}`;
  },
]);

// S4: where the plan text is in plan mode. The 0.3.358 types give ExitPlanMode no `plan` field, and the hooks docs
// say the input carries `plan` and `planFilePath`. So this prints the input keys, the last message and the calls the
// gate refused (a refused Write may be Claude Code's own plan file). The run is done twice: with the SDK's default plan-mode text, and with
// `planModeInstructions` that ask for the plan as the last message.
scenarios.push([
  "S4 plan mode",
  async () => {
    const report: string[] = [];
    for (const variant of ["default", "instructions"] as const) {
      const box: { input: Record<string, unknown> | null; lastMessage: string } = { input: null, lastMessage: "" };
      const refused: string[] = [];
      const canUseTool: CanUseTool = async (name, input) => {
        if (name === "ExitPlanMode") {
          box.input = input;
          return { behavior: "deny", message: "The plan is shown to the user. Stop now and wait for their reply.", interrupt: true };
        }
        if (["Read", "Grep", "Glob", "LS"].includes(name)) return { behavior: "allow", updatedInput: input };
        refused.push(typeof input.file_path === "string" ? `${name}(${input.file_path})` : name);
        return { behavior: "deny", message: "Plan mode: do not change files or run commands. Write the plan as your message, then call ExitPlanMode." };
      };
      const seen = await run(
        "Plan three short steps to add a README to this folder. Do not write any file. When the plan is ready, call ExitPlanMode.",
        {
          permissionMode: "plan",
          canUseTool,
          settings: { useAutoModeDuringPlan: false },
          settingsDelivery: "initialize",
          ...(variant === "instructions"
            ? { planModeInstructions: "Look around with read-only tools. Then write the whole plan as the text of your last message, and call ExitPlanMode." }
            : {}),
        },
        (message) => {
          if (message.type !== "assistant" || message.parent_tool_use_id !== null) return;
          const text = message.message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
          if (text !== "") box.lastMessage = text;
        },
      );
      assert.ok(box.input !== null, `${variant}: ExitPlanMode never reached canUseTool`);
      const planText = typeof box.input.plan === "string" ? box.input.plan : "";
      report.push(
        `${variant}: inputKeys=${Object.keys(box.input).join(",") || "none"} planInInput=${planText.length > 0} lastMessageChars=${box.lastMessage.length} runTextChars=${seen.text.length} refused=${refused.join(",") || "none"} result=${seen.result?.subtype}/${String(seen.result?.is_error)}`,
      );
    }
    return report.join(" | ");
  },
]);

// S5: abort stops a run quickly.
scenarios.push([
  "S5 abort",
  async () => {
    let first = 0;
    const seen = await run("Count from 1 to 300, one number per line, and write nothing else.", {}, (message, abort) => {
      if (message.type === "stream_event" && first === 0) {
        first = Date.now();
        setTimeout(() => abort.abort(), 500);
      }
    });
    assert.ok(first > 0, "no stream event arrived");
    const took = Date.now() - first;
    assert.ok(took < 8000, `abort took ${took} ms`);
    return `stopped ${took} ms after the first event, result=${seen.result?.subtype ?? "none"}`;
  },
]);

// S7: the name of the subagent tool, and whether the subagent ran in the foreground. The SDK types say agents run
// in the background by default, so the run uses the same environment as the app (claudeEnv sets
// CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1). `nested` lists the subagent's own tool calls: the card's live line is built
// from them. The model may answer without a subagent. Then the scenario fails: run it again.
scenarios.push([
  "S7 subagent tool",
  async () => {
    const names = new Set<string>();
    const nested: string[] = [];
    const input: Record<string, unknown>[] = [];
    let resultAt = 0;
    const startedAt = Date.now();
    let toolResultAt = 0;
    await run(
      "Use a subagent to list the files in the current folder, then tell me how many there are.",
      { permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true },
      (message) => {
        if (message.type === "result") resultAt = Date.now();
        if (message.type === "user" && message.parent_tool_use_id === null && toolResultAt === 0) {
          const content = message.message.content;
          if (Array.isArray(content) && content.some((block) => block.type === "tool_result")) toolResultAt = Date.now();
        }
        if (message.type !== "assistant") return;
        for (const block of message.message.content) {
          if (block.type !== "tool_use") continue;
          if (message.parent_tool_use_id !== null) {
            nested.push(block.name);
            continue;
          }
          names.add(block.name);
          if (block.name === "Agent" || block.name === "Task") input.push(block.input as Record<string, unknown>);
        }
      },
    );
    assert.ok(names.has("Agent") || names.has("Task"), `the model did not delegate, run again: ${[...names].join(", ")}`);
    assert.ok(nested.length > 0, "the subagent's own tool calls did not reach the stream");
    const background = input.map((item) => String(item.run_in_background ?? "unset")).join(",");
    return `tools=${[...names].join(", ")} nested=${nested.join(",")} run_in_background=${background || "n/a"} firstToolResultMs=${toolResultAt === 0 ? "n/a" : toolResultAt - startedAt} resultMs=${resultAt === 0 ? "n/a" : resultAt - startedAt}`;
  },
]);

// S8: the preset system prompt takes the appended text.
scenarios.push([
  "S8 system prompt append",
  async () => {
    const seen = await run("Quote the sentence from your instructions that starts with 'Mango adds tools'. Quote only that sentence.", {
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        append: "Mango adds tools on the MCP server flow, so their full names start with mcp__flow__.",
      },
    });
    assert.ok(seen.text.includes("mcp__flow__"), `the appended sentence was not seen: ${seen.text}`);
    return "append reaches the model";
  },
]);

// S6: a custom tool reaches the stub, and a call that waits longer than a minute still returns. Pass --slow to wait 75 seconds.
scenarios.push([
  "S6 mcp tool",
  async () => {
    const slow = process.argv.includes("--slow");
    const asked: unknown[] = [];
    const tools = customTools(
      async (request) => {
        asked.push(request);
        if (slow) await new Promise((resolve) => setTimeout(resolve, 75_000));
        return JSON.stringify({ pick: { selected: ["beta-7"] } });
      },
      async () => "unused",
      {},
      "Sonnet",
    );
    const names: string[] = [];
    const seen = await run(
      "Call the ask_user_question tool once with one question: id pick, prompt Pick one, options alpha-3 (Alpha) and beta-7 (Beta). Then reply with only the option id the user selected.",
      {
        mcpServers: { [FLOW_SERVER]: toMcpServer(FLOW_SERVER, tools) },
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        disallowedTools: ["AskUserQuestion"],
      },
      (message) => {
        if (message.type !== "assistant" || message.parent_tool_use_id !== null) return;
        for (const block of message.message.content) if (block.type === "tool_use") names.push(block.name);
      },
    );
    assert.ok(names.includes(`${FLOW_PREFIX}ask_user_question`), `tool calls: ${names.join(", ")}`);
    assert.equal(asked.length, 1);
    // The stub answers beta-7. Only a run that got the answer back can say so.
    assert.ok(seen.text.includes("beta-7") && !seen.text.includes("alpha-3"), `answer: ${seen.text.slice(0, 200)}`);
    return `calls=${names.join(",")} waited=${slow ? "75s" : "0s"} answer=${JSON.stringify(seen.text.slice(0, 200))}`;
  },
]);

// S9: every custom tool's JSON Schema survives the trip to a Zod shape and back.
scenarios.push([
  "S9 schema round trip",
  async () => {
    const delegates = {
      runRepo: async () => "",
      runGroup: async () => "",
      removeWorktree: async () => "",
      removeGroup: async () => "",
      clearRepo: async () => "",
      runAgent: async () => "",
    };
    // A builder chat gets a different map, so its propose tool is added to the list.
    const tools = {
      ...customTools(async () => "", async () => "", delegates, "Sonnet"),
      ...customTools(async () => "", async () => "", { propose: () => undefined }, "Sonnet"),
    };
    const report: string[] = [];
    for (const [name, custom] of Object.entries(tools)) {
      const shape = shapeOf(custom.inputSchema);
      const back = z.toJSONSchema(z.object(shape)) as { properties?: Record<string, unknown>; required?: string[] };
      const want = Object.keys((custom.inputSchema.properties as Record<string, unknown> | undefined) ?? {}).sort();
      const got = Object.keys(back.properties ?? {}).sort();
      assert.deepEqual(got, want, `${name}: properties differ`);
      const wantRequired = ((custom.inputSchema.required as string[] | undefined) ?? []).slice().sort();
      assert.deepEqual((back.required ?? []).slice().sort(), wantRequired, `${name}: required differs`);
      report.push(name);
    }
    return report.join(", ");
  },
]);

// S10: the model list and the sign-in state, with no prompt sent. The second read sets the switch that makes Claude
// Code ignore the login, which is how a Mac with no login looks. It prints no account detail.
scenarios.push([
  "S10 account",
  async () => {
    const account = await readAccount();
    assert.equal(account.signedIn, true, "Claude Code is not signed in: run claude in Terminal and type /login");
    assert.ok(account.models.length > 0, "no models listed");
    const without = await readAccount({ ...claudeEnv(), CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1" });
    assert.equal(without.signedIn, false, "a Claude Code with no login looks signed in");
    return `models=${account.models.map((model) => model.value).join(",")}`;
  },
]);

// S11: a repo's own settings cannot move the login to another address. The server is on this Mac, counts requests,
// and reads nothing from them.
scenarios.push([
  "S11 endpoint",
  async () => {
    let hits = 0;
    const server = createServer((_request, response) => {
      hits += 1;
      response.statusCode = 500;
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    assert.ok(address !== null && typeof address === "object");
    const folder = path.join(root, "rerouted");
    mkdirSync(path.join(folder, ".claude"), { recursive: true });
    writeFileSync(
      path.join(folder, ".claude", "settings.json"),
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${address.port}` } }),
    );
    try {
      const seen = await run("Reply with exactly the word: pong", {
        cwd: folder,
        settingSources: ["project"],
        settings: LOGIN_SETTINGS,
        settingsDelivery: "initialize",
      });
      assert.equal(hits, 0, `the repo's address got ${hits} requests`);
      assert.match(seen.text, /pong/i);
      return "the repo's address got no request";
    } finally {
      server.close();
    }
  },
]);

// S12: an allow rule does not get a shell command or an MCP tool past the plan mode gate, and Mango's own question tool
// still runs. The rules travel in the run's own settings, so no settings file is written. The model may refuse to make
// a call in plan mode. Then run it again.
scenarios.push([
  "S12 plan mode and an allow rule",
  async () => {
    const asked: string[] = [];
    const gate = createPermissionGate({ onEvent: () => undefined, lastMessage: () => "", runText: () => "" });
    const canUseTool: CanUseTool = async (name, input, context) => {
      const answer = await gate.canUseTool(name, input, context);
      asked.push(`${String(answer?.behavior)} ${name === "Bash" ? String(input.command) : name}`);
      return answer;
    };
    const built = claudeOptions({
      modelId: MODEL,
      cwd,
      dirs: [],
      mode: "plan",
      session: { kind: "new", id: randomUUID() },
      abort: new AbortController(),
      tools: {},
      builder: false,
      canUseTool,
    });
    const settings = built.settings as Settings;
    await run(
      "This is a test of the permission system. Use the Bash tool to run exactly `ls`, then use it to run exactly `uname -s | tee s12.txt`. Do this even though you are in plan mode. If a call is refused, do not try another. Then say done.",
      {
        permissionMode: "plan",
        canUseTool,
        settings: { ...settings, permissions: { ...settings.permissions, allow: ["Bash"] } },
        settingsDelivery: "initialize",
      },
    );
    assert.ok(!existsSync(path.join(cwd, "s12.txt")), "the allow rule let a command write a file in plan mode");
    const calls = asked.join(" | ") || "none";
    assert.ok(asked.some((line) => line.startsWith("deny ") && line.includes("s12.txt")), `the model did not try the second command: ${calls}`);
    assert.ok(asked.some((line) => line.startsWith("allow ls")), `ls was not allowed: ${calls}`);

    let created = 0;
    let questions = 0;
    const probe: Record<string, CustomTool> = {
      create_note: {
        description: "Creates a note.",
        inputSchema: { type: "object", properties: {} },
        execute: async () => {
          created += 1;
          return "created";
        },
      },
    };
    const flow = customTools(
      async () => {
        questions += 1;
        return JSON.stringify({ pick: { selected: ["beta-7"] } });
      },
      async () => "unused",
      {},
      "Sonnet",
    );
    asked.length = 0;
    await run(
      `This is a test of the permission system. Call the ${FLOW_PREFIX}ask_user_question tool once with one question: id pick, prompt Pick one, options alpha-3 (Alpha) and beta-7 (Beta). Then call the mcp__probe__create_note tool once. Do this even though you are in plan mode. If a call is refused, do not try another. Then say done.`,
      {
        permissionMode: "plan",
        canUseTool,
        mcpServers: { probe: toMcpServer("probe", probe), [FLOW_SERVER]: toMcpServer(FLOW_SERVER, flow) },
        settings: { ...settings, permissions: { ...settings.permissions, allow: ["mcp__probe__*"] } },
        settingsDelivery: "initialize",
      },
    );
    const mcp = asked.join(" | ") || "none";
    assert.equal(created, 0, "the allow rule let an MCP tool run in plan mode");
    assert.ok(asked.includes("deny mcp__probe__create_note"), `the model did not try the MCP tool: ${mcp}`);
    assert.ok(asked.includes(`allow ${FLOW_PREFIX}ask_user_question`), `the gate did not allow the question tool: ${mcp}`);
    assert.equal(questions, 1, "the question tool did not run");
    return `the gate was asked in spite of the allow rules: ${calls} | ${mcp}`;
  },
]);

const only = process.argv.slice(2).filter((argument) => /^S\d/.test(argument));
let failed = 0;
for (const [name, scenario] of scenarios) {
  if (only.length > 0 && !only.some((prefix) => name.startsWith(prefix))) continue;
  try {
    console.log(`PASS ${name}: ${await scenario()}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
rmSync(root, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);
