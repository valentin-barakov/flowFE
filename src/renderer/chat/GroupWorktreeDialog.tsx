import { useState } from "react";

type GroupWorktreeDialogProps = {
  repos: readonly string[];
  onClose: () => void;
  /** Resolves to an error text, or null when the group was created. */
  onCreate: (branch: string) => Promise<string | null>;
};

export function GroupWorktreeDialog({ repos, onClose, onCreate }: GroupWorktreeDialogProps) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(): Promise<void> {
    const branch = name.trim();
    if (branch === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      const message = await onCreate(branch);
      if (message !== null) setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-back">
      <form
        className="dialog worktree-dialog"
        role="dialog"
        aria-labelledby="group-title"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <h2 id="group-title">New branch for {repos.length} repos</h2>
        <ul className="branch-list">
          {repos.map((repo) => (
            <li key={repo}>{repo}</li>
          ))}
        </ul>
        <p>Each repo gets this branch from its updated default branch. Your own checkouts are not touched.</p>
        {error ? <p className="notice">{error}</p> : null}
        <label className="sr" htmlFor="group-branch">
          New branch name
        </label>
        <input
          id="group-branch"
          type="text"
          value={name}
          maxLength={250}
          disabled={busy}
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || name.trim() === ""}>
            {busy ? "Creating" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}
