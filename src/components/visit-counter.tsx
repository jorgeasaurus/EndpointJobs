"use client";

import { useEffect, useState } from "react";

import { fieldsOf } from "@/lib/json";

const sessionKey = "endpoint-jobs-visit-counted";
const numberFormat = new Intl.NumberFormat("en-US");

// Kept outside React so a client navigation shows the total at once and does not count again.
let visitCount: number | null = null;
let request: Promise<void> | null = null;

/** Reading `sessionStorage` throws where the browser blocks storage. */
function readStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

async function loadVisitCount() {
  const storage = readStorage();
  const counted = storage?.getItem(sessionKey) === "1";
  try {
    const response = await fetch("/api/visits", { method: counted ? "GET" : "POST" });
    const count = response.ok ? fieldsOf(await response.json())?.count : undefined;
    if (typeof count !== "number") return;
    visitCount = count;
    storage?.setItem(sessionKey, "1");
  } catch {
    // Offline or unavailable: the counter stays hidden.
  } finally {
    request = null;
  }
}

/** Counts one visit per browser session. Hidden until the server reports a total. */
export function VisitCounter() {
  const [count, setCount] = useState(visitCount);

  useEffect(() => {
    if (visitCount !== null) return;
    request ??= loadVisitCount();
    void request.then(() => setCount(visitCount));
  }, []);

  if (count === null) return null;
  return <span className="footer-visits">{`${numberFormat.format(count)} ${count === 1 ? "visit" : "visits"}`}</span>;
}
