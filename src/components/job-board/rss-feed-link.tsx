"use client";

import { Check, Copy, Rss } from "lucide-react";
import { useEffect, useState } from "react";

import type { FilterState } from "./filter-model";
import { getRssFeedLinkMetadata } from "./filter-url";

type CopyFeedback = {
  path: string;
  status: "copied" | "error";
};

export function RssFeedLink({
  filters,
  hideViewed = false,
  savedOnly = false
}: {
  filters: FilterState;
  hideViewed?: boolean;
  savedOnly?: boolean;
}) {
  const { rssPath, hasFilters, groupLabel, openLabel, copyLabel } = getRssFeedLinkMetadata(
    filters,
    { hideViewed, savedOnly }
  );
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const activeStatus = feedback?.path === rssPath ? feedback.status : "idle";

  async function copyFeedUrl() {
    try {
      const url = new URL(rssPath, window.location.origin).toString();
      await navigator.clipboard.writeText(url);
      setFeedback({ path: rssPath, status: "copied" });
    } catch {
      setFeedback({ path: rssPath, status: "error" });
    }
  }

  const copyButtonText = activeStatus === "copied"
    ? "Copied"
    : activeStatus === "error"
      ? "Failed"
      : "Copy";

  return (
    <div
      aria-label={groupLabel}
      className={`rss-feed-control${hasFilters ? " is-filtered" : ""}`}
      role="group"
    >
      <a
        aria-label={openLabel}
        className="rss-feed-open"
        href={rssPath}
        rel="noopener noreferrer"
        target="_blank"
        title={openLabel}
      >
        <Rss size={15} aria-hidden="true" />
        <span>RSS</span>
      </a>
      <button
        aria-label={copyLabel}
        className={`rss-feed-copy${activeStatus === "copied" ? " is-copied" : ""}`}
        title={copyLabel}
        type="button"
        onClick={copyFeedUrl}
      >
        {activeStatus === "copied" ? (
          <Check size={15} aria-hidden="true" />
        ) : (
          <Copy size={15} aria-hidden="true" />
        )}
        <span className="rss-feed-copy-label">{copyButtonText}</span>
      </button>
      <span className="sr-only" aria-live="polite">
        {activeStatus === "copied"
          ? "Copied RSS feed URL to clipboard"
          : activeStatus === "error"
            ? "Could not copy RSS feed URL"
            : ""}
      </span>
    </div>
  );
}
