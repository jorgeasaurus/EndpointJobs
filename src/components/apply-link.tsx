"use client";

import { track } from "@vercel/analytics";
import type { MouseEvent, ReactNode } from "react";

import { isKnownCrawler } from "@/lib/known-crawler";

export type ApplyPlacement = "board" | "map" | "comparison" | "job-header" | "job-sidebar";

/** Outbound application link that counts clicks as an "Apply" event in Vercel Analytics. */
export function ApplyLink({
  children,
  className,
  href,
  placement
}: {
  children: ReactNode;
  className?: string;
  href: string;
  placement: ApplyPlacement;
}) {
  function trackApply() {
    if (isKnownCrawler(navigator.userAgent)) return;
    track("Apply", { placement });
  }

  return (
    <a
      className={className}
      href={href}
      rel="noopener noreferrer"
      target="_blank"
      onAuxClick={(event: MouseEvent) => {
        // A middle click opens the posting without firing onClick.
        if (event.button === 1) trackApply();
      }}
      onClick={trackApply}
    >
      {children}
    </a>
  );
}
