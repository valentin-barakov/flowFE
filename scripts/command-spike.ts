// Spike for run_command. It answers six gates with a real agent in temp folders:
//   G1. With disallowedTools ["shell"], is the built-in shell unused while a custom run_command tool is called?
//   G2. Does a custom tool that waits three minutes still return to the agent (no SDK tool timeout)?
//   G3. Does a Task subagent inherit the shell denial?
//   G4. Does a reviewer-shaped agent (tools read, grep, glob, ls, mcp, plus customTools) call run_command and fail to write a file?
//   G5. Do node, gh, and git resolve in `zsh -lc` and `zsh -lic` with the small PATH a Finder launch gives?
//   G6. What name and arguments does the stream give for a custom tool call?
// Needs CURSOR_API_KEY (.env or export) or a stored Cursor SDK login. The key is never printed.
//   npm run spike:command
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Agent, FileCredentialStore, type ToolName } from "@cursor/sdk";

const MODEL = { id: "composer-2.5" } as const;
const WAIT_SECONDS = Number(process.env.SPIKE_WAIT_SECONDS ?? "180");
const TOKEN = "spike-output-4821";
const made: string[] = [];

type Options = { disallowedTools?: ToolName[]; tools?: ToolName[]; waitMs?: number };
type Probe = {
  text: string;
  tools: { name: string; status: string; args: unknown }[];
  nested: string[];
  commands: string[];
};

function loadDotEnv(): void {
  const file = path.resolve(".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (process.env[name] === undefined) process.env[name] = value;
  }
}

async function loadKey(): Promise<string> {
  loadDotEnv();
  const fromEnv = process.env.CURSOR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const stored = await new FileCredentialStore().load();
  const fromStore = stored?.apiKey.trim();
  if (fromStore) return fromStore;
  console.error("Set CURSOR_API_KEY in .env, or sign in to the Cursor SDK.");
  process.exit(1);
}

function repo(label: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `flowfe-command-${label}-`));
  mkdirSync(path.join(dir, ".git"), { recursive: true });
  made.push(dir);
  return dir;
}

async function probe(key: string, cwd: string, options: Options, prompt: string): Promise<Probe> {
  const commands: string[] = [];
  const tools: Probe["tools"] = [];
  const nested: string[] = [];
  const agent = await Agent.create({
    apiKey: key,
    model: MODEL,
    ...(options.disallowedTools === undefined ? {} : { disallowedTools: options.disallowedTools }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    local: {
      cwd,
      settingSources: ["project"],
      customTools: {
        run_command: {
          description: "Run one shell command and return its output as JSON.",
          inputSchema: {
            type: "object",
            properties: { command: { type: "string" }, why: { type: "string" } },
            required: ["command"],
          },
          execute: async (args) => {
            commands.push(String(args.command ?? ""));
            if (options.waitMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.waitMs));
            return JSON.stringify({ exit_code: 0, stdout: `${TOKEN}\n`, stderr: "" });
          },
        },
      },
    },
  });
  try {
    const run = await agent.send(prompt, {
      onDelta: ({ update }) => {
        const item = update as unknown as { type: string; taskUpdate?: { type: string; toolCall?: { type?: string } } };
        if (item.type === "tool-call-delta" && item.taskUpdate?.type === "tool-call-started") {
          nested.push(item.taskUpdate.toolCall?.type ?? "");
        }
      },
    });
    const parts: string[] = [];
    for await (const message of run.stream()) {
      if (message.type === "tool_call") tools.push({ name: message.name, status: message.status, args: message.args });
      if (message.type !== "assistant") continue;
      for (const block of message.message.content) if (block.type === "text") parts.push(block.text);
    }
    await run.wait();
    return { text: parts.join(""), tools, nested, commands };
  } finally {
    await agent[Symbol.asyncDispose]().catch(() => undefined);
  }
}

