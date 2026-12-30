import { useEffect, useRef, useState } from "react";
import { filterRepoNames, mentionQuery } from "../../shared/mention.js";
import type { ProviderId } from "../../shared/providers.js";
import { filterSkills, skillQuery } from "../../shared/skill-command.js";
import { useSkillMenu } from "./use-skill-menu.js";

type MentionComposerProps = {
  id: string;
  value: string;
  /** Repos `@` offers. Empty turns `@` off. */
  repos: readonly string[];
  /** Chats whose skills `/` offers. Empty means the workspace's and the user's. */
  skillChats: readonly string[];
  /** The agent the window shows for the chat. `/` lists the skills that agent finds. */
  provider: ProviderId;
  disabled: boolean;
  placeholder: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
};

type Option = { label: string; detail: string };

export function MentionComposer({
  id,
  value,
  repos,
  skillChats,
  provider,
  disabled,
  placeholder,
  autoFocus = false,
  onChange,
  onSend,
}: MentionComposerProps) {
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const caretAfter = useRef<number | null>(null);
  const mention = open ? mentionQuery(value, caret) : null;
  const slash = open && mention === null ? skillQuery(value, caret) : null;
  const skills = useSkillMenu(skillChats, provider, slash !== null);
  const query = mention ?? slash;
  const matches: Option[] =
    mention !== null
      ? filterRepoNames(repos, mention.query).map((name) => ({ label: `@${name}`, detail: "" }))
      : slash !== null
        ? filterSkills(skills, slash.query).map((skill) => ({
            label: `/${skill.name}`,
            detail: `${skill.from} · ${skill.description}`,
          }))
        : [];
  const shown = query !== null && matches.length > 0;
  const active = Math.min(selected, Math.max(matches.length - 1, 0));
  const listId = `${id}-mentions`;
  const activeId = shown ? `${id}-option-${active}` : undefined;

  useEffect(() => {
    const node = area.current;
    const cursor = caretAfter.current;
    if (node === null || cursor === null) return;
    caretAfter.current = null;
    node.setSelectionRange(cursor, cursor);
  }, [value]);

  useEffect(() => {
    if (activeId !== undefined) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  useEffect(() => {
    if (!autoFocus) return;
    const node = area.current;
    if (node === null) return;
    const end = node.value.length;
    node.focus();
    node.setSelectionRange(end, end);
    setCaret(end);
    setOpen(true);
  }, [autoFocus]);

  function choose(label: string): void {
    if (query === null) return;
    const inserted = `${label} `;
    const next = `${value.slice(0, query.start)}${inserted}${value.slice(caret)}`;
    caretAfter.current = query.start + inserted.length;
    onChange(next);
    setCaret(caretAfter.current);
    setOpen(false);
  }

  return (
    <div className="mention">
      {shown ? (
        <ul className="mention-list" id={listId} role="listbox">
          {matches.map((option, index) => (
            <li
              key={option.label}
              id={`${id}-option-${index}`}
              role="option"
              className={index === active ? "mention-hit active" : "mention-hit"}
              aria-selected={index === active}
              title={option.detail === "" ? undefined : option.detail}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option.label);
              }}
            >
              <span className="mention-name">{option.label}</span>
              {option.detail === "" ? null : (
                <span className="mention-detail">{option.detail}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <textarea
        ref={area}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={activeId}
        rows={2}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart ?? event.target.value.length);
          setOpen(true);
          setSelected(0);
        }}
        onKeyUp={(event) => setCaret((event.target as HTMLTextAreaElement).selectionStart ?? 0)}
        onClick={(event) => {
          setCaret(event.currentTarget.selectionStart ?? 0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (shown && event.key === "ArrowDown") {
            event.preventDefault();
            if (matches.length === 0) return;
            setSelected((active + 1) % matches.length);
            return;
          }
          if (shown && event.key === "ArrowUp") {
            event.preventDefault();
            if (matches.length === 0) return;
            setSelected((active - 1 + matches.length) % matches.length);
            return;
          }
          if (shown && (event.key === "Tab" || event.key === "Enter")) {
            const option = matches[active];
            if (option === undefined) return;
            event.preventDefault();
            choose(option.label);
            return;
          }
          if (event.key === "Escape") {
            setOpen(false);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!disabled) onSend();
          }
        }}
        onBlur={() => setOpen(false)}
      />
    </div>
  );
}
