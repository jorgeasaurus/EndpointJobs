import type { Metadata } from "next";
import Link from "next/link";

import { SimilarJobs } from "@/components/similar-jobs";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";
import { getMemoizedFallbackOpenRoles } from "@/lib/similar-jobs";

import { getBoardPath, unlisted } from "../../site-metadata";
import { SitePage } from "../../site-page";

export const metadata: Metadata = {
  title: "Job not found",
  description: "This listing has expired or is not on the Endpoint Jobs board.",
  robots: unlisted
};

export default async function JobNotFound() {
  const feed = await getPublishedJobsFeed();
  const now = new Date();
  const openRoles = getMemoizedFallbackOpenRoles(feed, { limit: 4, now });

  return (
    <SitePage className="site-frame job-detail-frame" topbarUpdatedAt={feed.updatedAt} updatedAt={feed.updatedAt}>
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
    </SitePage>
  );
}
