import { useState } from "react";
import type { ClickupStatus } from "../../shared/ipc.js";

export type ClickUpSetupProps = {
  status: ClickupStatus | null;
  message: string | null;
  onSaveToken: (token: string) => Promise<boolean>;
  onSelectWorkspace: (id: string) => Promise<boolean>;
  onClear: () => Promise<boolean>;
};

export function ClickUpSetup({
  status,
  message,
  onSaveToken,
  onSelectWorkspace,
  onClear,
  pending,
}: ClickUpSetupProps & { pending: boolean }) {
  const [token, setToken] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);
  const tokenSet = status?.tokenSet === true;
  const showToken = !tokenSet || replacing;
  const busy = pending || saving || status === null;
  const workspaces = status?.workspaces ?? [];

  async function save(): Promise<void> {
    const value = token.trim();
    if (value === "") return;
    setSaving(true);
    const ok = await onSaveToken(value);
    setSaving(false);
    if (!ok) return;
    setToken("");
    setReplacing(false);
  }

  return (
    <section className="setup-field">
      <label>ClickUp (optional)</label>
      <p className="meta">
        A read-only list of your open tasks. Paste a personal API token. Mango finds your workspace
        from it.
      </p>
      <div className="setup-notes">
        <p>
          Create a token in ClickUp: your avatar, Settings, Apps, then API Token. It starts with{" "}
          <code>pk_</code>.
        </p>
        <p>
          The token can do everything that account can do in ClickUp. Mango only reads the tasks
          assigned to you and opens them in the browser. It stays valid until you regenerate it in
          ClickUp.
        </p>
        <p>
          The token stays on this Mac. The app shows that it is saved, and never the token itself.
        </p>
      </div>

      <label htmlFor="clickup-token">Personal API token</label>
      {showToken ? (
        <div className="secret">
          <input
            id="clickup-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={tokenSet ? "Paste a new token" : "pk_..."}
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            type="button"
            className="btn primary"
            disabled={busy || token.trim() === ""}
            onClick={() => void save()}
          >
            {saving ? "Checking…" : "Save"}
          </button>
          {tokenSet ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setToken("");
                setReplacing(false);
              }}
            >
              Cancel
            </button>
          ) : null}
        </div>
      ) : (
        <div className="secret">
          <span className="key-state">
            {status?.userName != null ? `Token saved for ${status.userName}` : "Token saved"}
          </span>
          <button type="button" className="btn" disabled={busy} onClick={() => setReplacing(true)}>
            Replace
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void onClear()}>
            Remove
          </button>
        </div>
      )}

      {tokenSet && workspaces.length > 1 ? (
        <>
          <label htmlFor="clickup-workspace">Workspace</label>
          <select
            id="clickup-workspace"
            value={status?.workspaceId ?? ""}
            disabled={busy}
            onChange={(event) => {
              const id = event.target.value;
              if (id !== "") void onSelectWorkspace(id);
            }}
          >
            {status?.workspaceId == null ? <option value="">Choose a workspace</option> : null}
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </>
      ) : null}
      {tokenSet && workspaces.length === 1 ? (
        <p className="meta">Workspace: {workspaces[0]?.name}</p>
      ) : null}
      {message ? (
        <p className="error" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
