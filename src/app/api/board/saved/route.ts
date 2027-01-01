import { savedIdsForRequest } from "@/app/api/board/saved/saved-ids";
import { filterStateFromSearchParams } from "@/components/job-board/filter-url";
import { privateHeaders } from "@/lib/account/saved-board";
import { getMemoizedActiveBoardFeed } from "@/lib/active-board-feed";
import { queryBoardPage, readPageNumber } from "@/lib/board-page";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const saved = await savedIdsForRequest(parameters);
  if (saved.kind === "refused") return saved.response;

  const feed = getMemoizedActiveBoardFeed(new Date(), await getPublishedJobsFeed());
  const page = readPageNumber(parameters.get("page"));
  const body = queryBoardPage(feed, filterStateFromSearchParams(parameters), page, { savedIds: saved.ids });
  return Response.json(body, { headers: privateHeaders });
}
