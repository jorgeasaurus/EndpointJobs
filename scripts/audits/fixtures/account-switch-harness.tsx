import { useReducer, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { filterReducer, initialFilterState } from "@/components/job-board/filter-model";
import { useAccountBoard, useSavedJob } from "@/components/job-board/use-account-board";
import type { BoardListing } from "@/lib/board-page";

import { holdAccountReads, signIn, signOut } from "./stubs/switchable-account";

const root = document.getElementById("root");
if (!root) throw new Error("missing account switch harness root");

function Harness() {
  const [filters, dispatch] = useReducer(filterReducer, initialFilterState);
  const [jobId, setJobId] = useState("job-1");
  const board = useAccountBoard(filters, dispatch);
  const job = useSavedJob(jobId);

  // Each action commits before it returns, so a test can read the very next frame.
  const actions = {
    holdAccountReads,
    openJob: (nextJobId: string) => flushSync(() => setJobId(nextJobId)),
    search: (value: string) => flushSync(() => dispatch({ type: "setQuery", value })),
    signIn: (userId: string) => flushSync(() => signIn(userId)),
    signOut: () => flushSync(signOut),
    toggleBoardJob: (id: string) => flushSync(() => void board.toggleSaved({ id } as BoardListing)),
    toggleHideViewed: () => flushSync(board.toggleHideViewed),
    toggleOpenJob: () => flushSync(() => void job.toggle())
  };
  const state = {
    hideViewed: board.hideViewed,
    savedOnly: board.savedOnly,
    savedIds: [...board.savedIds],
    viewedIds: [...board.viewedIds],
    jobSaved: job.saved
  };

  return (
    <pre
      ref={() => {
        Object.assign(window, { account: { ...actions, read: () => state } });
      }}
    >
      {JSON.stringify(state)}
    </pre>
  );
}

createRoot(root).render(<Harness />);
