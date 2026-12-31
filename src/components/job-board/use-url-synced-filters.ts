import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useCallback, useSyncExternalStore } from "react";

import { filterReducer, initialFilterState, type FilterAction, type FilterState } from "./filter-model";
import { boardLocationForFilters, filterStateFromLocation } from "./filter-url";

const filtersChanged = "endpointjobs:filters-changed";

// `useSyncExternalStore` needs the same object back until the URL changes.
let cachedLocation = "";
let cachedFilters = initialFilterState;

export function useUrlSyncedFilters(initialFilters: FilterState) {
  const router = useRouter();
  const filters = useSyncExternalStore(subscribeToBoardUrl, readFilters, () => initialFilters);

  const dispatch = useCallback((action: FilterAction) => {
    const { hash, pathname, search } = window.location;
    const next = boardLocationForFilters(pathname, new URLSearchParams(search), filterReducer(readFilters(), action));
    const query = next.searchParams.toString();
    const url = `${next.pathname}${query && `?${query}`}${hash}`;

    // Crossing `/board` ↔ `/intune` is a real App Router segment change. replaceState
    // alone updates the address bar without a navigation, so metadata/router
    // state would desync. Same-path query/hash updates stay on replaceState so
    // JobBoard does not remount. Do not location.replace — that full-reloads.
    if (next.pathname === pathname) window.history.replaceState(null, "", url);
    // Typed routes cannot check a path that is built at run time.
    else router.replace(url as Route, { scroll: false });

    window.dispatchEvent(new Event(filtersChanged));
  }, [router]);

  return [filters, dispatch] as const;
}

/** Runs `onChange` when a filter change or the back button rewrites the board URL. */
export function subscribeToBoardUrl(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(filtersChanged, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(filtersChanged, onChange);
  };
}

function readFilters() {
  const { pathname, search } = window.location;
  const location = `${pathname}${search}`;
  if (location !== cachedLocation) {
    cachedLocation = location;
    cachedFilters = filterStateFromLocation(pathname, new URLSearchParams(search));
  }
  return cachedFilters;
}
