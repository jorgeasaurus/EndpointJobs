import type { Route } from "next";

import { getEndpointToolSlug, type EndpointTool } from "@/lib/job-taxonomy";

import packageJson from "../../package.json";

export const siteUrl = "https://endpointjobs.dev";
export const siteName = "Endpoint Jobs";
export const appVersion = packageJson.version;
export const jobsDirectoryPageSize = 50;
export const siteTitle =
  "Endpoint Engineering Jobs | Jamf, Intune, macOS & Windows Roles";
export const siteDescription =
  "Find daily refreshed endpoint engineering jobs across macOS, Windows, MDM, UEM, Jamf, Intune, SCCM, client platform, digital workplace, and endpoint security roles.";
export const siteKeywords = [
  "Endpoint Engineering jobs",
  "macOS engineer jobs",
  "Windows endpoint engineer jobs",
  "Jamf jobs",
  "Intune jobs",
  "SCCM jobs",
  "PowerShell jobs",
  "MDM jobs",
  "UEM jobs",
  "client platform engineer jobs",
  "endpoint security jobs",
  "digital workplace jobs"
];
export const ogImage = {
  url: "/og-image.png",
  width: 1200,
  height: 675,
  alt: "Endpoint Jobs social card with endpoint engineering job board details"
};
export const repositoryUrl = "https://github.com/jorgeasaurus/EndpointJobs";

// These helpers build internal app routes consumed by <Link> and
// permanentRedirect, both of which are typed against Next's `Route` brand. The
// brand only admits statically-known relative segments, so dynamic paths have to
// be asserted into `Route`. The values are valid runtime routes; the assertion is
// purely a type-system accommodation, not a behavioral contract.
export function getJobPath(jobId: string): Route {
  return `/jobs/${encodeURIComponent(jobId)}` as Route;
}

export function getJobUrl(jobId: string) {
  return new URL(getJobPath(jobId), siteUrl).toString();
}

export function getJobsDirectoryPath(page = 1): Route {
  return (page > 1 ? `/jobs?page=${page}` : "/jobs") as Route;
}

export function getBoardPath(): Route {
  return "/board" as Route;
}

/** Board preset to remote roles. */
export function getRemoteJobsPath(): Route {
  return "/remote" as Route;
}

export function getApiDocsPath(): Route {
  return "/api-docs" as Route;
}

export function getEndpointToolPath(tool: EndpointTool): Route {
  return `/${getEndpointToolSlug(tool)}` as Route;
}

export function getEndpointToolUrl(tool: EndpointTool) {
  return new URL(getEndpointToolPath(tool), siteUrl).toString();
}

export function getMcpDocsPath(): Route {
  return "/mcp";
}

export function getOpenApiPath(): Route {
  return "/openapi.json" as Route;
}

export function getRssFeedPath(): Route {
  return "/feed.xml" as Route;
}

export function getRssFeedUrl(searchParams?: URLSearchParams | Record<string, string>) {
  const url = new URL(getRssFeedPath(), siteUrl);

  if (searchParams instanceof URLSearchParams) {
    searchParams.forEach((value, key) => {
      const trimmed = value.trim();
      if (trimmed) url.searchParams.set(key, trimmed);
    });
  } else if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      const trimmed = value.trim();
      if (trimmed) url.searchParams.set(key, trimmed);
    }
  }

  url.searchParams.sort();
  return url.toString();
}

export function rssFeedAlternates(options?: {
  searchParams?: URLSearchParams | Record<string, string>;
  title?: string;
}) {
  return {
    "application/rss+xml": [
      {
        url: getRssFeedUrl(options?.searchParams),
        title: options?.title ?? `${siteName} RSS Feed`
      }
    ]
  };
}
