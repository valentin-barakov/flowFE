import { useState } from "react";

type RunInWorktreeDialogProps = {
  repo: string;
  busy: boolean;
  initialBranch: string;
  hideBranch: boolean;
  onClose: () => void;
  /** Resolves to an error text, or null when the worktree exists. */
  onCreate: (branch: string) => Promise<string | null>;
};

export function RunInWorktreeDialog({
  repo,
  busy,
  initialBranch,
  hideBranch,
  onClose,
  onCreate,
}: RunInWorktreeDialogProps) {
  const [name, setName] = useState(initialBranch);
  const [busyCreate, setBusyCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(): Promise<void> {
    const branch = name.trim();
    if (branch === "" || busyCreate) return;
    setBusyCreate(true);
    setError(null);
    try {
      const message = await onCreate(branch);
      if (message !== null) setError(message);
    } finally {
      setBusyCreate(false);
    }
  }

  return (
    <div className="dialog-back">
      <form
        className="dialog worktree-dialog"
        role="dialog"
        aria-labelledby="run-worktree-title"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <h2 id="run-worktree-title">{busy ? `${repo} is busy. Run this in a new worktree?` : "Run in a new worktree?"}</h2>
        <p>Cut from origin's default branch, not from your current branch. The new checkout has no node_modules. The agent can install there.</p>
        {error ? <p className="notice">{error}</p> : null}
        {hideBranch ? null : (
          <>
            <label className="sr" htmlFor="run-worktree-branch">
              New branch name
            </label>
            <input
              id="run-worktree-branch"
              type="text"
              value={name}
              maxLength={250}
              disabled={busyCreate}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busyCreate}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busyCreate || name.trim() === ""}>
            {busyCreate ? "Creating" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}
