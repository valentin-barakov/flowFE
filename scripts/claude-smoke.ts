// A real Claude chat, end to end, through Mango's own Claude adapter. Opt in: it uses the Claude Code login of this
// Mac and a little of that plan's limit, and is never part of npm run check:*. Do not run it in CI.
//   npm run smoke:claude
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClaudeAgentService } from "../src/main/chat/agent/claude/claude-agent-service.ts";
import type { AgentStreamEvent } from "../src/main/chat/agent/types.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "claude-smoke-")));
writeFileSync(path.join(root, "notes.txt"), "The magic word is pelican.\n");
let failed = 0;

async function step(name: string, body: () => Promise<string>): Promise<void> {
  try {
    console.log(`PASS ${name}: ${await body()}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

type Run = { events: AgentStreamEvent[]; text: string };

/** Sends one message and waits for done or error. */
function send(
  service: ReturnType<typeof createClaudeAgentService>,
  modelId: string,
  prompt: string,
  mode: "agent" | "plan" = "agent",
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const events: AgentStreamEvent[] = [];
    const timer = setTimeout(() => reject(new Error("no answer in 120 seconds")), 120_000);
    const finish = (): void => {
      clearTimeout(timer);
      resolve({ events, text: events.flatMap((event) => (event.type === "delta" ? [event.text] : [])).join("") });
    };
    void service
      .beginSend({
        apiKey: "",
        modelId,
        prompt,
        mode,
        onSide: () => undefined,
        onEvent: (event) => {
          events.push(event);
          if (event.type === "done") finish();
          if (event.type === "error") {
            clearTimeout(timer);
            reject(new Error(event.message));
          }
        },
      })
      .catch(reject);
  });
}

const questions: unknown[] = [];
const service = createClaudeAgentService({
  ask: async (request) => {
    questions.push(request);
    return JSON.stringify({ pick: { selected: ["beta-7"] } });
  },
});

// Fails here with "Claude Code is not signed in on this Mac" when there is no login.
const models = await service.listModels("");
const haiku = models.find((model) => /haiku/i.test(model.id)) ?? models[0];
assert.ok(haiku !== undefined, "Claude Code lists no model");

service.prepare();
const first = await service.ensure({ apiKey: "", modelId: haiku.id, cwd: root, agentId: null, fresh: false, mode: "agent" });

await step("streams a reply and reads a file", async () => {
  const run = await send(service, haiku.id, "Read notes.txt in this folder and tell me the magic word. Answer in one sentence.");
  assert.match(run.text, /pelican/i);
  const tools = run.events.flatMap((event) => (event.type === "tool" ? [event.name] : []));
  assert.ok(tools.includes("read") || tools.includes("shell"), `tool rows: ${tools.join(",")}`);
  assert.ok(run.events.some((event) => event.type === "usage"), "no usage event for the glass");
  assert.ok(run.events.some((event) => event.type === "window"), "no window event: the glass stays at 200 000 (Step 17)");
  return `${run.text.length} chars, tools=${tools.join(",")}`;
});

await step("a custom tool asks the user and gets the answer", async () => {
  const run = await send(
    service,
    haiku.id,
    "Call the ask_user_question tool once with one question: id pick, prompt Pick one, options alpha-3 (Alpha) and beta-7 (Beta). Then reply with only the option id that was chosen.",
  );
  assert.equal(questions.length, 1);
  assert.ok(run.text.includes("beta-7") && !run.text.includes("alpha-3"), run.text.slice(0, 200));
  return "question reached the stub and the answer came back";
});

await step("the next message resumes the same session", async () => {
  const again = await service.ensure({ apiKey: "", modelId: haiku.id, cwd: root, agentId: first.agentId, fresh: false, mode: "agent" });
  assert.equal(again.agentId, first.agentId);
  const run = await send(service, haiku.id, "What was the magic word in notes.txt? One word.");
  assert.match(run.text, /pelican/i);
  return "resumed";
});

await step("a subagent runs and shows on its card", async () => {
  const run = await send(service, haiku.id, "Use the Agent tool to start one subagent that reads notes.txt and reports the magic word. Then tell me the word.");
  const cards = run.events.flatMap((event) => (event.type === "tool" && event.name === "task" ? [event] : []));
  assert.ok(cards.some((card) => (card.subagent?.description ?? "") !== ""), "no subagent card with a title");
  assert.ok(cards.some((card) => /^(Read|Shell) /.test(card.subagent?.activity ?? "")), "the card never showed what the subagent did");
  assert.equal(cards[cards.length - 1]?.status, "ok");
  assert.match(run.text, /pelican/i);
  return `${cards.length} card updates`;
});

await step("plan mode ends with a plan card", async () => {
  const run = await send(service, haiku.id, "Plan three short steps to add a README to this folder. Do not write any file.", "plan");
  const card = run.events.find((event) => event.type === "tool" && event.name === "create_plan");
  assert.ok(card !== undefined && card.type === "tool" && (card.plan ?? "").length > 0, "no plan card with text");
  return `plan of ${card.type === "tool" ? (card.plan ?? "").length : 0} chars`;
});

await step("stop ends a long answer quickly", async () => {
  const started = Date.now();
  const pending = send(service, haiku.id, "Count from 1 to 400, one number per line, and write nothing else.").catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await service.cancel();
  await pending;
  const took = Date.now() - started;
  assert.ok(took < 12_000, `stopped after ${took} ms`);
  service.prepare();
  return `stopped after ${took} ms`;
});

await service.dispose();
rmSync(root, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);
