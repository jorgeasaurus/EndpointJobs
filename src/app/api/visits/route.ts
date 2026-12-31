import { countsAsVisit, isSameOrigin, resolveVisitStore, runVisitCommand } from "@/lib/visits";

export const dynamic = "force-dynamic";

export async function GET() {
  return visitResponse("get");
}

export async function POST({ headers }: Request) {
  if (!isSameOrigin(headers.get("origin"), headers.get("x-forwarded-host") ?? headers.get("host"))) {
    return countResponse(null, 403);
  }
  return visitResponse(countsAsVisit(headers.get("user-agent") ?? "") ? "incr" : "get");
}

async function visitResponse(command: "get" | "incr") {
  const store = resolveVisitStore();
  if (!store) return countResponse(null, 200);
  try {
    return countResponse(await runVisitCommand(command, store), 200);
  } catch (error) {
    console.error("visit counter failed", error instanceof Error ? error.message : error);
    return countResponse(null, 502);
  }
}

function countResponse(count: number | null, status: number) {
  return Response.json({ count }, { status, headers: { "cache-control": "no-store" } });
}
