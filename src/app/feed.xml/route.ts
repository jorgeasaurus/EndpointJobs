import { jobsApiHeaders } from "@/lib/jobs-api";
import { createJobsRssResponse } from "@/lib/jobs-rss";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

export async function GET(request: Request) {
  return createJobsRssResponse(await getPublishedJobsFeed(), request.url);
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: jobsApiHeaders });
}
