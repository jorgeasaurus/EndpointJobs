"use client";

import { useEffect, useSyncExternalStore } from "react";

import { fieldsOf } from "@/lib/json";

const sessionKey = "endpoint-jobs-visit-counted";
const numberFormat = new Intl.NumberFormat("en-US");

let visitCount: number | null = null;
let request: Promise<void> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function wasCounted() {
  try {
    return sessionStorage.getItem(sessionKey) === "1";
  } catch {
    return false;
  }
}

function markCounted() {
  try {
    sessionStorage.setItem(sessionKey, "1");
  } catch {
    // Storage can be blocked. The count kept in memory still prevents repeats until a reload.
  }
}

async function loadVisitCount() {
  const counted = wasCounted();
  try {
    const response = await fetch("/api/visits", { method: counted ? "GET" : "POST" });
    const count = response.ok ? fieldsOf(await response.json())?.count : undefined;
    if (typeof count !== "number") return;
    visitCount = count;
    if (!counted) markCounted();
    for (const listener of listeners) listener();
  } catch {
    // Offline or unavailable: the counter stays hidden.
  }
}

/** Counts one visit per browser session. Hidden until the server reports a total. */
export function VisitCounter() {
  const count = useSyncExternalStore(subscribe, () => visitCount, () => null);

  useEffect(() => {
    if (visitCount !== null) return;
    request ??= loadVisitCount().finally(() => {
      request = null;
    });
  }, []);

  if (count === null) return null;
  return <span className="footer-visits">{`${numberFormat.format(count)} ${count === 1 ? "visit" : "visits"}`}</span>;
}
