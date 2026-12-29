import type { Metadata } from "next";

import { JobBoard } from "@/components/job-board";
import { initialFilterState } from "@/components/job-board/filter-model";
import { getActiveBoardFeed, queryBoardPage } from "@/lib/board-page";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

import { getRemoteJobsPath, ogImage, rssFeedAlternates, siteName, siteUrl } from "../site-metadata";

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

const title = "Remote Endpoint Engineering Jobs";
const description =
  "Find remote endpoint engineering jobs, refreshed daily: Intune, Jamf, SCCM, macOS, Windows, MDM, and endpoint security roles.";
const url = new URL(getRemoteJobsPath(), siteUrl).toString();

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
  openGraph: { type: "website", url, siteName, title, description, images: [ogImage] },
  twitter: { card: "summary_large_image", title, description, images: [ogImage.url] },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1
    }
  }
};

export default async function RemoteJobsPage() {
  const activeFeed = getActiveBoardFeed(await getPublishedJobsFeed());
  const initialPage = queryBoardPage(activeFeed, { ...initialFilterState, workplace: "Remote" }, 1);

  return <JobBoard initialPage={initialPage} initialWorkplace="Remote" />;
}
