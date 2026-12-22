import type { ReactNode } from "react";

/** One column per entry of `order`, and the Load more button. The caller loads the rows and draws each card. */
export function TicketBoard<T, C extends string>({
  order,
  columns,
  renderCard,
  next,
  loadingMore,
  onLoadMore,
}: {
  order: readonly { id: C; label: string }[];
  columns: Record<C, T[]>;
  renderCard: (item: T) => ReactNode;
  next: string | null;
  loadingMore: boolean;
  onLoadMore: (page: string) => void;
}) {
  return (
    <>
      <div className="ticket-board">
        {order.map((column) => (
          <section
            key={column.id}
            className="ticket-column"
            aria-label={column.label}
          >
            <h3>
              {column.label}
              <span className="ticket-count">{columns[column.id].length}</span>
            </h3>
            {columns[column.id].length === 0 ? (
              <p className="ticket-column-empty">None</p>
            ) : (
              <ul className="ticket-list">
                {columns[column.id].map((item) => renderCard(item))}
              </ul>
            )}
          </section>
        ))}
      </div>
      {next !== null ? (
        <p className="actions">
          <button
            type="button"
            className="btn"
            disabled={loadingMore}
            onClick={() => onLoadMore(next)}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </p>
      ) : null}
    </>
  );
}
