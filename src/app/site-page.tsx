import type { ReactNode } from "react";

import { ParallaxBackground } from "@/components/job-board/parallax-background";
import { SiteFooter } from "@/components/job-board/site-footer";
import { Topbar } from "@/components/job-board/topbar";
import { bundledFeed } from "@/lib/bundled-feed";

/** The frame every page except the board shares: background, topbar, footer, and optional JSON-LD. */
export function SitePage({ children, className, jsonLd, hidesTopbarDate, updatedAt = bundledFeed.updatedAt }: {
  children: ReactNode;
  className: string;
  jsonLd?: string;
  /** For a page that already shows the feed's freshness. */
  hidesTopbarDate?: boolean;
  /** Pages that list no jobs show the bundled feed's time. */
  updatedAt?: string;
}) {
  return (
    <main className={className}>
      <ParallaxBackground />
      <div className="site-content">
        <Topbar updatedAt={hidesTopbarDate ? undefined : updatedAt} />
        {children}
        <SiteFooter updatedAt={updatedAt} />
      </div>
      {jsonLd ? <script type="application/ld+json">{jsonLd}</script> : null}
    </main>
  );
}
