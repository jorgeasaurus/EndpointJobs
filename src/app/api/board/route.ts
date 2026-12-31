import { filterStateFromSearchParams } from "@/components/job-board/filter-url";
import { getMemoizedActiveBoardFeed } from "@/lib/active-board-feed";
import { boardCacheHeaders, queryBoardPage, readPageNumber } from "@/lib/board-page";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

export const revalidate = 3600;

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const feed = getMemoizedActiveBoardFeed(new Date(), await getPublishedJobsFeed());
  const page = readPageNumber(parameters.get("page"));
  const body = queryBoardPage(feed, filterStateFromSearchParams(parameters), page);
  return Response.json(body, { headers: boardCacheHeaders });
}
