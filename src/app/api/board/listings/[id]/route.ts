import { getMemoizedActiveBoardFeed } from "@/lib/active-board-feed";
import { boardCacheHeaders } from "@/lib/board-page";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

export const revalidate = 3600;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const feed = getMemoizedActiveBoardFeed(new Date(), await getPublishedJobsFeed());
  const job = feed.jobs.find((listing) => listing.id === id);
  if (!job) {
    const headers = { "Cache-Control": "no-store", "Vercel-CDN-Cache-Control": "no-store" };
    return Response.json({ error: "Listing not found" }, { status: 404, headers });
  }
  return Response.json({ description: job.description ?? null }, { headers: boardCacheHeaders });
}
