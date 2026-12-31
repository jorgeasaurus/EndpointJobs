"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ZodMiniType } from "zod/mini";

import type { AccountSource } from "@/lib/auth/session";
import type { BoardMapJob, BoardPage } from "@/lib/board-page";
import { isKnownCrawler } from "@/lib/known-crawler";
import { boardMapSchema, boardPageSchema } from "./board-payload";
import type { FilterState } from "./filter-model";
import { filterStateToBoardSearchParams } from "./filter-url";

const boardFilterDebounceMs = 200;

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
  return { path: "/api/board/saved", params };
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

type BoardQuery = { attempt: number; filters: FilterState; page: number; saved: BoardSavedQuery };

type Endpoint<Payload> = { suffix: string; schema: ZodMiniType<Payload> };

const pageEndpoint: Endpoint<BoardPage> = { suffix: "", schema: boardPageSchema };
const mapEndpoint: Endpoint<{ jobs: BoardMapJob[] }> = { suffix: "/map", schema: boardMapSchema };

type Answer<Payload> = {
  /** The query that settled last, as JSON. */
  key: string;
  status: "ready" | "error";
  /** The last good response. It stays while a newer request loads or after one fails. */
  loaded: { payload: Payload; query: BoardQuery } | null;
  /** The board has moved on from this answer, so the same query is being asked again. */
  stale: boolean;
};

/** Asks again for every new `query` object, even an equal one: saving a job changes the answer, not the query. */
function useBoardFetch<Payload>(query: BoardQuery | null, endpoint: Endpoint<Payload>) {
  const [answer, setAnswer] = useState<Answer<Payload>>({ key: "", status: "ready", loaded: null, stale: false });
  const key = JSON.stringify(query);

  useEffect(() => {
    if (!query) return undefined;
    const controller = new AbortController();
    fetchPayload(query, endpoint, controller.signal).then(
      (payload) => {
        if (controller.signal.aborted) return;
        setAnswer({ key, status: "ready", loaded: { payload, query }, stale: false });
      },
      () => {
        if (controller.signal.aborted) return;
        setAnswer(({ loaded }) => ({ key, status: "error", loaded, stale: false }));
      }
    );
    return () => {
      controller.abort();
      setAnswer((settled) => ({ ...settled, stale: true }));
    };
  }, [endpoint, key, query]);

  const { loaded, stale } = answer;
  if (!query) return { loaded, stale: false, status: "idle" } as const;
  return { loaded, stale, status: answer.key === key ? answer.status : "loading" } as const;
}

async function fetchPayload<Payload>(query: BoardQuery, { suffix, schema }: Endpoint<Payload>, signal: AbortSignal) {
  const { path, params } = boardResultsRequest(query.filters, query.page, query.saved);
  const response = await fetch(`${path}${suffix}?${params}`, { signal });
  if (!response.ok) throw new Error(`Board query failed (${response.status})`);
  return schema.parse(await response.json());
}

const countUp = (count: number) => count + 1;

export function useBoardPage({
  filters,
  initialFilters,
  initialPage,
  page,
  saved
}: {
  filters: FilterState;
  initialFilters: FilterState;
  initialPage: BoardPage;
  page: number;
  saved: BoardSavedQuery;
}) {
  const [attempt, retry] = useReducer(countUp, 0);
  const isFirstPage = attempt === 0 && page === 1 && saved.kind === "off";
  const isInitial = isFirstPage && JSON.stringify(filters) === JSON.stringify(initialFilters);
  const usesInitialPage = boardUsesInitialPage(isInitial, typeof navigator === "undefined" ? "" : navigator.userAgent);
  const query = useMemo(
    () => (usesInitialPage ? null : { attempt, filters, page, saved }),
    [attempt, filters, page, saved, usesInitialPage]
  );
  const { loaded, stale, status } = useBoardFetch(query, pageEndpoint);
  // A failed switch keeps the previous scope, so its jobs and the toggle stay on screen beside the error.
  const showsSaved = loaded !== null && loaded.query.saved.kind !== "off";
  const switching = showsSaved !== (saved.kind !== "off");
  const shown = (query && loaded) ?? { payload: initialPage, query: { filters: initialFilters } };

  return {
    /** The filters behind the listed jobs. */
    loadedFilters: shown.query.filters,
    page: shown.payload,
    retry,
    showsSaved,
    status: boardStatus(stale ? "loading" : status, switching)
  };
}

/** "switching" means Saved jobs only was toggled, so the last page answers a different question. */
export type BoardStatus = "ready" | "loading" | "switching" | "error";

function boardStatus(status: "idle" | "loading" | "ready" | "error", switching: boolean): BoardStatus {
  if (status === "idle") return "ready";
  return status === "loading" && switching ? "switching" : status;
}

export type BoardMap =
  | { status: "idle" | "loading" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; jobs: BoardMapJob[] };

/** Unlike the page, the map keeps its pins while the same query is asked again. */
export function useBoardMap(filters: FilterState, enabled: boolean, saved: BoardSavedQuery): BoardMap {
  const [attempt, retry] = useReducer(countUp, 0);
  const query = useMemo(
    () => (enabled ? { attempt, filters, page: 1, saved } : null),
    [attempt, enabled, filters, saved]
  );
  const { loaded, status } = useBoardFetch(query, mapEndpoint);
  if (status === "ready") return { status, jobs: loaded?.payload.jobs ?? [] };
  return status === "error" ? { status, retry } : { status };
}
