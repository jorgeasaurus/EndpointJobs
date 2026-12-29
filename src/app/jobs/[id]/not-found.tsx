import type { Metadata } from "next";
import Link from "next/link";

import { ParallaxBackground } from "@/components/job-board/parallax-background";
import { SiteFooter } from "@/components/job-board/site-footer";
import { Topbar } from "@/components/job-board/topbar";
import { SimilarJobs } from "@/components/similar-jobs";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";
import { getCanonicalOpenRoles, getFallbackOpenRoles } from "@/lib/similar-jobs";

import { getBoardPath } from "../../site-metadata";

export const metadata: Metadata = {
  title: "Job not found",
  description: "This listing has expired or is not on the Endpoint Jobs board.",
  robots: { index: false, follow: false }
};

export default async function JobNotFound() {
  const feed = await getPublishedJobsFeed();
  const now = new Date();
  const openRoles = getFallbackOpenRoles(
    getCanonicalOpenRoles(feed.jobs, now),
    { limit: 4, now }
  );

  return (
    <main className="site-frame job-detail-frame">
      <ParallaxBackground />
      <div className="site-content">
        <Topbar updatedAt={feed.updatedAt} />
        <article className="job-detail">
          <header className="job-detail-header">
            <h1>Job not found</h1>
            <p className="job-detail-summary">
              This listing has expired or is no longer on the Endpoint Jobs board.
            </p>
            <div className="job-detail-actions">
              <Link className="job-detail-back" href={getBoardPath()}>
                Browse all roles
              </Link>
            </div>
          </header>
        </article>

        <SimilarJobs
          description="Fresh endpoint engineering openings currently live on the board."
          heading="Current open roles"
          headingId="current-open-roles-heading"
          jobs={openRoles}
          kicker="Explore active roles"
          now={now}
        />

        <SiteFooter updatedAt={feed.updatedAt} />
      </div>
    </main>
  );
}
