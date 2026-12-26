// Points the SDK at the rg it ships with. Without a path, Grep fails with "Ripgrep path not configured".
import { accessSync, constants } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/** The SDK's own search misses pnpm's nested package and skips binaries inside the open workspace. */
export function configureRipgrep(): void {
  if (process.env.CURSOR_RIPGREP_PATH) return;
  const rg = bundledRipgrep();
  if (rg !== null) process.env.CURSOR_RIPGREP_PATH = rg;
}

function bundledRipgrep(): string | null {
  try {
    const sdk = createRequire(import.meta.url).resolve("@cursor/sdk");
    const manifest = createRequire(sdk).resolve(`@cursor/sdk-${process.platform}-${process.arch}/package.json`);
    // A packaged app cannot run a binary from inside app.asar.
    const rg = path
      .join(path.dirname(manifest), "bin", "rg")
      .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    accessSync(rg, constants.X_OK);
    return rg;
  } catch {
    return null;
  }
}
