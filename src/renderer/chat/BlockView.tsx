import type { Answers } from "../../shared/ipc.js";
import { Markdown } from "../markdown/Markdown.js";
import type { ModelChoice } from "../state.js";
import { Bot } from "./Bot.js";
import { FlyingBird } from "./FlyingBird.js";
import type { ChatFruit } from "./fruits.js";
import { PlanCard } from "./PlanCard.js";
import { QuestionForm } from "./QuestionForm.js";
import type { Block } from "./segments.js";
import { SubagentCard } from "./SubagentCard.js";
import { ToolStrip } from "./ToolStrip.js";

export function BlockView({
  block,
  liveId,
  models,
  selectedModel,
  stopping,
  waiting,
  fruit,
  speaker = "Mango",
  onAnswer,
  onSkip,
}: {
  block: Block;
  liveId: string | null;
  models: readonly ModelChoice[];
  selectedModel: string;
  stopping: boolean;
  waiting: boolean;
  fruit: ChatFruit;
  speaker?: string;
  onAnswer?: (questionId: string, answers: Answers) => Promise<string | null>;
  onSkip?: (questionId: string) => Promise<string | null>;
}) {
  if (block.kind === "question") {
    if (onAnswer === undefined || onSkip === undefined) return null;
    const item = block.item;
    return (
      <QuestionForm
        {...(item.title !== undefined ? { title: item.title } : {})}
        questions={item.questions}
        answers={item.answers}
        open={item.open}
        skipped={item.skipped}
        cancelled={item.cancelled}
        onAnswer={(answers) => onAnswer(item.questionId, answers)}
        onSkip={() => onSkip(item.questionId)}
      />
    );
  }
  if (block.kind === "plan") {
    return <PlanCard markdown={block.plan} truncated={block.item.truncated === true} />;
  }
  if (block.kind === "subagent") {
    return (
      <SubagentCard
        item={block.item}
        live={block.agentId !== null && block.agentId === liveId}
        models={models}
        selectedModel={selectedModel}
      />
    );
  }
  if (block.kind === "tools") {
    return (
      <div className="tool-row">
        <ToolStrip tools={block.tools} live={block.agentId !== null && block.agentId === liveId} />
      </div>
    );
  }
  if (block.kind === "user") {
    return (
      <div className="bubble from-user">
        <Bot kind="user" />
        <div>
          <div className="who">You</div>
          <p>{block.item.text}</p>
        </div>
      </div>
    );
  }
  const agent = block.agent;
  const live = agent.id === liveId;
  const running = live && !stopping && !waiting;
  const status = live ? (stopping ? "stopping" : waiting ? "waiting" : "streaming") : agent.status;
  const empty = block.text === "";
  const note = block.last && !live ? endNote(agent.status, empty) : null;
  if (empty && !(block.last && live) && note === null) return null;
  return (
    <div className="bubble from-agent">
      {block.header ? <Bot kind="agent" fruit={fruit} running={running} /> : <span aria-hidden="true" />}
      <div>
        {block.header ? (
          <div className="who">
            {speaker}
            {status === "done" ? null : (
              <span className="pill" data-status={live ? "running" : status}>
                {status}
              </span>
            )}
            {status === "streaming" ? <FlyingBird flying /> : null}
          </div>
        ) : null}
        {empty ? (
          live ? <p className="meta">{waiting ? "Waiting for an answer" : "Working…"}</p> : null
        ) : (
          <Markdown text={block.text} live={running && block.last} />
        )}
        {note !== null ? <p className="meta">{note}</p> : null}
      </div>
    </div>
  );
}

function endNote(status: "done" | "stopped" | "interrupted" | "error", empty: boolean): string | null {
  if (status === "interrupted") return "Interrupted when the app closed";
  if (!empty) return null;
  if (status === "stopped") return "Stopped";
  if (status === "error") return "The run failed";
  return null;
}
