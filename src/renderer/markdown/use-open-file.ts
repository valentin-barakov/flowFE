// Opens a file path from a chat: a markdown path in the preview window (D-21), a code path in Cursor
// at its line (D-22). Keeps the last failure sentence for one notice under the thread.
import { useCallback, useState } from "react";
import type { CodeRef } from "../../shared/local-code.js";

const FAILED = "Could not open that file.";

export function useOpenFile(repo: string): {
  markdown: (path: string) => void;
  code: (ref: CodeRef) => void;
  message: string | null;
} {
  const [message, setMessage] = useState<string | null>(null);

  const markdown = useCallback(
    (path: string) => {
      setMessage(null);
      void window.flow
        .invoke("flow:markdown.open", { repo, path })
        .then((result) => {
          if (!result.ok) setMessage(result.error.message);
        })
        .catch(() => setMessage(FAILED));
    },
    [repo],
  );

  const code = useCallback(
    (ref: CodeRef) => {
      setMessage(null);
      void window.flow
        .invoke("flow:cursor.openFile", {
          repo,
          path: ref.path,
          ...(ref.line !== undefined ? { line: ref.line } : {}),
          ...(ref.col !== undefined ? { col: ref.col } : {}),
        })
        .then((result) => {
          if (!result.ok) setMessage(result.error.message);
        })
        .catch(() => setMessage(FAILED));
    },
    [repo],
  );

  return { markdown, code, message };
}
