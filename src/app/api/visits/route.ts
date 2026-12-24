import { countsAsVisit, isSameOrigin, resolveVisitStore, runVisitCommand } from "@/lib/visits";

export const dynamic = "force-dynamic";

export async function GET() {
  return visitResponse("get");
}

export async function POST(request: Request) {
  const { headers } = request;
  if (!isSameOrigin(headers.get("origin"), headers.get("x-forwarded-host") ?? headers.get("host"))) {
    return Response.json({ count: null }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  return visitResponse(countsAsVisit(headers.get("user-agent") ?? "") ? "incr" : "get");
}

async function visitResponse(command: "get" | "incr") {
  const headers = { "cache-control": "no-store" };
  const store = resolveVisitStore();
  if (!store) return Response.json({ count: null }, { headers });

  try {
    return Response.json({ count: await runVisitCommand(command, store) }, { headers });
  } catch (error) {
    console.error("visit counter failed", error instanceof Error ? error.message : error);
    return Response.json({ count: null }, { status: 502, headers });
  }
}
