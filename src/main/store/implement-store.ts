// userData/implement-config.json: what the Implement button does. Every write goes through writeAtomic.
import { existsSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import {
  defaultImplementConfig,
  ImplementConfigSchema,
  type ImplementConfig,
} from "../../shared/implement.js";
import { writeAtomic } from "./atomic-write.js";

export class ImplementStoreError extends Error {
  readonly code: "invalid_input" | "io_error";
  readonly retryable = false;
  constructor(code: ImplementStoreError["code"], message: string) {
    super(message);
    this.name = "ImplementStoreError";
    this.code = code;
  }
}

export type ImplementStore = {
  /** The saved config, or the default when there is none or the file is bad. */
  get(): ImplementConfig;
  save(config: ImplementConfig): ImplementConfig;
};

export function createImplementStore(options: { userDataDir: string }): ImplementStore {
  const file = path.join(options.userDataDir, "implement-config.json");

  function get(): ImplementConfig {
    if (!existsSync(file)) return defaultImplementConfig();
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return defaultImplementConfig();
    }
    try {
      const parsed = ImplementConfigSchema.safeParse(JSON.parse(raw) as unknown);
      if (parsed.success) return parsed.data;
    } catch {
      // not JSON: quarantine below
    }
    try {
      renameSync(file, `${file}.${Date.now()}.corrupt`);
    } catch {
      // the next save replaces the file
    }
    return defaultImplementConfig();
  }

  function save(config: ImplementConfig): ImplementConfig {
    const checked = ImplementConfigSchema.safeParse(config);
    if (!checked.success) throw new ImplementStoreError("invalid_input", "Those Implement settings are not valid.");
    try {
      writeAtomic(file, JSON.stringify(checked.data, null, 2));
    } catch {
      throw new ImplementStoreError("io_error", "Could not save. Check the disk and try again.");
    }
    return checked.data;
  }

  return { get, save };
}
