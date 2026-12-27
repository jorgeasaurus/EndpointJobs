import type { MetadataRoute } from "next";

import { getCanonicalSeoJobs } from "@/lib/job-seo";
import { endpointToolOptions } from "@/lib/job-taxonomy";
import { isActiveJob } from "@/lib/jobs";
import { requirePublishedJobsFeed } from "@/lib/published-jobs-feed";

import {
  getApiDocsPath,
  getBoardPath,
  getMcpDocsPath,
  getEndpointToolUrl,
  getJobUrl,
  getJobsDirectoryPath,
  getRemoteJobsPath,
  jobsDirectoryPageSize,
  ogImage,
  siteUrl
} from "./site-metadata";

// Built per request. The prerendered copy kept serving an older feed after the refresh
// workflow revalidated it, which listed removed jobs and left out new ones.
// An unreadable feed fails the request, so crawlers keep the sitemap they already have.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const feed = await requirePublishedJobsFeed();

  const activeJobs = feed.jobs.filter((job) => isActiveJob(job));
  const jobPages = getCanonicalSeoJobs(activeJobs).map((job) => ({
    url: getJobUrl(job.id),
    changeFrequency: "daily" as const,
    priority: 0.8
  }));

  const directoryPages = Array.from(
    { length: Math.max(1, Math.ceil(jobPages.length / jobsDirectoryPageSize)) },
    (_, index) => ({
      url: new URL(getJobsDirectoryPath(index + 1), siteUrl).toString(),
      lastModified: new Date(feed.updatedAt),
      changeFrequency: "daily" as const,
      priority: 0.7
    })
  );

  return [
    {
      url: siteUrl,
      lastModified: new Date(feed.updatedAt),
      changeFrequency: "daily",
      priority: 1,
      images: [new URL(ogImage.url, siteUrl).toString()]
    },
    {
      url: new URL(getBoardPath(), siteUrl).toString(),
      lastModified: new Date(feed.updatedAt),
      changeFrequency: "daily",
      priority: 0.9
    },
    {
      url: new URL(getRemoteJobsPath(), siteUrl).toString(),
      lastModified: new Date(feed.updatedAt),
      changeFrequency: "daily",
      priority: 0.9
    },
    {
      url: new URL(getApiDocsPath(), siteUrl).toString(),
      lastModified: new Date(feed.updatedAt),
      changeFrequency: "weekly",
      priority: 0.6
    },
    {
      url: new URL(getMcpDocsPath(), siteUrl).toString(),
      changeFrequency: "weekly",
      priority: 0.6
    },
    {
      url: new URL("/privacy", siteUrl).toString(),
      changeFrequency: "yearly",
      priority: 0.3
    },
    ...endpointToolOptions.map((tool) => ({
      url: getEndpointToolUrl(tool),
      lastModified: new Date(feed.updatedAt),
      changeFrequency: "daily" as const,
      priority: 0.9
    })),
    ...directoryPages,
    ...jobPages
  ];
}
