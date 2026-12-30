// Import boundaries. docs/dependency-graph.md explains each one.
// A failing rule names the file and the import. Do not loosen a rule to make it pass: fix the import,
// or add a reviewed exception with a comment that says why.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment:
        "docs/dependency-graph.md, 'When it has become spaghetti': the graph has no file cycle.",
      from: {},
      to: { circular: true },
    },
    {
      name: "renderer-not-main",
      severity: "error",
      comment:
        "docs/dependency-graph.md, layers: the renderer and the preload never import main code.",
      from: { path: "^src/(renderer|preload)/" },
      to: { path: "^src/main/" },
    },
    {
      name: "main-not-renderer",
      severity: "error",
      comment:
        "docs/dependency-graph.md, layers: main never imports the renderer.",
      from: { path: "^src/main/" },
      to: { path: "^src/renderer/" },
    },
    {
      name: "shared-is-a-leaf",
      severity: "error",
      comment:
        "docs/dependency-graph.md, layers: shared holds types and pure code, so it imports no other layer.",
      from: { path: "^src/shared/" },
      to: { path: "^src/(main|renderer|preload)/" },
    },
    {
      name: "cursor-sdk-only-in-cursor-provider",
      severity: "error",
      comment:
        "docs/architecture.md, SDK boundary: only chat/agent/cursor imports @cursor/sdk. pnpm paths, so the path is not anchored.",
      from: { pathNot: "^src/main/chat/agent/cursor/" },
      to: { path: "node_modules/@cursor/sdk/" },
    },
    {
      name: "claude-sdk-only-in-claude-provider",
      severity: "error",
      comment: "docs/architecture.md, SDK boundary: only chat/agent/claude imports @anthropic-ai/claude-agent-sdk. pnpm paths, so the path is not anchored.",
      from: { pathNot: "^src/main/chat/agent/claude/" },
      to: { path: "node_modules/@anthropic-ai/claude-agent-sdk/" },
    },
    {
      name: "electron-only-in-shell",
      severity: "error",
      comment:
        "docs/architecture.md: only index.ts, ipc.ts, window.ts and the preload entry import electron.",
      from: { pathNot: "^src/(main/(index|ipc|window)|preload/index)\\.ts$" },
      to: { path: "node_modules/electron/" },
    },
    {
      name: "agent-core-is-neutral",
      severity: "error",
      comment:
        "docs/ai-service.md: the agent contract, its errors and the debug helper import no provider, session or manager.",
      from: { path: "^src/main/chat/agent/(types|errors|debug)\\.ts$" },
      to: {
        path: "^src/main/chat/(session/|manager/|agent/(cursor|claude)/|agent/registry\\.ts$)",
      },
    },
    {
      name: "registry-below-session",
      severity: "error",
      comment:
        "docs/ai-service.md: the registry picks a provider. It never reaches into a session or the manager.",
      from: { path: "^src/main/chat/agent/registry\\.ts$" },
      to: { path: "^src/main/chat/(session|manager)/" },
    },
    {
      name: "providers-do-not-know-sessions",
      severity: "error",
      comment:
        "docs/ai-service.md: a provider adapter is below the session and the manager. It never imports them or the registry.",
      from: { path: "^src/main/chat/agent/(cursor|claude)/" },
      to: { path: "^src/main/chat/(session/|manager/|agent/registry\\.ts$)" },
    },
    {
      name: "cursor-and-claude-are-separate",
      severity: "error",
      comment:
        "docs/ai-service.md: the Cursor adapter and the Claude adapter do not import each other.",
      from: { path: "^src/main/chat/agent/cursor/" },
      to: { path: "^src/main/chat/agent/claude/" },
    },
    {
      name: "claude-does-not-import-cursor",
      severity: "error",
      comment:
        "docs/ai-service.md: the Cursor adapter and the Claude adapter do not import each other.",
      from: { path: "^src/main/chat/agent/claude/" },
      to: { path: "^src/main/chat/agent/cursor/" },
    },
    {
      name: "session-tools-prompts-use-the-seam",
      severity: "error",
      comment:
        "docs/ai-service.md: sessions, tools, prompts and the manager use AgentService only. The registry is for index.ts.",
      from: { path: "^src/main/chat/(session|tools|prompts|manager)/" },
      to: { path: "^src/main/chat/agent/(cursor/|claude/|registry\\.ts$)" },
    },
    {
      name: "only-the-registry-knows-the-adapters",
      severity: "error",
      comment: "docs/ai-service.md: an adapter folder is reached only through agent/registry.ts.",
      from: { pathNot: "^src/main/chat/agent/(cursor/|claude/|registry\\.ts$)" },
      to: { path: "^src/main/chat/agent/(cursor|claude)/" },
    },
    {
      name: "registry-only-in-index",
      severity: "error",
      comment:
        "docs/ai-service.md: index.ts is the one file that knows which providers exist. The manager gets createAgents.",
      from: { pathNot: "^src/main/index\\.ts$" },
      to: { path: "^src/main/chat/agent/registry\\.ts$" },
    },
    {
      name: "session-below-manager",
      severity: "error",
      comment:
        "docs/dependency-graph.md: the manager builds and calls sessions. A session never imports the manager.",
      from: { path: "^src/main/chat/session/" },
      to: { path: "^src/main/chat/manager/" },
    },
    {
      name: "tools-below-sessions",
      severity: "error",
      comment:
        "docs/custom-tools.md: a tool gets what it runs as a delegate. It never imports a session, the manager or the prompts.",
      from: { path: "^src/main/chat/tools/" },
      to: { path: "^src/main/chat/(session|manager|prompts)/" },
    },
    {
      name: "prompts-are-text",
      severity: "error",
      comment:
        "docs/dependency-graph.md: a prompt file builds text from data. It never imports a session, the manager or a tool.",
      from: { path: "^src/main/chat/prompts/" },
      to: { path: "^src/main/chat/(session|manager|tools)/" },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      comment:
        "No rule above can check an import that does not resolve, so it fails here instead of passing quietly.",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "features-are-leaves",
      severity: "error",
      comment:
        "docs/dependency-graph.md: clickup, jira and github import shared code and two store files, never chat, ipc or the entry point.",
      from: { path: "^src/main/(clickup|jira|github)/" },
      to: {
        path: "^src/main/",
        pathNot: [
          "^src/main/$1/",
          "^src/main/store/(atomic-write|settings-store)\\.ts$",
        ],
      },
    },
    {
      name: "manager-is-built-in-one-place",
      severity: "error",
      comment:
        "docs/architecture.md: only index.ts and the manager folder import manager/session-manager.ts. Everyone else uses the SessionManager type from manager/types.ts.",
      from: { pathNot: "^src/main/(index\\.ts$|chat/manager/)" },
      to: { path: "^src/main/chat/manager/session-manager\\.ts$" },
    },
    {
      name: "renderer-feature-isolation",
      severity: "error",
      comment:
        "docs/dependency-graph.md: a renderer feature folder does not import another feature's screen. Reuse goes through the listed parts.",
      from: { path: "^src/renderer/([^/]+)/", pathNot: "^src/renderer/app/" },
      to: {
        path: "^src/renderer/[^/]+/",
        pathNot: [
          "^src/renderer/$1/",
          // Reuse that docs/dependency-graph.md names. Add to this list only in a reviewed change.
          "^src/renderer/chat/(Bot|BlockView|segments|use-stick-to-bottom|fruits)\\.tsx?$",
          "^src/renderer/chat/[A-Za-z]*Icon\\.tsx?$",
          "^src/renderer/markdown/",
          "^src/renderer/setup/Setup\\.tsx?$",
          "^src/renderer/instructions/RulesEditor\\.tsx?$",
          "^src/renderer/implement/",
          "^src/renderer/jira/TicketBoard\\.tsx?$",
        ],
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    },
    // No includeOnly: an unresolved import keeps its raw specifier as its path, and an includeOnly of
    // "^(src|node_modules/)" would drop it before not-to-unresolvable sees it. Node built-ins stay in the
    // graph as core modules, and no rule matches them.
    reporterOptions: { text: { highlightFocused: true } },
  },
};
