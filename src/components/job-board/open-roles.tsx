import type { RefObject } from "react";

import { ResultsPanel, type ResultsPanelProps } from "./results-panel";
import type { BoardStatus } from "./use-board-results";

export function OpenRolesSection({
  board,
  resultsRef,
  ...panel
}: ResultsPanelProps & {
  board: { retry: () => void; status: BoardStatus };
  resultsRef: RefObject<HTMLElement | null>;
}) {
  const busy = board.status === "loading" || board.status === "switching";

  return (
    <section aria-busy={busy} className="board-grid" id="open-roles" ref={resultsRef}>
      {busy ? <p className="sr-only">Loading results</p> : null}
      {board.status === "error" ? (
        <p className="board-query-error" role="alert">
          Results did not refresh.
          <button type="button" onClick={board.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {board.status === "switching" ? null : <ResultsPanel {...panel} />}
    </section>
  );
}
