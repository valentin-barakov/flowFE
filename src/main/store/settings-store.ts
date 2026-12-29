// settings.json, chats/<folderId>.json, chats/<folderId>.<agc_id>.json, and the encrypted key.
// Writes go through writeAtomic in atomic-write.ts (temp file, mode 0600, then rename).
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  type Dirent,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";
import { AGENT_CHAT_ID, AgentModelSchema } from "../../shared/custom-agents.js";
import { BUILDER_ID } from "../../shared/instruction-draft.js";
import {
  MessageSchema,
  type AgentMode,
  type Message,
  type Settings,
  type Theme,
} from "../../shared/ipc.js";
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  ProviderIdSchema,
  type ProviderId,
} from "../../shared/providers.js";

export type SecretBox = {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

type SettingsFile = {
  folder: string | null;
  /** The Cursor model. The file name keeps the old key so an existing settings.json still reads. */
  model: string | null;
  claudeModel: string | null;
  provider: ProviderId;
  mode: AgentMode;
  theme: Theme;
};

export type SettingsPatch = {
  folder?: string;
  /** The model of `modelProvider`, else of the provider after this patch is applied. */
  model?: string;
  modelProvider?: ProviderId;
  mode?: AgentMode;
  theme?: Theme;
  provider?: ProviderId;
};

export type ChatFile = {
  agentId: string | null;
  messages: Message[];
  contextTokens: number | null;
  /** The context window the last run reported. Absent means the default one. */
  contextWindow?: number;
  /** The model picked for this chat. Absent means the default: the custom agent's model, else the Setup model. */
  model?: string;
  /** The provider this chat is pinned to. Null until the first message. */
  provider: ProviderId | null;
};

const SettingsFileSchema = z.object({
  folder: z.string().nullable(),
  model: z.string().nullable(),
  claudeModel: z.string().nullable().default(null),
  // An unknown value (a hand-edited file) falls back to Cursor. It must not reject the whole file: that would quarantine the folder and the model.
  provider: ProviderIdSchema.catch(DEFAULT_PROVIDER),
  mode: z.enum(["agent", "plan"]).default("agent"),
  theme: z.enum(["system", "light", "dark"]),
});

const ChatFileSchema = z
  .object({
    agentId: z.string().nullable(),
    messages: z.array(MessageSchema),
    contextTokens: z.preprocess(
      (value) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null),
      z.number().int().nonnegative().nullable(),
    ),
    contextWindow: z.preprocess(
      (value) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined),
      z.number().int().positive().optional(),
    ),
    // An odd value reads as absent, so the file is not set aside.
    model: z.preprocess(
      (value) => (AgentModelSchema.safeParse(value).success ? value : undefined),
      AgentModelSchema.optional(),
    ),
    // An unknown value reads as absent, so the rule below picks the default and the file is not quarantined.
    provider: z.preprocess(
      (value) => (ProviderIdSchema.safeParse(value).success || value === null ? value : undefined),
      ProviderIdSchema.nullable().optional(),
    ),
  })
  .transform(
    (chat): ChatFile => ({
      agentId: chat.agentId,
      messages: chat.messages,
      contextTokens: chat.contextTokens,
      ...(chat.contextWindow === undefined ? {} : { contextWindow: chat.contextWindow }),
      ...(chat.model === undefined ? {} : { model: chat.model }),
      // A file from before providers existed: a chat with history is a Cursor chat, an empty one is not pinned. A null pin is the same as a missing one.
      provider:
        chat.provider != null
          ? chat.provider
          : chat.agentId !== null || chat.messages.length > 0
            ? DEFAULT_PROVIDER
            : null,
    }),
  );

const EMPTY_SETTINGS: SettingsFile = { folder: null, model: null, claudeModel: null, provider: DEFAULT_PROVIDER, mode: "agent", theme: "system" };
export const EMPTY_CHAT: ChatFile = { agentId: null, messages: [], contextTokens: null, provider: null };

/** A provider with its own sign-in on this Mac. There is no key to save, read or miss. */
function hasOwnLogin(provider: ProviderId): boolean {
  return PROVIDERS[provider].signIn === "login";
}

/** The saved provider, unless its adapter is not in this build (a settings file from a newer build). Then Cursor. */
function activeProvider(file: SettingsFile): ProviderId {
  return PROVIDERS[file.provider].available ? file.provider : DEFAULT_PROVIDER;
}

function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** A null pin is left out of the file, so an empty chat is the same bytes as before providers existed. */
function chatToDisk(chat: ChatFile): Omit<ChatFile, "provider"> & { provider?: ProviderId } {
  const { provider, ...rest } = chat;
  return provider === null ? rest : { ...rest, provider };
}

