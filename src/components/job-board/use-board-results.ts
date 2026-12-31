"use client";

import { useEffect, useRef, useState } from "react";

import type { AccountSource } from "@/lib/auth/session";
import type { BoardMapJob, BoardPage } from "@/lib/board-page";
import { isKnownCrawler } from "@/lib/known-crawler";
import type { FilterState } from "./filter-model";
import { filterStateFromSearchParams, filterStateToBoardSearchParams } from "./filter-url";

const boardFilterDebounceMs = 200;
const savedBoardPath = "/api/board/saved";

export type BoardSavedQuery =
  | { kind: "off" }
  | { kind: "session"; token: string }
  | { kind: "fixture"; ids: readonly string[] };

export function savedBoardQuery(account: {
  accountKind: AccountSource["kind"];
  savedIds: ReadonlySet<string>;
  savedOnly: boolean;
  savedToken: string;
}): BoardSavedQuery {
  if (account.accountKind === "none" || !account.savedOnly) return { kind: "off" };
  if (account.accountKind === "fixture") return { kind: "fixture", ids: [...account.savedIds] };
  return { kind: "session", token: account.savedToken };
}

export function boardResultsRequest(filters: FilterState, page: number, saved: BoardSavedQuery) {
  const params = filterStateToBoardSearchParams(filters, page);
  if (saved.kind === "off") return { path: "/api/board", params };
  params.set("saved", "1");
  if (saved.kind === "fixture") params.set("e2e-saved", saved.ids.join(","));
  return { path: savedBoardPath, params };
}

/** Waits for a pause in typing. Every other filter applies at once. */
export function useDebouncedFilters(filters: FilterState) {
  const [debounced, setDebounced] = useState(filters);
  const previousFilters = useRef(filters);

  useEffect(() => {
    const previous = previousFilters.current;
    const typed = previous.query !== filters.query || previous.locationQuery !== filters.locationQuery;
    previousFilters.current = filters;
    const timer = window.setTimeout(() => setDebounced(filters), typed ? boardFilterDebounceMs : 0);
    return () => window.clearTimeout(timer);
  }, [filters]);

  return debounced;
}

export function boardUsesInitialPage(isInitial: boolean, userAgent: string) {
  return isInitial || isKnownCrawler(userAgent);
}

type FetchState<Payload> = {
  status: "idle" | "loading" | "ready" | "error";
  /** The last good response. It stays while a newer request loads or after one fails. */
  loaded: { url: string; payload: Payload } | null;
};

/** `saved` is part of the key because saving a job changes the answer but not the URL. */
function useBoardFetch<Payload>(url: string | null, saved: BoardSavedQuery, fields: readonly (keyof Payload)[]) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<FetchState<Payload> & { key: string }>({ key: "", status: "idle", loaded: null });
  const key = `${url} ${saved.kind === "session" ? saved.token : ""} ${attempt}`;

  useEffect(() => {
    if (url === null) return undefined;
    const controller = new AbortController();
    fetchFields(url, fields, controller.signal).then(
      (payload) => {
        if (!controller.signal.aborted) setState({ key, status: "ready", loaded: { url, payload } });
      },
      () => {
        if (!controller.signal.aborted) setState(({ loaded }) => ({ key, status: "error", loaded }));
      }
    );
    return () => controller.abort();
  }, [fields, key, url]);

  const status = url === null ? "idle" : state.key === key ? state.status : "loading";
  return { status, loaded: state.loaded, retry: () => setAttempt((current) => current + 1) };
}

/** Rejects a payload without `fields`, which an open tab gets after a deploy changes the API. */
async function fetchFields<Payload>(url: string, fields: readonly (keyof Payload)[], signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Board query failed (${response.status})`);
  const payload: Payload = await response.json();
  if (fields.some((field) => payload[field] === undefined)) throw new Error("Board query returned an unexpected payload");
  return payload;
}

const boardPageFields = [
  "jobs",
  "metrics",
  "page",
  "pageSize",
  "total",
  "trackedJobsCount",
  "workplaceCounts"
] as const satisfies readonly (keyof BoardPage)[];

/** "switching" means Saved jobs only was toggled, so the last page answers a different question. */
export type BoardStatus = "ready" | "loading" | "switching" | "error";

export function useBoardPage(
  initialPage: BoardPage,
  filters: FilterState,
  page: number,
  initialFilterKey: string,
  saved: BoardSavedQuery
) {
  const isInitial = JSON.stringify(filters) === initialFilterKey && page === 1 && saved.kind === "off";
  const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const { path, params } = boardResultsRequest(filters, page, saved);
  const url = boardUsesInitialPage(isInitial, userAgent) ? null : `${path}?${params}`;
  const { status, loaded, retry } = useBoardFetch<BoardPage>(url, saved, boardPageFields);
  // A failed switch keeps the previous scope, so its jobs and the toggle stay on screen beside the error.
  const showsSaved = loaded !== null && loaded.url.startsWith(savedBoardPath);
  const switching = showsSaved !== (saved.kind !== "off");
  const result = { retry, showsSaved, status: boardStatus(status, switching) };
  if (status === "idle" || !loaded) return { ...result, page: initialPage, loadedFilters: undefined };
  return { ...result, page: loaded.payload, loadedFilters: filtersFromUrl(loaded.url) };
}

function boardStatus(status: FetchState<BoardPage>["status"], switching: boolean): BoardStatus {
  if (status === "idle") return "ready";
  return status === "loading" && switching ? "switching" : status;
}

function filtersFromUrl(url: string) {
  return filterStateFromSearchParams(new URLSearchParams(url.slice(url.indexOf("?"))));
}

const boardMapFields = ["jobs"] as const;

export type BoardMap =
  | { status: "idle" | "loading" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; jobs: BoardMapJob[] };

export function useBoardMap(filters: FilterState, enabled: boolean, saved: BoardSavedQuery): BoardMap {
  const { path, params } = boardResultsRequest(filters, 1, saved);
  const url = enabled ? `${path}/map?${params}` : null;
  const { status, loaded, retry } = useBoardFetch<{ jobs: BoardMapJob[] }>(url, saved, boardMapFields);
  if (status === "ready" && loaded) return { status, jobs: loaded.payload.jobs };
  if (status === "error") return { status, retry };
  return { status: status === "idle" ? "idle" : "loading" };
}
