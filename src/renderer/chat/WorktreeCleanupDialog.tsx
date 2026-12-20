import { useState } from "react";

export type CleanupCandidate = { id: string; label: string; hasHistory: boolean };

type WorktreeCleanupDialogProps = {
  candidates: readonly CleanupCandidate[];
  onClose: () => void;
  onClean: (ids: string[]) => Promise<string | null>;
};

export function WorktreeCleanupDialog({ candidates, onClose, onClean }: WorktreeCleanupDialogProps) {
  const [picked, setPicked] = useState(() => new Set(candidates.filter((row) => !row.hasHistory).map((row) => row.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string): void {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function clean(): Promise<void> {
    if (busy || picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const message = await onClean([...picked]);
      if (message !== null) setError(message);
      else onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-back">
      <div className="dialog worktree-dialog" role="dialog" aria-labelledby="cleanup-title">
        <h2 id="cleanup-title">Clean up worktrees</h2>
        <p>Only clean, unchanged, idle worktrees are listed. Removing a worktree erases its chat. Branches stay.</p>
        {candidates.length === 0 ? <p>No worktrees can be cleaned up.</p> : null}
        <ul className="branch-list">
          {candidates.map((row) => (
            <li key={row.id}>
              <label className="check">
                <input type="checkbox" checked={picked.has(row.id)} disabled={busy} onChange={() => toggle(row.id)} />
                {row.label}
                {row.hasHistory ? " (has chat history)" : ""}
              </label>
            </li>
          ))}
        </ul>
        {error ? <p className="notice">{error}</p> : null}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn danger" disabled={busy || picked.size === 0} onClick={() => void clean()}>
            {busy ? "Removing" : "Remove selected"}
          </button>
        </div>
      </div>
    </div>
  );
}
