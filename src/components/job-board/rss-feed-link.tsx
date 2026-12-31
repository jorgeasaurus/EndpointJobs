"use client";

import { Check, Copy, Rss } from "lucide-react";

import { useCopyFeedback } from "@/components/use-copy-feedback";

import type { FilterState } from "./filter-model";
import { getRssFeedLinkMetadata } from "./filter-url";

const copyFeedback = {
  idle: { Icon: Copy, button: "Copy", announcement: "" },
  copied: { Icon: Check, button: "Copied", announcement: "Copied RSS feed URL to clipboard" },
  error: { Icon: Copy, button: "Failed", announcement: "Could not copy RSS feed URL" }
};

export function RssFeedLink({
  filters,
  ...accountView
}: {
  filters: FilterState;
  hideViewed: boolean;
  savedOnly: boolean;
}) {
  const { rssPath, hasFilters, groupLabel, openLabel, copyLabel } = getRssFeedLinkMetadata(filters, accountView);
  const { copy, status } = useCopyFeedback(rssPath);
  const { Icon, announcement, button } = copyFeedback[status];

  return (
    <div aria-label={groupLabel} className={`rss-feed-control${hasFilters ? " is-filtered" : ""}`} role="group">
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
        className={`rss-feed-copy${status === "copied" ? " is-copied" : ""}`}
        title={copyLabel}
        type="button"
        onClick={() => void copy(new URL(rssPath, window.location.origin).toString())}
      >
        <Icon size={15} aria-hidden="true" />
        <span className="rss-feed-copy-label">{button}</span>
      </button>
      <span className="sr-only" aria-live="polite">{announcement}</span>
    </div>
  );
}
