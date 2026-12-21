// The prompt lines every kind of chat shares. Plain strings and one pure function, so any main-process folder can import them.
const SEED_CLIP = 8_000;

export const PROJECT_FIRST =
  "When a project instruction and a user-level instruction conflict, follow the project one.";

const PROJECT_SKILL_FALLBACK =
  "Follow a user skill when the project has no skill for that request.";

export const PROJECT_WINS = `${PROJECT_FIRST} ${PROJECT_SKILL_FALLBACK}`;

export const ASK_USER =
  "When a decision needs the user, call the ask_user_question tool and wait for its result. Do not ask them to type the choice in the chat.";

export type SeedMessage = { role: "user" | "agent"; text: string };

/** The earlier conversation, as the "Earlier conversation, text only" block. Empty when there is none. */
export function seedLines(seed: readonly SeedMessage[] | null): string[] {
  if (seed === null || seed.length === 0) return [];
  const lines = ["Earlier conversation, text only. Continue from it."];
  for (const message of seed) {
    const who = message.role === "user" ? "User" : "Agent";
    lines.push(`${who}: ${clip(message.text, SEED_CLIP)}`);
  }
  return lines;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}
