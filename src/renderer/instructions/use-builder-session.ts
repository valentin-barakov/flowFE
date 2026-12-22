import { useEffect, useRef, useState } from "react";
import type { InstructionDraft, InstructionKind, InstructionScope } from "../../shared/instruction-draft.js";
import { isBusyState } from "../state.js";
import type { BuilderApi } from "./builder-api.js";

export function useBuilderSession(api: BuilderApi, repo: string, kind: InstructionKind, scope: InstructionScope) {
  const apiRef = useRef(api);
  apiRef.current = api;
  const live = useRef<string | null>(null);
  const starting = useRef(false);
  const mounted = useRef(true);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = live.current;
      live.current = null;
      if (current !== null) void apiRef.current.discard(current);
    };
  }, [repo]);

  /** Pass a saved file's name to change it. Leave it out to write a new one. */
  async function begin(edit?: string): Promise<void> {
    if (live.current !== null || starting.current) return;
    starting.current = true;
    setError(null);
    try {
      const started = await apiRef.current.start(
        repo,
        kind,
        edit === undefined ? undefined : { name: edit, scope },
      );
      if ("error" in started) {
        setError(started.error);
        return;
      }
      if (!mounted.current) {
        void apiRef.current.discard(started.name);
        return;
      }
      live.current = started.name;
      setSavedKey(null);
      setEditing(edit ?? null);
      setName(started.name);
    } finally {
      starting.current = false;
    }
  }

  async function end(): Promise<void> {
    const current = live.current;
    if (current === null) return;
    live.current = null;
    setName(null);
    await apiRef.current.discard(current);
  }

  const slice = name === null ? null : api.slice(name);
  const proposal = slice?.proposal ?? null;
  const proposalKey = proposal === null ? null : JSON.stringify(proposal);
  const saved = proposalKey !== null && savedKey === `${scope}:${proposalKey}`;
  const unsaved = slice !== null && (isBusyState(slice.chatState) || (proposalKey !== null && !saved));

  return {
    name,
    editing,
    error,
    proposal,
    saved,
    unsaved,
    begin,
    end,
    markSaved: (draft: InstructionDraft, savedScope: InstructionScope) => setSavedKey(`${savedScope}:${JSON.stringify(draft)}`),
  };
}
