import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";

import { jobsFeedCacheTag, jobsFeedRevalidateSeconds } from "@/lib/jobs-feed-config";
import { revalidatePublishedFeed } from "@/lib/published-jobs-feed";
import { isRevalidateAuthorized } from "@/lib/revalidate-auth";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store", "Vercel-CDN-Cache-Control": "no-store" };
const requestBody = z.object({ updatedAt: z.string().trim() });

export async function POST(request: Request) {
  if (!isRevalidateAuthorized(request.headers.get("authorization"), process.env.REVALIDATE_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }

  const body = requestBody.safeParse(await request.json().catch(() => undefined));
  const { revalidated, updatedAt } = await revalidatePublishedFeed(body.data?.updatedAt || undefined, () => {
    revalidateTag(jobsFeedCacheTag, { expire: 0 });
    for (const path of ["/", "/board", "/remote", "/jobs", "/api/jobs", "/api/board", "/api/board/map"]) {
      revalidatePath(path);
    }
    revalidatePath("/jobs/[id]", "page");
    revalidatePath("/[tool]", "page");
  });

  return revalidated
    ? Response.json({ revalidated, revalidateSeconds: jobsFeedRevalidateSeconds, updatedAt }, { headers: noStore })
    : Response.json({ revalidated, error: "snapshot-not-ready", updatedAt }, { status: 503, headers: noStore });
}
