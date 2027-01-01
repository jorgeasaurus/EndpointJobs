import type { Metadata } from "next";

import { JobBoard } from "@/components/job-board";
import { initialFilterState, type FilterState } from "@/components/job-board/filter-model";
import { getActiveBoardFeed, queryBoardPage } from "@/lib/board-page";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

import { absoluteUrl, getRemoteJobsPath, rssFeedAlternates, searchable, shareCards, siteName } from "../site-metadata";

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

const title = "Remote Endpoint Engineering Jobs";
const description =
  "Find remote endpoint engineering jobs, refreshed daily: Intune, Jamf, SCCM, macOS, Windows, MDM, and endpoint security roles.";
const url = absoluteUrl(getRemoteJobsPath());
const remoteFilters: FilterState = { ...initialFilterState, workplace: "Remote" };

export const metadata: Metadata = {
  title,
  description,
  alternates: {
    canonical: url,
    types: rssFeedAlternates({
      searchParams: { workplace: "Remote" },
      title: `${siteName} — Remote RSS Feed`
    })
  },
  ...shareCards({ title, description, url }),
  robots: searchable
};

export default async function RemoteJobsPage() {
  const activeFeed = getActiveBoardFeed(await getPublishedJobsFeed());

  return <JobBoard initialFilters={remoteFilters} initialPage={queryBoardPage(activeFeed, remoteFilters, 1)} />;
}
