"use client";

import { useEffect, useRef, useState } from "react";

import { siteUrl } from "@/app/site-metadata";
import { fieldsOf } from "@/lib/json";

/** Stays hidden until the widget reports a count, so a blocked or failed widget never leaves a dead control. */
export function AppreciateButton() {
  const containerRef = useRef<HTMLSpanElement>(null);
  const [total, setTotal] = useState<number | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const listeners = new AbortController();
    const { signal } = listeners;
    const onCounts = (event: Event) => {
      const count = event instanceof CustomEvent ? fieldsOf(event.detail)?.totalCount : undefined;
      if (typeof count === "number" && Number.isFinite(count)) setTotal(count);
    };

    container.addEventListener("appreciate:ready", onCounts, { signal });
    container.addEventListener("appreciate:change", onCounts, { signal });
    container.addEventListener("appreciate:error", () => setTotal(null), { signal });

    // The widget mutates its own attributes; mount after React hydrates its host.
    const button = document.createElement("appreciate-button");
    button.dataset.key = "pk_8645244f778c5c051940ebd5447377ac";
    button.dataset.api = "https://appreciate-button.com";
    button.dataset.item = siteUrl;
    button.dataset.label = "Appreciate this board";
    button.dataset.count = "right";
    container.append(button);
    return () => {
      listeners.abort();
      button.remove();
    };
  }, []);

  return (
    // A zero count shows the button without the "0".
    <div className="footer-appreciation" data-has-count={total !== null && total > 0} hidden={total === null}>
      <span>Appreciate this board</span>
      <span className="appreciate-button-host" ref={containerRef} />
    </div>
  );
}
