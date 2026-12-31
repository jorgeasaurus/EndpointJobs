"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useSignInSession } from "@/components/auth/sign-in-session";
import { encodePreferences, shouldRestoreSavedFilters } from "@/lib/account/preferences";
import { recordJobView, savePreferences, setJobSaved } from "@/lib/account/requests";
import { listSavedIds, listViewedIds, readPreferences, type AccountClient } from "@/lib/account/store";
import type { AccountSource } from "@/lib/auth/session";
import type { BoardListing } from "@/lib/board-page";
import { createClient } from "@/lib/supabase/client";

import type { FilterDispatch, FilterState } from "./filter-model";
import { savedBoardQuery } from "./use-board-results";

const saveDelayMs = 400;

type AccountState = {
  hideViewed: boolean;
  savedOnly: boolean;
  viewedIds: ReadonlySet<string>;
  savedIds: ReadonlySet<string>;
};

export type AccountBoard = ReturnType<typeof useAccountBoard>;

/** Changes exactly when the account data must start over. */
function accountKey(source: AccountSource) {
  return source.kind === "none" ? source.kind : `${source.kind}:${source.userId}`;
}

/** `useState` that starts over at `initial` when `key` changes, so one account never sees another's state. */
function useKeyedState<Value>(key: string, initial: Value) {
  const [stored, setStored] = useState({ key, value: initial });
  const update = useCallback(
    (change: (value: Value) => Value) =>
      setStored((current) => ({ key, value: change(current.key === key ? current.value : initial) })),
    [initial, key]
  );
  return [stored.key === key ? stored.value : initial, update] as const;
}

function initialAccountState(source: AccountSource): AccountState {
  const { hideViewed, savedOnly, viewedIds, savedIds } = source.kind === "fixture"
    ? source.fixture
    : { hideViewed: false, savedOnly: false, viewedIds: [], savedIds: [] };
  return { hideViewed, savedOnly, viewedIds: new Set(viewedIds), savedIds: new Set(savedIds) };
}

export function useAccountBoard(filters: FilterState, dispatch: FilterDispatch) {
  const source = useSignInSession().account;
  const initial = useMemo(() => initialAccountState(source), [source]);
  const [account, update] = useKeyedState(accountKey(source), initial);
  const [saveCount, setSaveCount] = useState(0);
  const { hideViewed, savedIds, savedOnly, viewedIds } = account;

  usePreferenceSync({ dispatch, filters, hideViewed, savedOnly, source, update });

  async function toggleSaved(job: BoardListing) {
    if (source.kind === "none") return;
    const flip = () => update((state) => ({ ...state, savedIds: toggleId(state.savedIds, job.id) }));
    flip();
    if (source.kind === "fixture") return;
    if (await setJobSaved(job.id, !savedIds.has(job.id))) setSaveCount((count) => count + 1);
    else flip();
  }

  // The board asks again whenever this object changes, so each save or unsave refreshes the results.
  const savedQuery = useMemo(
    () => savedBoardQuery({ accountKind: source.kind, savedIds, savedOnly, savedToken: String(saveCount) }),
    [saveCount, savedIds, savedOnly, source.kind]
  );

  return {
    hideViewed,
    savedIds,
    savedOnly,
    savedQuery,
    signedIn: source.kind !== "none",
    toggleHideViewed: () => update((state) => ({ ...state, hideViewed: !state.hideViewed })),
    toggleSaved,
    toggleSavedOnly: () => update((state) => ({ ...state, savedOnly: !state.savedOnly })),
    viewedIds
  };
}

type PreferenceSync = {
  /** Stored filters that a filtered link must not replace. Cleared by the visitor's first own change. */
  kept: FilterState | null;
  linkFiltersJson: string;
  lastSavedJson: string;
};

/** Loads a signed-in account once, then stores filter and view changes after a pause. */
function usePreferenceSync({
  dispatch,
  filters,
  hideViewed,
  savedOnly,
  source,
  update
}: {
  dispatch: FilterDispatch;
  filters: FilterState;
  hideViewed: boolean;
  savedOnly: boolean;
  source: AccountSource;
  update: (change: (state: AccountState) => AccountState) => void;
}) {
  const syncRef = useRef<PreferenceSync | null>(null);
  const filtersRef = useRef(filters);

  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  useEffect(() => {
    if (source.kind !== "account") return undefined;
    let cancelled = false;
    void readAccount(source.userId).then(({ filters: stored, savedIds, viewedIds, ...view }) => {
      if (cancelled) return;
      const restore = shouldRestoreSavedFilters(window.location.pathname, window.location.search);
      const kept = restore ? null : stored;
      syncRef.current = {
        kept,
        linkFiltersJson: JSON.stringify(filtersRef.current),
        lastSavedJson: JSON.stringify(encodePreferences({ filters: kept ?? filtersRef.current, ...view }))
      };
      update(() => ({ ...view, savedIds: new Set(savedIds), viewedIds: new Set(viewedIds) }));
      if (stored && restore) dispatch({ type: "replace", value: stored });
    });
    return () => {
      cancelled = true;
      syncRef.current = null;
    };
  }, [dispatch, source, update]);

  useEffect(() => {
    const sync = syncRef.current;
    if (!sync) return undefined;
    if (JSON.stringify(filters) !== sync.linkFiltersJson) sync.kept = null;
    const preferences = { filters: sync.kept ?? filters, hideViewed, savedOnly };
    const json = JSON.stringify(encodePreferences(preferences));
    if (json === sync.lastSavedJson) return undefined;
    const timer = window.setTimeout(() => {
      sync.lastSavedJson = json;
      void savePreferences(preferences);
    }, saveDelayMs);
    return () => window.clearTimeout(timer);
  }, [filters, hideViewed, savedOnly, source]);
}

/** Records the view for a real account; the fixture and signed-out visitors record nothing. */
export function useRecordJobView(jobId: string) {
  const source = useSignInSession().account;
  const signedIn = source.kind === "account";

  useEffect(() => {
    if (signedIn) void recordJobView(jobId);
  }, [jobId, signedIn]);
}

export function useSavedJob(jobId: string) {
  const source = useSignInSession().account;
  const initial = source.kind === "fixture" && source.fixture.savedIds.includes(jobId);
  const [saved, update] = useKeyedState(`${accountKey(source)}:${jobId}`, initial);

  useEffect(() => {
    if (source.kind !== "account") return undefined;
    let cancelled = false;
    void listSavedIds(browserAccountClient(), source.userId).then((ids) => {
      if (!cancelled) update(() => ids.includes(jobId));
    });
    return () => {
      cancelled = true;
    };
  }, [jobId, source, update]);

  async function toggle() {
    if (source.kind === "none") return;
    update(() => !saved);
    if (source.kind === "fixture") return;
    if (!(await setJobSaved(jobId, !saved))) update(() => saved);
  }

  return { saved, signedIn: source.kind !== "none", toggle };
}

const noPreferences = { filters: null, hideViewed: false, savedOnly: false };

async function readAccount(userId: string) {
  const client = browserAccountClient();
  const [preferences, viewedIds, savedIds] = await Promise.all([
    readPreferences(client, userId),
    listViewedIds(client, userId),
    listSavedIds(client, userId)
  ]);
  return { ...(preferences ?? noPreferences), savedIds, viewedIds };
}

/** Supabase types each table's query builder; the account store asks for less than that. */
function browserAccountClient() {
  return createClient() as unknown as AccountClient;
}

function toggleId(ids: ReadonlySet<string>, id: string) {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}
