import { useState } from "react";

export type CommandsSetupProps = {
  message: string | null;
  onOpenAudit: () => Promise<boolean>;
  onClear: () => Promise<boolean>;
};

export function CommandsSetup({ message, onOpenAudit, onClear, pending }: CommandsSetupProps & { pending: boolean }) {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <section className="setup-field">
      <label>Commands</label>
      <p className="meta">
        The agent runs shell commands through a tool that asks you first. Read-only commands such as git status, git diff,
        git log, ls, and rg run at once. Always allow remembers one exact command for one folder.
      </p>
      <div className="setup-notes">
        <p>An approved command such as npm test runs whatever the project defines, so approve with care. File edits still happen without asking.</p>
      </div>
      <div className="secret">
        <button type="button" className="btn" disabled={pending} onClick={() => void onOpenAudit()}>
          Open audit log
        </button>
        <button
          type="button"
          className="btn danger"
          disabled={pending}
          onClick={() => {
            if (!window.confirm("Forget every command you chose to always allow?")) return;
            setNotice(null);
            void onClear().then((ok) => {
              if (ok) setNotice("Saved commands cleared");
            });
          }}
        >
          Forget approved commands
        </button>
      </div>
      {message ? (
        <p className="error">{message}</p>
      ) : notice !== null ? (
        <p className="meta" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
