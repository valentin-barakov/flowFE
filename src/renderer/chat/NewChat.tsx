import type { GroupPrompt } from "../state.js";
import { GroupWorktreeDialog } from "./GroupWorktreeDialog.js";
import { MentionComposer } from "./MentionComposer.js";

type NewChatProps = {
  repos: readonly string[];
  draft: string;
  notice: string | null;
  pending: boolean;
  pickFolder: boolean;
  onDraft: (draft: string) => void;
  onSend: () => void;
  group: GroupPrompt | null;
  onGroupCreate: (branch: string) => Promise<string | null>;
  onGroupCancel: () => void;
};

export function NewChat({
  repos,
  draft,
  notice,
  pending,
  pickFolder,
  onDraft,
  onSend,
  group,
  onGroupCreate,
  onGroupCancel,
}: NewChatProps) {
  return (
    <section className="home">
      <div className="titles">
        <h2>New chat</h2>
        <p className="lead">
          {pickFolder
            ? "Type the folder name after @, pick it from the list, then Send."
            : "Type @ and a repo name. Add more @repos to work in several at once."}
        </p>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) onSend();
        }}
      >
        <label className="sr" htmlFor="home-draft">
          Message
        </label>
        <MentionComposer
          id="home-draft"
          value={draft}
          repos={repos}
          disabled={pending}
          placeholder="Message a repo with @api"
          autoFocus={pickFolder}
          onChange={onDraft}
          onSend={onSend}
        />
        <button type="submit" className="btn primary" disabled={pending || draft.trim() === ""}>
          Send
        </button>
      </form>
      {group !== null ? (
        <GroupWorktreeDialog repos={group.repos} onClose={onGroupCancel} onCreate={onGroupCreate} />
      ) : null}
    </section>
  );
}
