// Opens a markdown path from a chat in the preview window. Keeps the last failure sentence.
import { useCallback, useState } from "react";

export function useOpenMarkdown(repo: string): { open: (path: string) => void; message: string | null } {
  const [message, setMessage] = useState<string | null>(null);
  const open = useCallback(
    (path: string) => {
      setMessage(null);
      void window.flow.invoke("flow:markdown.open", { repo, path }).then((result) => {
        if (!result.ok) setMessage(result.error.message);
      }).catch(() => setMessage("Could not open that file."));
    },
    [repo],
  );
  return { open, message };
}
