import { useEffect, useState } from "react";

export type WorktreeBranch = { name: string; checkedOut: boolean };

type WorktreeDialogProps = {
  onClose: () => void;
  load: () => Promise<{ head: string | null; branches: WorktreeBranch[] } | string>;
  onAdd: (branch: string, create: boolean) => Promise<string | null>;
};

export function WorktreeDialog({ onClose, load, onAdd }: WorktreeDialogProps) {
  const [branches, setBranches] = useState<WorktreeBranch[] | null>(null);
  const [head, setHead] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void load().then((result) => {
      if (cancelled) return;
      if (typeof result === "string") {
        setError(result);
        setBranches([]);
        return;
      }
      setHead(result.head);
      setBranches(result.branches);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function add(branch: string, create: boolean): Promise<void> {
    const trimmed = branch.trim();
    if (trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      const message = await onAdd(trimmed, create);
      if (message === null) onClose();
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  const start = head === null ? "the current commit" : head;

  return (
    <div className="dialog-back">
      <div className="dialog worktree-dialog" role="dialog" aria-labelledby="worktree-title">
        <h2 id="worktree-title">New worktree</h2>
        <p>Pick a branch, or type a new name. A new branch starts from {start}. The current chat stays on this folder.</p>
        {error ? <p className="notice">{error}</p> : null}
        {branches === null ? <p>Loading branches</p> : null}
        {branches !== null && branches.length > 0 ? (
          <ul className="branch-list">
            {branches.map((branch) => (
              <li key={branch.name}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || branch.checkedOut}
                  onClick={() => void add(branch.name, false)}
                >
                  {branch.name}
                  {branch.checkedOut ? " (checked out)" : ""}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <label className="sr" htmlFor="worktree-branch">
          New branch name
        </label>
        <input
          id="worktree-branch"
          type="text"
          value={name}
          maxLength={250}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn" disabled={busy || name.trim() === ""} onClick={() => void add(name, true)}>
            Create branch
          </button>
        </div>
      </div>
    </div>
  );
}
