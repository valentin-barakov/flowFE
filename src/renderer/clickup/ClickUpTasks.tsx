import { useEffect, useState } from "react";
import {
  CLICKUP_COLUMNS,
  clickupColumn,
  clickupReady,
  clickupTaskUrlFor,
  workspaceLabel,
  type ClickupColumn,
} from "../../shared/clickup.js";
import { summaryTicket } from "../../shared/implement.js";
import type { ClickupStatus, ClickupTask } from "../../shared/ipc.js";
import type { ImplementInput } from "../implement/types.js";
import { ImplementSettingsButton } from "../implement/ImplementSettingsButton.js";
import { useImplementClick } from "../implement/use-implement-click.js";
import { TicketBoard } from "../jira/TicketBoard.js";

function implementInput(task: ClickupTask): ImplementInput {
  return {
    summary: summaryTicket({
      source: "clickup",
      key: task.id,
      url: clickupTaskUrlFor(task.id),
      title: task.name,
      status: task.status,
    }),
    load: () => window.flow.invoke("flow:clickup.ticket", { id: task.id }),
  };
}

type Load =
  | { kind: "loading" }
  | { kind: "ready"; tasks: ClickupTask[]; next: string | null }
  | { kind: "error"; message: string; retryable: boolean };

type ClickUpTasksProps = {
  status: ClickupStatus | null;
  onBack: () => void;
  onSetup: () => void;
  onImplement: (input: ImplementInput) => Promise<string | null>;
  settingsOpen: boolean;
  onImplementSettings: () => void;
};

export function ClickUpTasks({ status, onBack, onSetup, onImplement, settingsOpen, onImplementSettings }: ClickUpTasksProps) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { busyId, click } = useImplementClick(onImplement, setNotice);
  const ready = clickupReady(status);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoad({ kind: "loading" });
    setNotice(null);
    void window.flow.invoke("flow:clickup.tasks", {}).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoad({
          kind: "error",
          message: result.error.message,
          retryable: result.error.retryable,
        });
        return;
      }
      setLoad({ kind: "ready", tasks: result.value.tasks, next: result.value.nextPage ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [ready, attempt]);

  async function loadMore(page: string): Promise<void> {
    setLoadingMore(true);
    setNotice(null);
    const result = await window.flow.invoke("flow:clickup.tasks", { page });
    setLoadingMore(false);
    if (!result.ok) {
      setNotice(result.error.message);
      return;
    }
    const next = result.value;
    setLoad((current) => {
      if (current.kind !== "ready") return current;
      const seen = new Set(current.tasks.map((task) => task.id));
      return {
        kind: "ready",
        tasks: [...current.tasks, ...next.tasks.filter((task) => !seen.has(task.id))],
        next: next.nextPage ?? null,
      };
    });
  }

  async function openTask(id: string): Promise<void> {
    setNotice(null);
    const result = await window.flow.invoke("flow:clickup.open", { id });
    if (!result.ok) setNotice(result.error.message);
  }

  const label = workspaceLabel(status);

  function tasksBody() {
    if (status === null) {
      return (
        <p className="tickets-empty" role="status">
          Loading…
        </p>
      );
    }
    if (!ready) {
      return (
        <div className="tickets-empty">
          <p>ClickUp is not set up.</p>
          <button type="button" className="btn primary" onClick={onSetup}>
            Open Setup
          </button>
        </div>
      );
    }
    if (load.kind === "loading") {
      return (
        <p className="tickets-empty" role="status">
          Loading tasks…
        </p>
      );
    }
    if (load.kind === "error") {
      return (
        <div className="tickets-empty">
          <p role="alert">{load.message}</p>
          {load.retryable ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => setAttempt((count) => count + 1)}
            >
              Retry
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={onSetup}>
              Open Setup
            </button>
          )}
        </div>
      );
    }
    if (load.tasks.length === 0 && load.next === null) {
      return <p className="tickets-empty">No open tasks are assigned to you.</p>;
    }
    const columns: Record<ClickupColumn, ClickupTask[]> = {
      todo: [],
      progress: [],
      review: [],
      testing: [],
      qaPassed: [],
    };
    for (const task of load.tasks) {
      columns[clickupColumn(task.status, task.statusCategory)].push(task);
    }
    return (
      <TicketBoard
        order={CLICKUP_COLUMNS}
        columns={columns}
        next={load.next}
        loadingMore={loadingMore}
        onLoadMore={(page) => void loadMore(page)}
        renderCard={(task) => {
          return (
            <li key={task.id} className="ticket-card">
              <button
                type="button"
                className="ticket"
                title="Open in the browser"
                onClick={() => void openTask(task.id)}
              >
                <span className="ticket-key">{task.id}</span>
                <span className="ticket-summary">{task.name}</span>
                <span className="ticket-meta">
                  {task.status !== "" ? <span className="ticket-chip">{task.status}</span> : null}
                  {task.list !== "" ? <span className="ticket-chip">{task.list}</span> : null}
                </span>
              </button>
              <button
                type="button"
                className="btn"
                disabled={busyId !== null}
                title="Fill the Implement prompt with this task"
                onClick={() => void click(task.id, implementInput(task))}
              >
                {busyId === task.id ? "Loading…" : "Implement"}
              </button>
            </li>
          );
        }}
      />
    );
  }

  return (
    <section className="tickets" aria-label="ClickUp tasks">
      <div className="tickets-head">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        <div className="titles">
          <h2>ClickUp</h2>
          <span className="meta">Assigned to you, not done</span>
        </div>
        <div className="spacer">
          {label !== "" ? <span className="meta">{label}</span> : null}
          {ready ? (
            <button
              type="button"
              className="btn"
              disabled={load.kind === "loading" || loadingMore}
              onClick={() => setAttempt((count) => count + 1)}
            >
              Refresh
            </button>
          ) : null}
          <ImplementSettingsButton open={settingsOpen} onClick={onImplementSettings} />
          <button type="button" className="btn" onClick={onSetup}>
            Setup
          </button>
        </div>
      </div>
      {notice ? (
        <p className="error tickets-notice" role="alert">
          {notice}
        </p>
      ) : null}
      <div className="tickets-body">{tasksBody()}</div>
    </section>
  );
}
