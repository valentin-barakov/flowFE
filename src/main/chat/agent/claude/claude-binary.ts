// Where the Claude Code binary is. In the packaged app the SDK's own lookup lands inside app.asar, where nothing can run.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SDK = "@anthropic-ai/claude-agent-sdk";

/** The platform package's `claude` file, moved out of app.asar. Undefined lets the SDK look for it itself. */
export function claudeBinaryPath(): string | undefined {
  const pkg = `${SDK}-${process.platform}-${process.arch}`;
  for (const from of lookupRoots()) {
    // The package may hide package.json behind its exports map, so the entry point is the second try.
    for (const entry of [`${pkg}/package.json`, pkg]) {
      try {
        const file = path.join(path.dirname(createRequire(from).resolve(entry)), "claude");
        return file.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
      } catch {
        // Try the next entry.
      }
    }
  }
  return undefined;
}

/**
 * Where to resolve from. First this file. Then the SDK's own folder, because a pnpm install links the platform
 * package next to the SDK (inside .pnpm) and not at the top of node_modules, so the first lookup misses it in dev.
 */
function lookupRoots(): string[] {
  const roots = [import.meta.url];
  try {
    roots.push(fileURLToPath(import.meta.resolve(SDK)));
  } catch {
    // The SDK has no resolvable entry here. The first root is the only one.
  }
  return roots;
}
