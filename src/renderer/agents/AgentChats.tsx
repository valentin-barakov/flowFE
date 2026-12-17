import { useEffect, useState } from "react";
import type { AgentChatSummary } from "../../shared/custom-agents.js";
import { Confirm } from "../instructions/RulesEditor.js";

type Props = {
  agentId: string;
  /** True while the agent form, a skill, or memory has unsaved edits. Open stays disabled. */
  openDisabled: boolean;
  /** Brings a closed chat back and opens it. Resolves to an error text, or null. */
  onOpen: (name: string) => Promise<string | null>;
  /** Deletes a closed chat for good. Resolves to an error text, or null. */
  onDelete: (name: string) => Promise<string | null>;
};

function fetchChats(id: string) {
  return window.flow.invoke("flow:customAgents.chats", { id });
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

export function AgentChats({ agentId, openDisabled, onOpen, onDelete }: Props) {
  const [chats, setChats] = useState<AgentChatSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AgentChatSummary | null>(null);

  function applyChats(listed: Awaited<ReturnType<typeof fetchChats>>): void {
    if (listed.ok) {
      setChats(listed.value.chats);
      setError(null);
    } else {
      setError(listed.error.message);
    }
  }

  async function load(): Promise<void> {
    applyChats(await fetchChats(agentId));
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const listed = await fetchChats(agentId);
      if (cancelled) return;
      applyChats(listed);
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  async function open(chat: AgentChatSummary): Promise<void> {
    setBusy(true);
    setError(null);
    const message = await onOpen(chat.name);
    setBusy(false);
    if (message !== null) setError(message);
  }

  async function remove(chat: AgentChatSummary): Promise<void> {
    setPendingDelete(null);
    setBusy(true);
    setError(null);
    const message = await onDelete(chat.name);
    if (message !== null) {
      setBusy(false);
      setError(message);
      return;
    }
    await load();
    setBusy(false);
  }

  return (
    <div className="agent-chats">
      <h3>Past chats</h3>
      <p className="editor-note">
        Every chat of this agent in the current workspace folder. A chat you
        close in the left menu is kept here.
      </p>
      {chats === null && error === null ? (
        <p className="editor-note">Loading...</p>
      ) : null}
      {chats !== null && chats.length === 0 ? (
        <p className="editor-note">No chats yet. Press Start to begin one.</p>
      ) : null}
      <ul className="chat-history">
        {(chats ?? []).map((chat) => (
          <li key={chat.name}>
            <div className="chat-history-main">
              <strong>{chat.label}</strong>
              <small>
                {when(chat.lastAt ?? chat.startedAt)} · {chat.messageCount}{" "}
                {chat.messageCount === 1 ? "message" : "messages"}
                {chat.closed ? "" : " · In the menu"}
              </small>
              <span className="chat-history-first">
                {chat.firstMessage === ""
                  ? "No messages yet"
                  : chat.firstMessage}
              </span>
            </div>
            <div className="side-actions">
              <button
                type="button"
                className="btn mark-btn"
                disabled={busy || openDisabled}
                title={openDisabled ? "Save your changes first" : undefined}
                onClick={() => void open(chat)}
              >
                Open
              </button>
              {chat.closed ? (
                <button
                  type="button"
                  className="btn mark-btn"
                  disabled={busy}
                  onClick={() => setPendingDelete(chat)}
                >
                  Delete
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {error !== null ? (
        <p className="editor-note" role="alert">
          {error}
        </p>
      ) : null}
      {pendingDelete !== null ? (
        <Confirm
          title="Delete this chat?"
          body={`Delete "${pendingDelete.label}" for good? The conversation cannot be brought back.`}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void remove(pendingDelete)}
        />
      ) : null}
    </div>
  );
}