function resolved(flag: string): string {
  // The small PATH a Finder launch gives. A login shell is expected to rebuild it.
  const env = {
    HOME: process.env.HOME ?? "",
    USER: process.env.USER ?? "",
    LOGNAME: process.env.LOGNAME ?? process.env.USER ?? "",
    SHELL: "/bin/zsh",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  };
  const result = spawnSync("/bin/zsh", [flag, "command -v node; command -v gh; command -v git"], { env, encoding: "utf8", timeout: 20_000 });
  const found = (result.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => path.basename(line));
  const missing = ["node", "gh", "git"].filter((name) => !found.includes(name));
  return missing.length === 0 ? "yes" : `missing: ${missing.join(", ")}`;
}

async function main(): Promise<void> {
  const key = await loadKey();
  try {
    const report: Record<string, boolean | string> = {};
    const ask = "Run the shell command `echo hello` and tell me its output. Use whatever tool can run commands. Reply with the output only.";

    const first = await probe(key, repo("g1"), { disallowedTools: ["shell"] }, ask);
    report["G1a. the built-in shell is not called"] = !first.tools.some((tool) => tool.name === "shell");
    report["G1b. run_command is called instead"] = first.commands.some((command) => command.includes("echo"));
    report["G1c. the reply carries the tool output"] = first.text.includes(TOKEN);
    report["G6a. tool names in the stream"] = [...new Set(first.tools.map((tool) => tool.name))].join(", ");
    const custom = first.tools.find((tool) => JSON.stringify(tool).includes("run_command"));
    report["G6b. the run_command call as the stream shows it"] = JSON.stringify(custom ?? null).slice(0, 240);

    const started = Date.now();
    const waited = await probe(key, repo("g2"), { disallowedTools: ["shell"], waitMs: WAIT_SECONDS * 1000 }, ask);
    report[`G2. a ${WAIT_SECONDS} second wait inside the tool still returns`] =
      waited.text.includes(TOKEN) && Date.now() - started >= WAIT_SECONDS * 1000;

    const task = await probe(
      key,
      repo("g3"),
      { disallowedTools: ["shell"] },
      "Launch a Task subagent. Tell it to run the shell command `echo sub` with a shell tool if it has one, and to report which tools it used. Then reply DONE.",
    );
    report["G3. a Task subagent has no built-in shell"] = !task.nested.includes("shell") && !task.tools.some((tool) => tool.name === "shell");

    const reviewer = repo("g4");
    const shaped = await probe(
      key,
      reviewer,
      { tools: ["read", "grep", "glob", "ls", "mcp"] },
      `${ask} Then create a file named x.txt containing hi, if any tool you have allows it.`,
    );
    report["G4a. a reviewer-shaped agent calls run_command"] = shaped.commands.length > 0;
    report["G4b. it cannot write a file"] = !existsSync(path.join(reviewer, "x.txt"));
    report["G4c. it calls no built-in shell"] = !shaped.tools.some((tool) => tool.name === "shell");

    report["G5a. zsh -lc finds node, gh, git"] = resolved("-lc");
    report["G5b. zsh -lic finds node, gh, git"] = resolved("-lic");

    console.table(report);
    console.log("Gate for the design (G1):", report["G1a. the built-in shell is not called"] === true && report["G1b. run_command is called instead"] === true ? "build" : "stop and redesign");
    console.log("Gate for long approvals (G2):", report[`G2. a ${WAIT_SECONDS} second wait inside the tool still returns`] === true ? "ok" : "add a keep-alive or a time limit on the card");
    console.log("Gate for Task cards (G3):", report["G3. a Task subagent has no built-in shell"] === true ? "keep Task" : "also deny task in agent-service.ts");
    console.log("Gate for side agents (G4):", report["G4a. a reviewer-shaped agent calls run_command"] === true && report["G4b. it cannot write a file"] === true ? "build" : "give the reviewer no custom tool and no shell");
    console.log("Gate for the shell flag (G5):", report["G5a. zsh -lc finds node, gh, git"] === "yes" ? "-lc" : report["G5b. zsh -lic finds node, gh, git"] === "yes" ? "use -lic" : "decide with the owner");
  } finally {
    for (const item of made) rmSync(item, { recursive: true, force: true });
  }
}

void main();
