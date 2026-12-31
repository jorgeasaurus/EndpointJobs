"use client";

import { useEffect, useMemo, useRef, useState } from "react";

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

function initialAccountState(source: AccountSource): AccountState {
  const { hideViewed, savedOnly, viewedIds, savedIds } = source.kind === "fixture"
    ? source.fixture
    : { hideViewed: false, savedOnly: false, viewedIds: [], savedIds: [] };
  return { hideViewed, savedOnly, viewedIds: new Set(viewedIds), savedIds: new Set(savedIds) };
}

export function useAccountBoard(filters: FilterState, dispatch: FilterDispatch) {
  const source = useSignInSession().account;
  const initial = useMemo(() => initialAccountState(source), [source]);
  const [stored, setStored] = useState<AccountState | null>(null);
  const [saveCount, setSaveCount] = useState(0);
  const { hideViewed, savedIds, savedOnly, viewedIds } = stored ?? initial;
  const update = (change: (state: AccountState) => Partial<AccountState>) =>
    setStored((current) => ({ ...(current ?? initial), ...change(current ?? initial) }));

  usePreferenceSync({ dispatch, filters, hideViewed, onLoad: setStored, savedOnly, source });

  async function toggleSaved(job: BoardListing) {
    const flip = () => update((state) => ({ savedIds: toggleId(state.savedIds, job.id) }));
    flip();
    if (source.kind !== "account") return;
    if (await setJobSaved(job.id, !savedIds.has(job.id))) setSaveCount((count) => count + 1);
    else flip();
  }

  return {
    hideViewed,
    savedIds,
    savedOnly,
    savedQuery: savedBoardQuery({ accountKind: source.kind, savedIds, savedOnly, savedToken: String(saveCount) }),
    signedIn: source.kind !== "none",
    toggleHideViewed: () => update((state) => ({ hideViewed: !state.hideViewed })),
    toggleSaved,
    toggleSavedOnly: () => update((state) => ({ savedOnly: !state.savedOnly })),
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
  onLoad,
  savedOnly,
  source
}: {
  dispatch: FilterDispatch;
  filters: FilterState;
  hideViewed: boolean;
  onLoad: (state: AccountState) => void;
  savedOnly: boolean;
  source: AccountSource;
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
      onLoad({ ...view, savedIds: new Set(savedIds), viewedIds: new Set(viewedIds) });
      if (stored && restore) dispatch({ type: "replace", value: stored });
    });
    return () => {
      cancelled = true;
    };
  }, [dispatch, onLoad, source]);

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
  }, [filters, hideViewed, savedOnly]);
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
  const [stored, setStored] = useState<boolean | null>(null);
  const saved = stored ?? (source.kind === "fixture" && source.fixture.savedIds.includes(jobId));

  useEffect(() => {
    if (source.kind !== "account") return undefined;
    let cancelled = false;
    void listSavedIds(browserAccountClient(), source.userId).then((ids) => {
      if (!cancelled) setStored(ids.includes(jobId));
    });
    return () => {
      cancelled = true;
    };
  }, [jobId, source]);

  async function toggle() {
    setStored(!saved);
    if (source.kind === "account" && !(await setJobSaved(jobId, !saved))) setStored(saved);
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
