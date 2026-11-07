// The function a markdown file button calls. Null means a path is not clickable here.
import { createContext, useContext, type ReactNode } from "react";

export type OpenFile = (path: string) => void;

const OpenFileContext = createContext<OpenFile | null>(null);

export function OpenFileProvider({ onOpenFile, children }: { onOpenFile: OpenFile; children: ReactNode }) {
  return <OpenFileContext.Provider value={onOpenFile}>{children}</OpenFileContext.Provider>;
}

export function useOpenFile(): OpenFile | null {
  return useContext(OpenFileContext);
}
