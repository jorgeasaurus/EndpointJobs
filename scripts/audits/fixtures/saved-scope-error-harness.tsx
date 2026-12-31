import { createRoot } from "react-dom/client";
import { useMemo, useRef, useState } from "react";

import { presentBoardResults } from "@/lib/account/records";
import type { BoardPage } from "@/lib/board-page";
import { initialFilterState } from "@/components/job-board/filter-model";
import { OpenRolesSection } from "@/components/job-board/open-roles";
import { useBoardPage } from "@/components/job-board/use-board-results";

const pageNode = document.getElementById("board-page");
const root = document.getElementById("root");
if (!pageNode || !root) throw new Error("missing saved-scope harness nodes");

const initialPage = JSON.parse(pageNode.textContent ?? "") as BoardPage;
const initialFilterKey = JSON.stringify(initialFilterState);

window.fetch = async (input) => {
  const url = String(input);
  if (url.includes("/api/board/saved")) {
    return new Response("saved board failed", { status: 500 });
  }
  return new Response("unexpected board request", { status: 500 });
};

function Harness() {
  const [savedOnly, setSavedOnly] = useState(false);
  const resultsRef = useRef<HTMLElement>(null);
  const saved = useMemo(
    () => (savedOnly ? { kind: "session" as const, token: "1" } : { kind: "off" as const }),
    [savedOnly]
  );
  const board = useBoardPage(initialPage, initialFilterState, 1, initialFilterKey, saved);
  const savedIds = new Set<string>();
  const viewedIds = new Set<string>();
  const results = presentBoardResults({
    ...board.page,
    hideViewed: false,
    loading: board.status === "loading" || board.status === "switching",
    pendingScope: board.status === "switching",
    requestedPage: 1,
    savedIds,
    savedOnly: savedOnly && board.showsSaved,
    viewedIds
  });

  return (
    <OpenRolesSection
      account={{
        hideViewed: false,
        savedIds,
        savedOnly,
        signedIn: true,
        toggleHideViewed: () => undefined,
        toggleSaved: async () => undefined,
        viewedIds
      }}
      board={board}
      dispatch={() => undefined}
      filters={initialFilterState}
      headingFilters={initialFilterState}
      onPageChange={() => undefined}
      onToggleSavedOnly={() => setSavedOnly((current) => !current)}
      results={results}
      resultsRef={resultsRef}
      selectedJobIds={new Set()}
      toggleComparison={() => undefined}
    />
  );
}

createRoot(root).render(<Harness />);