// EMPTY_CHAT_BYTES depends on serialize.
const EMPTY_CHAT_BYTES = Buffer.byteLength(serialize(chatToDisk(EMPTY_CHAT)));

export type RepoRecord = { name: string; path: string };

export type SettingsStore = {
  view(): Settings;
  save(partial: SettingsPatch): Settings;
  /** `src` always passes the provider (`settings-ops.ts`). The Cursor default keeps the check scripts' `setKey("test-key")` calls as they are. */
  setKey(key: string, provider?: ProviderId): void;
  clearKey(provider?: ProviderId): void;
  /** Null when a key is missing. An empty string for a provider with its own login. The provider is required on purpose. */
  readKey(provider: ProviderId): string | null;
  listRepos(root: string): RepoRecord[];
  readChat(repoPath: string, chatId?: string): ChatFile;
  writeChat(repoPath: string, chat: ChatFile, chatId?: string): void;
  /** True when the chat file is larger than an empty chat and is not only an agentId with no messages. */
  hasChatHistory(repoPath: string, chatId?: string): boolean;
  /** Deletes the chat file of an agent chat or a builder chat. Does nothing when the file is already gone. Throws for an id that is not an `agc_` or `bld_` id. */
  deleteChat(repoPath: string, chatId: string): void;
};

export function createSettingsStore(options: { userDataDir: string; secrets: SecretBox }): SettingsStore {
  const settingsPath = path.join(options.userDataDir, "settings.json");
  const chatsDir = path.join(options.userDataDir, "chats");
  const secretPath = path.join(options.userDataDir, "secrets.bin");

  function readSettings(): SettingsFile {
    return readJson(settingsPath, SettingsFileSchema, EMPTY_SETTINGS);
  }

  function view(): Settings {
    const file = readSettings();
    const provider = activeProvider(file);
    const folderOk = file.folder !== null && isDirectory(file.folder);
    // view() runs on every state refresh. The Cursor key is decrypted only when Cursor is active; else a file that is not empty counts.
    const keys = {
      cursor: provider === "cursor" ? readKey("cursor") !== null : hasKeyFile(),
      claude: readKey("claude") !== null,
    };
    const models = { cursor: file.model, claude: file.claudeModel };
    return {
      folder: file.folder,
      model: models[provider],
      mode: file.mode,
      theme: file.theme,
      keySet: keys[provider],
      provider,
      keys,
      models,
      folderMissing: file.folder !== null && !folderOk,
      setupComplete: keys[provider] && folderOk && models[provider] !== null,
    };
  }

  function save(partial: SettingsPatch): Settings {
    const current = readSettings();
    const provider = partial.provider === undefined ? activeProvider(current) : partial.provider;
    const target = partial.modelProvider ?? provider;
    const next: SettingsFile = {
      folder: partial.folder === undefined ? current.folder : resolveFolder(partial.folder),
      model: partial.model !== undefined && target === "cursor" ? partial.model : current.model,
      claudeModel: partial.model !== undefined && target === "claude" ? partial.model : current.claudeModel,
      provider,
      mode: partial.mode === undefined ? current.mode : partial.mode,
      theme: partial.theme === undefined ? current.theme : partial.theme,
    };
    writeJson(settingsPath, next);
    return view();
  }

  function setKey(key: string, provider: ProviderId = DEFAULT_PROVIDER): void {
    if (hasOwnLogin(provider)) throw new Error(`${PROVIDERS[provider].label} uses its own login. There is no key to save.`);
    if (!options.secrets.isEncryptionAvailable()) {
      throw new Error("This Mac cannot encrypt the key right now.");
    }
    writeBytes(secretPath, options.secrets.encryptString(key));
  }

  function clearKey(provider: ProviderId = DEFAULT_PROVIDER): void {
    if (hasOwnLogin(provider) || !existsSync(secretPath)) return;
    try {
      renameSync(secretPath, `${secretPath}.${Date.now()}.cleared`);
    } catch {
      // A failed rename leaves the old key in place. The next setKey overwrites it.
    }
  }

  function hasKeyFile(): boolean {
    try {
      return statSync(secretPath).size > 0;
    } catch {
      return false;
    }
  }

  function readKey(provider: ProviderId): string | null {
    if (hasOwnLogin(provider)) return "";
    if (!existsSync(secretPath)) return null;
    if (!options.secrets.isEncryptionAvailable()) return null;
    try {
      const encrypted = readFileSync(secretPath);
      if (encrypted.length === 0) return null;
      const key = options.secrets.decryptString(encrypted).trim();
      return key === "" ? null : key;
    } catch {
      return null;
    }
  }

  function listRepos(root: string): RepoRecord[] {
    let resolved: string;
    try {
      resolved = realpathSync(root);
    } catch {
      return [];
    }
    if (!isDirectory(resolved)) return [];
    if (hasGit(resolved)) return [{ name: ".", path: resolved }];
    let entries: Dirent[];
    try {
      entries = readdirSync(resolved, { withFileTypes: true });
    } catch {
      return [{ name: ".", path: resolved }];
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    const found: RepoRecord[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === ".." || entry.name.includes("/") || entry.name.includes("\\") || /[\s@]/.test(entry.name)) continue;
      const child = path.join(resolved, entry.name);
      let real: string;
      try {
        real = realpathSync(child);
      } catch {
        continue;
      }
      if (!isDirectory(real) || !hasGit(real) || seen.has(real)) continue;
      seen.add(real);
      found.push({ name: entry.name, path: real });
    }
    if (found.length === 0) return [{ name: ".", path: resolved }];
    return found;
  }

  function chatPath(repoPath: string, chatId?: string): string | null {
    if (chatId !== undefined && !AGENT_CHAT_ID.test(chatId) && !BUILDER_ID.test(chatId)) {
      throw new Error("Unknown chat");
    }
    let resolved: string;
    try {
      resolved = realpathSync(repoPath);
    } catch {
      return null;
    }
    if (!isDirectory(resolved)) return null;
    const id = folderId(resolved);
    const name = chatId === undefined ? `${id}.json` : `${id}.${chatId}.json`;
    return path.join(chatsDir, name);
  }

  function readChat(repoPath: string, chatId?: string): ChatFile {
    let file: string | null;
    try {
      file = chatPath(repoPath, chatId);
    } catch {
      return EMPTY_CHAT;
    }
    if (file === null) return EMPTY_CHAT;
    return readJson(file, ChatFileSchema, EMPTY_CHAT);
  }

  function writeChat(repoPath: string, chat: ChatFile, chatId?: string): void {
    const file = chatPath(repoPath, chatId);
    if (file === null) throw new Error("Choose a folder before saving the chat.");
    writeJson(file, chatToDisk(chat));
  }

  function hasChatHistory(repoPath: string, chatId?: string): boolean {
    let file: string | null;
    try {
      file = chatPath(repoPath, chatId);
    } catch {
      return false;
    }
    if (file === null) return false;
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      return false;
    }
    if (size <= EMPTY_CHAT_BYTES) return false;
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (hasMessages(parsed)) return true;
      if (isAgentIdOnly(parsed)) return false;
    } catch {
      // Larger than an empty chat, and not an agentId with no messages.
    }
    return true;
  }

  function deleteChat(repoPath: string, chatId: string): void {
    const file = chatPath(repoPath, chatId);
    if (file === null) throw new Error("Choose a folder before saving the chat.");
    rmSync(file, { force: true });
  }

  return { view, save, setKey, clearKey, readKey, listRepos, readChat, writeChat, hasChatHistory, deleteChat };
}

