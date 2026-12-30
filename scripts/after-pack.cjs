const { chmodSync, existsSync, readdirSync, statSync } = require("node:fs");
const path = require("node:path");

// Native binaries cannot run from inside app.asar. electron-builder unpacks them;
// this restores the executable bit the SDKs expect: rg and cursorsandbox for Cursor, claude for Claude Code.
module.exports = async function afterPack(context) {
  const modules = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
    "Resources",
    "app.asar.unpacked",
    "node_modules",
  );
  makeCursorBinariesExecutable(path.join(modules, "@cursor"));
  makeClaudeBinaryExecutable(path.join(modules, "@anthropic-ai"));
};

function makeCursorBinariesExecutable(root) {
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) {
    if (!name.startsWith("sdk-darwin-")) continue;
    const bin = path.join(root, name, "bin");
    if (!existsSync(bin)) continue;
    for (const file of readdirSync(bin)) {
      const target = path.join(bin, file);
      if (statSync(target).isFile()) chmodSync(target, 0o755);
    }
  }
}

function makeClaudeBinaryExecutable(root) {
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) {
    if (!name.startsWith("claude-agent-sdk-darwin-")) continue;
    const binary = path.join(root, name, "claude");
    if (existsSync(binary) && statSync(binary).isFile()) chmodSync(binary, 0o755);
  }
}
