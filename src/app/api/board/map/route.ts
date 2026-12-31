import { filterStateFromSearchParams } from "@/components/job-board/filter-url";
import { getMemoizedActiveBoardFeed } from "@/lib/active-board-feed";
import { boardCacheHeaders, queryBoardMap } from "@/lib/board-page";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

export const revalidate = 3600;

export async function GET(request: Request) {
  const feed = getMemoizedActiveBoardFeed(new Date(), await getPublishedJobsFeed());
  const jobs = queryBoardMap(feed, filterStateFromSearchParams(new URL(request.url).searchParams));
  return Response.json({ jobs }, { headers: boardCacheHeaders });
}
