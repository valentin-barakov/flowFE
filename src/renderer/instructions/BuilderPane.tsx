import { useEffect, useMemo, useState } from "react";
import { draftFile, type InstructionDraft, type InstructionDraftShape, type InstructionKind, type InstructionScope, type InstructionTool } from "../../shared/instruction-draft.js";
import { BlockView } from "../chat/BlockView.js";
import { buildBlocks } from "../chat/segments.js";
import { useStickToBottom } from "../chat/use-stick-to-bottom.js";
import { OpenFileProvider } from "../markdown/open-file-context.js";
import { useOpenFile } from "../markdown/use-open-file.js";
import { modelChoices } from "../setup/Setup.js";
import { isBusyState, type Item } from "../state.js";
import type { BuilderApi, BuilderSave } from "./builder-api.js";
import { ScopeSwitch } from "./editor-parts.js";
import { InstructionPreview } from "./InstructionPreview.js";

const EXAMPLES: Record<InstructionKind, readonly string[]> = {
  skill: ["A skill that reviews a pull request against our checklist", "A skill that writes a release note from merged pull requests"],
  rule: ["A rule that keeps React components small and typed", "A rule that blocks default exports in src/renderer"],
};

const EDIT_EXAMPLES: readonly string[] = [
  "Make it shorter and keep every requirement",
  "Rewrite the description so the agent picks it at the right time",
];

type BuilderPaneProps = {
  name: string;
  kind: InstructionKind;
  /** Whose files the builder writes. */
  tool: InstructionTool;
  /** The saved file this builder changes, or null when it writes a new one. */
  editing: string | null;
  /** The saved file named by `editing`, previewed until there is a proposal. */
  current: InstructionDraftShape | null;
  api: BuilderApi;
  scope: InstructionScope;
  showScope: boolean;
  onScope: (scope: InstructionScope) => void;
  /** An item with the draft's name already exists in the chosen scope. */
  replaces: boolean;
  /** A repo file with the same name exists and wins over a workspace save. */
  shadowed: boolean;
  /** The proposal on screen is the one that was just saved for this scope. */
  saved: boolean;
  /** Closing would drop a busy chat or a proposal that is not saved for this scope. */
  unsaved: boolean;
  onSave: BuilderSave;
  onEditManually: (draft: InstructionDraft) => void;
  onClose: () => void;
};

