import { GROUP_MAX_REPOS } from "../../shared/ipc.js";
import { findMentions } from "../../shared/mention.js";
import type { ProviderId } from "../../shared/providers.js";
import type { GroupPrompt, WorktreePrompt } from "../state.js";
import { agentOptionLabel, type AgentOption } from "./chat-agent.js";
import { GroupWorktreeDialog } from "./GroupWorktreeDialog.js";
import { MentionComposer } from "./MentionComposer.js";
import { RunInWorktreeDialog } from "./RunInWorktreeDialog.js";

type NewChatProps = {
  repos: readonly string[];
  draft: string;
  notice: string | null;
  pending: boolean;
  pickFolder: boolean;
  useWorktree: boolean;
  onDraft: (draft: string) => void;
  onSend: () => void;
  onUseWorktree: (on: boolean) => void;
  agent: ProviderId;
  agentOptions: AgentOption[];
  onAgent: (provider: ProviderId) => void;
  group: GroupPrompt | null;
  groupBranch: string;
  onGroupCreate: (branch: string) => Promise<string | null>;
  onGroupCancel: () => void;
  worktree: WorktreePrompt | null;
  worktreeBranch: string;
  hideWorktreeBranch: boolean;
  onWorktreeCreate: (branch: string) => Promise<string | null>;
  onWorktreeCancel: () => void;
};

export function NewChat({
  repos,
  draft,
  notice,
  pending,
  pickFolder,
  useWorktree,
  onDraft,
  onSend,
  onUseWorktree,
  agent,
  agentOptions,
  onAgent,
  group,
  groupBranch,
  onGroupCreate,
  onGroupCancel,
  worktree,
  worktreeBranch,
  hideWorktreeBranch,
  onWorktreeCreate,
  onWorktreeCancel,
}: NewChatProps) {
  const mentioned = [...new Set(findMentions(draft).map((hit) => hit.name))]
    .filter((name) => repos.includes(name))
    .slice(0, GROUP_MAX_REPOS);
  return (
    <section className="home">
      <div className="titles">
        <h2>New chat</h2>
        <p className="lead">
          {pickFolder
            ? "Type the folder name after @, pick it from the list, then Send. Type / to use a skill."
            : "Type @ and a repo name. Add more @repos to work in several at once. Type / to use a skill."}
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
          skillChats={mentioned}
          provider={agent}
          disabled={pending}
          placeholder="Message a repo with @api"
          autoFocus={pickFolder}
          onChange={onDraft}
          onSend={onSend}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={useWorktree}
            disabled={pending}
            onChange={(event) => onUseWorktree(event.target.checked)}
          />
          Run in new worktree
        </label>
        <label className="check">
          Agent
          <select
            className="model-picker"
            value={agent}
            disabled={pending}
            onChange={(event) => onAgent(event.target.value as ProviderId)}
          >
            {agentOptions.map((option) => (
              <option key={option.id} value={option.id} disabled={!option.ready && option.id !== agent}>
                {agentOptionLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn primary" disabled={pending || draft.trim() === ""}>
          Send
        </button>
      </form>
      {group !== null ? (
        <GroupWorktreeDialog
          repos={group.repos}
          busyRepo={group.busyRepo}
          initialBranch={groupBranch}
          onClose={onGroupCancel}
          onCreate={onGroupCreate}
        />
      ) : null}
      {worktree !== null ? (
        <RunInWorktreeDialog
          repo={worktree.repo}
          busy={worktree.busy}
          initialBranch={worktreeBranch}
          hideBranch={hideWorktreeBranch}
          onClose={onWorktreeCancel}
          onCreate={onWorktreeCreate}
        />
      ) : null}
    </section>
  );
}
