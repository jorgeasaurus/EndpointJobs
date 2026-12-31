export const deleteAccountConfirmation = "delete my account";

export function deletionConfirmed(value: unknown) {
  return value === deleteAccountConfirmation;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type SavedJobSnapshot = {
  title: string;
  company: string;
  location: string;
  sourceUrl: string;
};

export function savedJobSnapshot({ title, company, location, sourceUrl }: SavedJobSnapshot): SavedJobSnapshot {
  return { title, company, location, sourceUrl };
}

type BoardView = {
  savedIds: ReadonlySet<string>;
  savedOnly: boolean;
  viewedIds: ReadonlySet<string>;
  hideViewed: boolean;
};

export function jobsForBoardView<T extends { id: string }>(jobs: readonly T[], view: BoardView) {
  // Saved jobs only is the shortlist. Hide viewed still applies while browsing,
  // but a saved role stays listed after it has been opened.
  if (view.savedOnly) return jobs.filter((job) => view.savedIds.has(job.id));
  return jobs.filter((job) => !view.hideViewed || !view.viewedIds.has(job.id));
}

export function presentBoardResults<T extends { id: string }>(input: BoardView & {
  jobs: readonly T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  pendingScope: boolean;
  loading: boolean;
  requestedPage: number;
}) {
  const { jobs, pageSize } = input;
  const viewingSaved = input.savedOnly && !input.pendingScope;
  const listedJobs = jobsForBoardView(jobs, { ...input, savedOnly: viewingSaved });
  const droppedOnPage = viewingSaved ? jobs.length - listedJobs.length : 0;
  const totalJobs = Math.max(0, input.total - droppedOnPage);
  const totalPages = viewingSaved ? Math.max(1, Math.ceil(totalJobs / pageSize)) : input.totalPages;
  const currentPage = input.loading ? input.requestedPage : Math.min(input.page, totalPages);
  const pageStartIndex = (currentPage - 1) * pageSize;

  return {
    currentPage,
    listedJobs,
    pageEnd: Math.min(pageStartIndex + pageSize, totalJobs),
    pageStart: totalJobs === 0 ? 0 : pageStartIndex + 1,
    totalJobs,
    totalPages,
    viewingSaved
  };
}
