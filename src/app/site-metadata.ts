import type { Metadata, Route } from "next";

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

export const unlisted = { index: false, follow: false } satisfies Metadata["robots"];
export const searchable = {
  index: true,
  follow: true,
  googleBot: {
    index: true,
    follow: true,
    "max-image-preview": "large",
    "max-snippet": -1,
    "max-video-preview": -1
  }
} satisfies Metadata["robots"];

/** The link preview cards of a page that has its own title. */
export function shareCards({ description, title, url }: { description: string; title: string; url: string }) {
  return {
    openGraph: { type: "website", url, siteName, title, description, images: [ogImage] },
    twitter: { card: "summary_large_image", title, description, images: [ogImage.url] }
  } satisfies Metadata;
}

export const repositoryUrl = "https://github.com/jorgeasaurus/EndpointJobs";

export function absoluteUrl(path: string) {
  return new URL(path, siteUrl).toString();
}

// Next's `Route` type admits only links it can check at build time, so a path
// with a runtime segment has to be asserted into it.
export function getJobPath(jobId: string) {
  return `/jobs/${encodeURIComponent(jobId)}` as Route;
}

export function getJobsDirectoryPath(page = 1) {
  return (page > 1 ? `/jobs?page=${page}` : "/jobs") as Route;
}

export function getEndpointToolPath(tool: EndpointTool) {
  return `/${getEndpointToolSlug(tool)}` as Route;
}

export function getJobUrl(jobId: string) {
  return absoluteUrl(getJobPath(jobId));
}

export function getEndpointToolUrl(tool: EndpointTool) {
  return absoluteUrl(getEndpointToolPath(tool));
}

export function getBoardPath(): Route {
  return "/board";
}

/** Board preset to remote roles. */
export function getRemoteJobsPath(): Route {
  return "/remote";
}

export function getApiDocsPath(): Route {
  return "/api-docs";
}

export function getMcpDocsPath(): Route {
  return "/mcp";
}

/** A file in `public`, which `Route` does not list. */
export function getOpenApiPath() {
  return "/openapi.json" as Route;
}

export function getRssFeedPath(): Route {
  return "/feed.xml";
}

export function getRssFeedUrl(searchParams: Record<string, string> = {}) {
  const url = new URL(getRssFeedPath(), siteUrl);
  for (const [key, value] of Object.entries(searchParams)) {
    if (value.trim()) url.searchParams.set(key, value.trim());
  }
  url.searchParams.sort();
  return url.toString();
}

export function rssFeedAlternates({ searchParams, title = `${siteName} RSS Feed` }: {
  searchParams?: Record<string, string>;
  title?: string;
} = {}) {
  return { "application/rss+xml": [{ url: getRssFeedUrl(searchParams), title }] };
}
