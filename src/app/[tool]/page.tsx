import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { JobBoard } from "@/components/job-board";
import { withInitialTools } from "@/components/job-board/filter-model";
import { getActiveBoardFeed, queryBoardPage } from "@/lib/board-page";
import { getEndpointToolSeo } from "@/lib/job-seo";
import {
  endpointToolOptions,
  getEndpointToolBySlug,
  getEndpointToolLabel,
  getEndpointToolSlug
} from "@/lib/job-taxonomy";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

import {
  getEndpointToolUrl,
  ogImage,
  rssFeedAlternates,
  siteDescription,
  siteName
} from "../site-metadata";

type ToolPageProps = {
  params: Promise<{ tool: string }>;
};

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

// Static app segments (`/board`, `/remote`, `/jobs`, `/privacy`, `/api`, `/api-docs`) are
// more specific than this `[tool]` param, so those routes keep winning. Only
// taxonomy slugs are generated; anything else 404s.
export const dynamicParams = false;

export function generateStaticParams() {
  return endpointToolOptions.map((tool) => ({
    tool: getEndpointToolSlug(tool)
  }));
}

export async function generateMetadata({ params }: ToolPageProps): Promise<Metadata> {
  const { tool: slug } = await params;
  const tool = getEndpointToolBySlug(slug);

  if (!tool) {
    return {
      title: "Tool not found",
      description: siteDescription,
      robots: { index: false, follow: false }
    };
  }

  const { title, description } = getEndpointToolSeo(tool);
  const url = getEndpointToolUrl(tool);

  return {
    title,
    description,
    alternates: {
      canonical: url,
      types: rssFeedAlternates({
        searchParams: { tools: tool },
        title: `${siteName} — ${getEndpointToolLabel(tool)} RSS Feed`
      })
    },
    openGraph: {
      type: "website",
      url,
      siteName,
      title,
      description,
      images: [ogImage]
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage.url]
    },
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
}

export default async function EndpointToolPage({ params }: ToolPageProps) {
  const { tool: slug } = await params;
  const tool = getEndpointToolBySlug(slug);

  if (!tool) {
    notFound();
  }

  const activeFeed = getActiveBoardFeed(await getPublishedJobsFeed());
  const initialPage = queryBoardPage(activeFeed, withInitialTools([tool]), 1);

  return <JobBoard initialPage={initialPage} initialSelectedTools={[tool]} />;
}
