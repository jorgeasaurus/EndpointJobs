/** Native MCP clients omit Origin. Browser clients require an explicit allowed origin. */
export function withMcpHttp(
  handler: (request: Request) => Promise<Response>,
  allowedOrigins: readonly string[]
) {
  return async (request: Request) => {
    const origin = request.headers.get("origin");
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
    if (origin !== null && !allowedOrigins.includes(origin)) {
      return new Response("Origin not allowed", { status: 403, headers });
    }
    if (origin) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Expose-Headers", "MCP-Protocol-Version");
    }
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      // Allow protocol evolution without reflecting arbitrary application headers.
      const requested = (request.headers.get("access-control-request-headers") ?? "")
        .split(",").map((header) => header.trim().toLowerCase()).filter(Boolean);
      if (!requested.every((header) => /^(?:accept|content-type|mcp-[a-z0-9-]+)$/.test(header))) {
        return new Response("Header not allowed", { status: 403, headers });
      }
      headers.set("Access-Control-Allow-Headers", requested.join(", "));
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      headers.set("Allow", "POST, OPTIONS");
      return new Response("Use POST for stateless MCP requests", { status: 405, headers });
    }
    const response = await handler(request);
    for (const [key, value] of headers) response.headers.set(key, value);
    return response;
  };
}

export function getMcpAllowedOrigins(requestUrl: string) {
  const { VERCEL, VERCEL_URL, VERCEL_BRANCH_URL, MCP_ALLOWED_ORIGINS = "" } = process.env;
  const { hostname, origin } = new URL(requestUrl);
  const isLocal = !VERCEL && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  return [
    "https://endpointjobs.dev",
    "https://www.endpointjobs.dev",
    ...[VERCEL_URL, VERCEL_BRANCH_URL].flatMap((host) => host ? [`https://${host}`] : []),
    ...MCP_ALLOWED_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean),
    ...(isLocal ? [origin] : [])
  ];
}
