import type { ReactNode } from "react";

import { ParallaxBackground } from "@/components/job-board/parallax-background";
import { SiteFooter } from "@/components/job-board/site-footer";
import { Topbar } from "@/components/job-board/topbar";

/** The frame every page except the board shares: background, topbar, footer, and optional JSON-LD. */
export function SitePage({ children, className, jsonLd, topbarUpdatedAt, updatedAt }: {
  children: ReactNode;
  className: string;
  jsonLd?: string;
  /** Left out by pages that already show the feed's freshness. */
  topbarUpdatedAt?: string;
  updatedAt: string;
}) {
  return (
    <main className={className}>
      <ParallaxBackground />
      <div className="site-content">
        <Topbar updatedAt={topbarUpdatedAt} />
        {children}
        <SiteFooter updatedAt={updatedAt} />
      </div>
      {jsonLd ? <script type="application/ld+json">{jsonLd}</script> : null}
    </main>
  );
}
