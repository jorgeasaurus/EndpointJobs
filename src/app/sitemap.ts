import type { MetadataRoute } from "next";

import { getCanonicalSeoJobs } from "@/lib/job-seo";
import { endpointToolOptions } from "@/lib/job-taxonomy";
import { isActiveJob } from "@/lib/jobs";
import { requirePublishedJobsFeed } from "@/lib/published-jobs-feed";

import {
  absoluteUrl,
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
  const jobs = getCanonicalSeoJobs(activeJobs);
  const directoryPages = Math.max(1, Math.ceil(jobs.length / jobsDirectoryPageSize));

  const daily = { lastModified: new Date(feed.updatedAt), changeFrequency: "daily" } as const;
  const weekly = { changeFrequency: "weekly", priority: 0.6 } as const;
  return [
    { url: siteUrl, ...daily, priority: 1, images: [absoluteUrl(ogImage.url)] },
    { url: absoluteUrl(getBoardPath()), ...daily, priority: 0.9 },
    { url: absoluteUrl(getRemoteJobsPath()), ...daily, priority: 0.9 },
    { url: absoluteUrl(getApiDocsPath()), lastModified: daily.lastModified, ...weekly },
    { url: absoluteUrl(getMcpDocsPath()), ...weekly },
    { url: absoluteUrl("/privacy"), changeFrequency: "yearly", priority: 0.3 },
    ...endpointToolOptions.map((tool) => ({ url: getEndpointToolUrl(tool), ...daily, priority: 0.9 })),
    ...Array.from({ length: directoryPages }, (_, index) => ({
      url: absoluteUrl(getJobsDirectoryPath(index + 1)),
      ...daily,
      priority: 0.7
    })),
    ...jobs.map((job) => ({ url: getJobUrl(job.id), changeFrequency: "daily" as const, priority: 0.8 }))
  ];
}
