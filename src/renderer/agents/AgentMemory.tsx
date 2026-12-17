import { useEffect, useState } from "react";
import { AGENT_MEMORY_MAX } from "../../shared/custom-agents.js";

type Props = {
  agentId: string;
  onDirty: (dirty: boolean) => void;
};

export function AgentMemory({ agentId, onDirty }: Props) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const dirty = loaded && text !== saved;

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  useEffect(() => () => onDirty(false), [onDirty]);

  async function fetchMemory(id: string) {
    setBusy(true);
    setError(null);
    return window.flow.invoke("flow:customAgents.memoryRead", { id });
  }

  function applyMemory(read: Awaited<ReturnType<typeof fetchMemory>>): void {
    setBusy(false);
    if (!read.ok) {
      setError(read.error.message);
      return;
    }
    setText(read.value.text);
    setSaved(read.value.text);
    setLoaded(true);
    setStatus(null);
  }

  async function load(): Promise<void> {
    applyMemory(await fetchMemory(agentId));
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const read = await fetchMemory(agentId);
      if (cancelled) return;
      applyMemory(read);
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  function reload(): void {
    if (dirty && !window.confirm("Discard your unsaved memory changes?"))
      return;
    void load();
  }

  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:customAgents.memoryWrite", {
      id: agentId,
      text,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setText(result.value.text);
    setSaved(result.value.text);
    setStatus("Saved. The agent reads it from its next message.");
  }

  return (
    <div className="agent-memory">
      <h3>Memory</h3>
      <p className="editor-note">
        Notes this agent keeps between chats. It reads them first and adds what
        later chats should know. Every chat of this agent shares them. You can
        edit them here.
      </p>
      <textarea
        className="editor-body"
        aria-label="Memory notes"
        value={text}
        disabled={!loaded}
        maxLength={AGENT_MEMORY_MAX}
        placeholder="Empty. The agent adds notes here as it learns."
        onChange={(event) => setText(event.target.value)}
      />
      {error !== null ? (
        <p className="editor-note" role="alert">
          {error}
        </p>
      ) : null}
      {status !== null ? (
        <p className="editor-note" role="status">
          {status}
        </p>
      ) : null}
      <div className="side-actions">
        <button
          type="button"
          className="btn mark-btn"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          Save memory
        </button>
        <button
          type="button"
          className="btn mark-btn"
          disabled={busy}
          onClick={reload}
        >
          Reload
        </button>
        <button
          type="button"
          className="btn mark-btn"
          disabled={busy || text === ""}
          onClick={() => setText("")}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
