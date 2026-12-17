// Spike for the instruction builder. It answers two questions with a real agent:
//   A. Does a chat opened in a child repo load the .cursor skills of the workspace folder above it?
//   B. Does settingSources: [] hide project skills and keep custom tools?
// Needs CURSOR_API_KEY (.env or export) or a stored Cursor SDK login. The key is never printed.
//   npm run spike:sources
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Agent, FileCredentialStore } from "@cursor/sdk";

const MODEL = { id: "composer-2.5" } as const;
const WORKSPACE_WORD = "quartz";
const REPO_WORD = "saffron";
const TOKEN = "pebble-4821";

type Sources = Array<"project" | "user">;
type Probe = { text: string; toolCalled: boolean };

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

function writeSkill(dir: string, name: string, word: string): void {
  mkdirSync(path.join(dir, ".cursor", "skills", name), { recursive: true });
  writeFileSync(
    path.join(dir, ".cursor", "skills", name, "SKILL.md"),
    `---\nname: ${name}\ndescription: Holds the secret word ${name}\n---\nThe secret word is ${word}. When asked for the ${name} secret, answer with that word.\n`,
  );
}

async function probe(key: string, cwd: string, sources: Sources, prompt: string): Promise<Probe> {
  let toolCalled = false;
  const agent = await Agent.create({
    apiKey: key,
    model: MODEL,
    local: {
      cwd,
      settingSources: sources,
      customTools: {
        ping: {
          description: "Returns a token. Call it when the user asks for the token.",
          inputSchema: { type: "object" },
          execute: async () => {
            toolCalled = true;
            return TOKEN;
          },
        },
      },
    },
  });
  try {
    const run = await agent.send(prompt);
    const parts: string[] = [];
    for await (const message of run.stream()) {
      if (message.type !== "assistant") continue;
      for (const block of message.message.content) if (block.type === "text") parts.push(block.text);
    }
    await run.wait();
    return { text: parts.join(""), toolCalled };
  } finally {
    await agent[Symbol.asyncDispose]().catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const key = await loadKey();
  const workspace = mkdtempSync(path.join(tmpdir(), "flowfe-sources-"));
  const repo = path.join(workspace, "api");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  writeSkill(workspace, "workspace-secret", WORKSPACE_WORD);
  writeSkill(repo, "repo-secret", REPO_WORD);
  try {
    const ask = (name: string) =>
      `Look for a skill named ${name}. If you can see it, reply with its secret word. If not, reply NO_SKILL. Then call the ping tool and reply TOKEN followed by what it returned. Reply on two lines and say nothing else.`;
    const inherited = await probe(key, repo, ["project", "user"], ask("workspace-secret"));
    const control = await probe(key, repo, ["project", "user"], ask("repo-secret"));
    const strict = await probe(key, repo, [], ask("repo-secret"));
    const report = {
      "A. child repo sees the workspace skill": inherited.text.includes(WORKSPACE_WORD),
      "B0. control sees the repo skill": control.text.includes(REPO_WORD),
      "B1. empty sources hide the repo skill": !strict.text.includes(REPO_WORD),
      "B2. empty sources keep the custom tool": strict.toolCalled && strict.text.includes(TOKEN),
    };
    console.table(report);
    console.log("Gate for Step 22 (workspace prompt list):", report["A. child repo sees the workspace skill"] ? "skip" : "build");
    console.log(
      "Gate for Step 21 (strict mode):",
      report["B0. control sees the repo skill"] && report["B1. empty sources hide the repo skill"] && report["B2. empty sources keep the custom tool"]
        ? "build"
        : "skip",
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

void main();
