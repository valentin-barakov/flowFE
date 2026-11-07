import { useMemo } from "react";
import { SIDE_AGENT_ID, type Item, type SideRole } from "../state.js";
import { BlockView } from "./BlockView.js";
import { Bot } from "./Bot.js";
import type { ChatFruit } from "./fruits.js";
import { buildBlocks } from "./segments.js";
import { useStickToBottom } from "./use-stick-to-bottom.js";

type SideThreadProps = {
  repoName: string;
  role: SideRole;
  items: Item[];
  fruit: ChatFruit;
  stopping: boolean;
  onStop: () => void;
};

export function SideThread(props: SideThreadProps) {
  const { threadRef, onScroll } = useStickToBottom(props.items);
  const blocks = useMemo(() => buildBlocks(props.items), [props.items]);
  const title = props.role === "review" ? "Reviewer" : "Architect";

  return (
    <section className="chat" aria-label={`${title} for ${props.repoName}`}>
      <div className="thread-head">
        <Bot kind="agent" fruit={props.fruit} running={!props.stopping} />
        <div className="titles">
          <h2>{title}</h2>
          <span className="meta">{props.repoName}</span>
        </div>
        <span className="spacer" />
        <button type="button" className="btn danger" disabled={props.stopping} onClick={props.onStop}>
          {props.stopping ? "Stopping…" : "Stop"}
        </button>
      </div>
      <div className="thread" ref={threadRef} aria-label={`${title} transcript`} onScroll={onScroll}>
        {blocks.map((block) => (
          <BlockView
            key={block.key}
            block={block}
            liveId={SIDE_AGENT_ID}
            models={[]}
            selectedModel=""
            stopping={props.stopping}
            waiting={false}
            fruit={props.fruit}
            speaker={title}
          />
        ))}
      </div>
    </section>
  );
}
