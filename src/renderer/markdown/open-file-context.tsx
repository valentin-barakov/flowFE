// The functions a file button calls. A markdown path opens the preview window (D-21); a code path
// opens Cursor at a line (D-22). A null handler means that kind of path is not clickable here.
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { CodeRef } from "../../shared/local-code.js";

export type OpenMarkdown = (path: string) => void;
export type OpenCode = (ref: CodeRef) => void;
export type OpenFileHandlers = { markdown: OpenMarkdown | null; code: OpenCode | null };

const OpenFileContext = createContext<OpenFileHandlers>({ markdown: null, code: null });

export function OpenFileProvider({
  markdown,
  code,
  children,
}: {
  markdown: OpenMarkdown | null;
  code: OpenCode | null;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ markdown, code }), [markdown, code]);
  return <OpenFileContext.Provider value={value}>{children}</OpenFileContext.Provider>;
}

export function useOpenFileHandlers(): OpenFileHandlers {
  return useContext(OpenFileContext);
}
