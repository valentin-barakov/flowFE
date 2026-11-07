import { useEffect, useRef } from "react";

export function useStickToBottom(items: readonly unknown[], marker?: unknown) {
  const threadRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread || !stickRef.current) return;
    thread.scrollTop = thread.scrollHeight;
  }, [items, marker]);

  function onScroll(): void {
    const thread = threadRef.current;
    if (!thread) return;
    stickRef.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
  }

  return { threadRef, onScroll };
}