export function BuilderPane(props: BuilderPaneProps) {
  const { name, kind, api, scope } = props;
  const slice = api.slice(name);
  const busy = isBusyState(slice.chatState);
  const waiting = slice.chatState === "awaitingAnswer";
  const proposal = slice.proposal;
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  // Untouched, the builder follows the app model, the same as main does.
  const shownModel = picked ?? api.defaultModel;
  const choices = modelChoices(api.models, shownModel === "" ? null : shownModel);
  const files = useOpenFile(name);
  const { threadRef, onScroll } = useStickToBottom(slice.items, slice.chatState);
  const blocks = useMemo(() => buildBlocks(slice.items), [slice.items]);
  const liveId = busy ? lastAgentId(slice.items) : null;
  useEffect(() => {
    setMessage(null);
  }, [proposal, scope]);
  const noun = kind === "skill" ? "skill" : "rule";
  const editing = props.editing;
  const scopeLabel = scope === "workspace" ? "Workspace folder" : "This repo";

  async function send(value: string): Promise<void> {
    const trimmed = value.trim();
    if (trimmed === "" || busy) return;
    setText("");
    const failure = await api.send(name, trimmed);
    if (failure !== null) setText(trimmed);
  }

  async function save(): Promise<void> {
    if (proposal === null || saving) return;
    setSaving(true);
    setMessage(null);
    const outcome = await props.onSave(proposal);
    setSaving(false);
    if (outcome === null) return;
    setMessage(
      outcome.ok
        ? { kind: "ok", text: outcome.pending ? "Saved. It applies to the next message." : "Saved." }
        : { kind: "error", text: outcome.message },
    );
  }

  async function changeModel(model: string): Promise<void> {
    if (model === "" || model === shownModel || changing) return;
    setChanging(true);
    setModelError(null);
    const failure = await api.setModel(name, model);
    setChanging(false);
    if (failure === null) setPicked(model);
    else setModelError(failure);
  }

  function close(): void {
    if (props.unsaved && !window.confirm("Close the builder? The draft is not saved.")) return;
    props.onClose();
  }

  return (
    <div className="builder">
      <section className="builder-chat" aria-label={editing === null ? `New ${noun} chat` : `Edit ${noun} chat`}>
        <div className="builder-head">
          <h2>{editing === null ? `New ${noun} with AI` : `Edit ${editing} with AI`}</h2>
          <label className="sr" htmlFor={`builder-model-${name}`}>
            Model
          </label>
          <select
            id={`builder-model-${name}`}
            className="model-picker"
            title="Applies from the next message in this chat"
            value={shownModel}
            disabled={busy || changing || choices.length === 0}
            onChange={(event) => void changeModel(event.target.value)}
          >
            {choices.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={close}>
            Close
          </button>
        </div>
        {modelError !== null ? (
          <p className="error" role="alert">
            {modelError}
          </p>
        ) : null}
        {slice.banner ? (
          <div className="banners">
            <div className="banner" role="status">
              <strong>{slice.banner.title}</strong>
              {slice.banner.body}
              <span className="actions">
                <button type="button" className="btn" onClick={() => api.dismissBanner(name)}>
                  Dismiss
                </button>
              </span>
            </div>
          </div>
        ) : null}
        <OpenFileProvider markdown={files.markdown} code={files.code}>
          <div className="thread" ref={threadRef} aria-label="Conversation" onScroll={onScroll}>
            {slice.items.length === 0 ? (
              <div className="builder-examples">
                <p className="meta">
                  {editing === null
                    ? `Say what the ${noun} should do. For example:`
                    : `Say what to change in ${editing}. For example:`}
                </p>
                {(editing === null ? EXAMPLES[kind] : EDIT_EXAMPLES).map((example) => (
                  <button
                    key={example}
                    type="button"
                    className="btn"
                    onClick={() => void send(example)}
                  >
                    {example}
                  </button>
                ))}
              </div>
            ) : (
              blocks.map((block) => (
                <BlockView
                  key={block.key}
                  block={block}
                  liveId={liveId}
                  models={[]}
                  selectedModel=""
                  stopping={slice.chatState === "stopping"}
                  waiting={waiting}
                  fruit="mango"
                  onAnswer={(questionId, answers) => api.answer(name, questionId, answers)}
                  onSkip={(questionId) => api.skip(name, questionId)}
                />
              ))
            )}
          </div>
        </OpenFileProvider>
        {files.message !== null ? <p className="notice" role="status">{files.message}</p> : null}
        {waiting ? <p className="notice">The agent is waiting for an answer.</p> : null}
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send(text);
          }}
        >
          <label className="sr" htmlFor={`builder-${name}`}>
            Message
          </label>
          <textarea
            id={`builder-${name}`}
            rows={2}
            placeholder={editing === null ? `Describe the ${noun}` : "Describe the change"}
            value={text}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              void send(text);
            }}
          />
          {busy ? (
            <button type="button" className="btn danger" disabled={slice.chatState === "stopping"} onClick={() => void api.stop(name)}>
              {slice.chatState === "stopping" ? "Stopping…" : "Stop"}
            </button>
          ) : (
            <button type="submit" className="btn primary" disabled={text.trim() === ""}>
              Send
            </button>
          )}
        </form>
      </section>
      <section className="builder-side" aria-label="Preview">
        {props.showScope ? <ScopeSwitch scope={scope} disabled={saving} onScope={props.onScope} /> : null}
        {proposal === null ? (
          props.current === null ? (
            <p className="meta">The draft appears here. Nothing is saved until you click Save.</p>
          ) : (
            <>
              <p className="meta">The saved {noun}. A draft replaces it here, and nothing changes until you click Save.</p>
              <InstructionPreview draft={props.current} scopeLabel={scopeLabel} tool={props.tool} />
            </>
          )
        ) : (
          <>
            <InstructionPreview draft={proposal} scopeLabel={scopeLabel} tool={props.tool} />
            {props.replaces ? <p className="warn">Saving replaces the existing {noun} at {draftFile(proposal, props.tool)}.</p> : null}
            {scope === "workspace" && props.shadowed ? (
              <p className="warn">This repo has its own {noun} with that name. It wins in this repo.</p>
            ) : null}
            {message ? (
              <p className={message.kind === "ok" ? "meta" : "error"} role={message.kind === "ok" ? "status" : "alert"}>
                {message.text}
              </p>
            ) : null}
            <div className="actions">
              <button type="button" className="btn primary" disabled={saving || busy || props.saved} onClick={() => void save()}>
                {props.saved ? "Saved" : "Save"}
              </button>
              <button type="button" className="btn" disabled={saving} onClick={() => props.onEditManually(proposal)}>
                Edit manually
              </button>
              <button type="button" className="btn" disabled={saving} onClick={() => api.clearProposal(name)}>
                Discard draft
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function lastAgentId(items: readonly Item[]): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.role === "agent") return item.id;
  }
  return null;
}