function resolveFolder(folder: string): string {
  let resolved: string;
  try {
    resolved = realpathSync(folder);
  } catch {
    throw new Error("That folder is missing.");
  }
  if (!isDirectory(resolved)) throw new Error("Choose a folder, not a file.");
  return resolved;
}

function isDirectory(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function hasGit(dir: string): boolean {
  try {
    statSync(path.join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
}

function folderId(folder: string): string {
  return createHash("sha256").update(folder).digest("hex");
}

function readJson<T>(file: string, schema: z.ZodType<T>, fallback: T): T {
  if (!existsSync(file)) return fallback;
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
  try {
    const parsed = schema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
  } catch {
    // Move the unreadable file aside and use the fallback.
  }
  quarantine(file);
  return fallback;
}

function writeJson(file: string, value: unknown): void {
  writeAtomic(file, serialize(value));
}

function hasMessages(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const messages = (value as { messages?: unknown }).messages;
  return Array.isArray(messages) && messages.length > 0;
}

export function isAgentIdOnly(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as { agentId?: unknown; messages?: unknown; contextTokens?: unknown };
  if (typeof record.agentId !== "string") return false;
  if (!Array.isArray(record.messages) || record.messages.length !== 0) return false;
  if (record.contextTokens !== undefined && record.contextTokens !== null) return false;
  const keys = Object.keys(record).filter((key) => key !== "contextTokens" && key !== "provider");
  return keys.length === 2 && keys.includes("agentId") && keys.includes("messages");
}

function writeBytes(file: string, data: Buffer): void {
  writeAtomic(file, data);
}

function quarantine(file: string): void {
  try {
    renameSync(file, `${file}.${Date.now()}.corrupt`);
  } catch {
    // The next successful write replaces the file. Until then reads use the fallback.
  }
}
