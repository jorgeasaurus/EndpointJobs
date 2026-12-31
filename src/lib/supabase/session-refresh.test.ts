import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  AUTH_LOOKUP_TIMEOUT_MS,
  AUTH_TOKEN_TIMEOUT_MS,
  authFetchSignal,
  authFetchTimeoutMs,
  fetchWithAuthOnlyDeadline,
  isSupabaseAuthRequest,
  skipsSessionRefresh
} from "./session-refresh";

test("session refresh skips the jobs API, MCP, and static assets", () => {
  for (const pathname of [
    "/api/jobs",
    "/api/jobs/adzuna-1",
    "/api/board",
    "/api/board/map",
    "/api/board/listings/example",
    "/api/mcp",
    "/api/internal/revalidate",
    "/api/visits",
    "/mcp",
    "/mcp/guide",
    "/_next/static/chunks/app.js",
    "/_next/image",
    "/favicon.ico",
    "/og-image.png",
    "/maplibre/worker.mjs",
    "/openapi.json"
  ]) {
    assert.equal(skipsSessionRefresh(pathname), true, pathname);
  }
});

test("session refresh still runs for the board, auth callback, and saved board API", () => {
  for (const pathname of [
    "/",
    "/board",
    "/jobs",
    "/jobs/example",
    "/privacy",
    "/auth/callback",
    "/api-docs",
    "/api/board/saved",
    "/api/board/saved/map",
    "/api/account/export"
  ]) {
    assert.equal(skipsSessionRefresh(pathname), false, pathname);
  }
});

test("proxy matcher excludes public APIs and static files while keeping /api/board/saved*", () => {
  const source = readFileSync(new URL("../../proxy.ts", import.meta.url), "utf8");
  assert.match(source, /api\/jobs/);
  assert.match(source, /api\/board/);
  assert.match(source, /api\/mcp/);
  assert.match(source, /api\/internal/);
  assert.match(source, /mcp/);
  assert.match(source, /_next\/static/);
  assert.match(source, /export async function proxy/);

  const matcherMatch = source.match(/matcher:\s*\[\s*(?:\/\*[\s\S]*?\*\/\s*)?"([^"]+)"/);
  assert.ok(matcherMatch?.[1], "proxy matcher string not found");
  const pattern = new RegExp(`^${matcherMatch[1].replace(/\\\\/g, "\\")}$`);
  for (const included of ["/board", "/api/board/saved", "/api/board/saved/map", "/api/account/delete"]) {
    assert.equal(pattern.test(included), true, `expected proxy matcher to include ${included}`);
  }
  for (const excluded of ["/api/jobs", "/api/board", "/api/board/map", "/api/board/listings/example", "/api/mcp", "/api/visits"]) {
    assert.equal(pattern.test(excluded), false, `expected proxy matcher to exclude ${excluded}`);
  }

  const requireUserSource = readFileSync(new URL("../account/require-user.ts", import.meta.url), "utf8");
  assert.match(requireUserSource, /fetchWithAuthOnlyDeadline/);
});

test("fetchWithAuthOnlyDeadline applies the auth deadline only to /auth/v1/* requests", async () => {
  assert.equal(isSupabaseAuthRequest("https://project.supabase.co/auth/v1/user"), true);
  assert.equal(isSupabaseAuthRequest("http://127.0.0.1:54321/auth/v1/token?grant_type=refresh_token"), true);
  assert.equal(isSupabaseAuthRequest(new URL("https://project.supabase.co/auth/v1/logout?scope=local")), true);
  assert.equal(isSupabaseAuthRequest("https://project.supabase.co/rest/v1/saved_jobs?select=job_id"), false);
  assert.equal(isSupabaseAuthRequest("https://project.supabase.co/rest/v1/rpc/record_job_view"), false);
  assert.equal(isSupabaseAuthRequest("not a url"), false);
  assert.equal(isSupabaseAuthRequest("project:auth/v1/user"), true);

  const seen: { url: string; hasSignal: boolean }[] = [];
  const stubFetch: typeof fetch = async (input, init) => {
    const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    seen.push({ url, hasSignal: Boolean(init?.signal) });
    return new Response(null, { status: 200 });
  };

  await fetchWithAuthOnlyDeadline("https://project.supabase.co/auth/v1/user", {}, stubFetch);
  await fetchWithAuthOnlyDeadline("https://project.supabase.co/rest/v1/saved_jobs", {}, stubFetch);
  assert.deepEqual(seen, [
    { url: "https://project.supabase.co/auth/v1/user", hasSignal: true },
    { url: "https://project.supabase.co/rest/v1/saved_jobs", hasSignal: false }
  ]);
});

test("a non-token request with a session cookie still gets an abort signal", () => {
  const timeouts: number[] = [];
  const signal = authFetchSignal(
    "https://project.supabase.co/auth/v1/user",
    { headers: { cookie: "sb-project-auth-token=session" } },
    (ms) => {
      timeouts.push(ms);
      return AbortSignal.timeout(ms);
    }
  );
  assert.deepEqual(timeouts, [AUTH_LOOKUP_TIMEOUT_MS]);
  assert.equal(signal.aborted, false);

  const caller = AbortSignal.abort();
  const combined = authFetchSignal("https://project.supabase.co/auth/v1/user", { signal: caller }, (ms) => {
    timeouts.push(ms);
    return AbortSignal.timeout(ms);
  });
  assert.equal(combined.aborted, true);
});

test("the token endpoint still aborts, including when a session cookie is present", () => {
  const timeouts: number[] = [];
  const signal = authFetchSignal(
    "http://127.0.0.1:54321/auth/v1/token?grant_type=refresh_token",
    { headers: { cookie: "sb-project-auth-token=session" } },
    (ms) => {
      timeouts.push(ms);
      return new AbortController().signal;
    }
  );
  assert.deepEqual(timeouts, [AUTH_TOKEN_TIMEOUT_MS]);
  assert.equal(signal.aborted, false);
});

test("only the token endpoint gets the longer auth deadline", () => {
  const token = "https://project.supabase.co/auth/v1/token?grant_type=refresh_token";
  assert.equal(authFetchTimeoutMs(token), AUTH_TOKEN_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs(new URL(token)), AUTH_TOKEN_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs(new Request(token)), AUTH_TOKEN_TIMEOUT_MS);
  assert.equal(
    authFetchTimeoutMs("http://127.0.0.1:54321/auth/v1/token?grant_type=refresh_token"),
    AUTH_TOKEN_TIMEOUT_MS
  );
  assert.equal(authFetchTimeoutMs("https://project.supabase.co/auth/v1/user"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("https://project.supabase.co/auth/v1/user?next=/auth/v1/token"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("https://project.supabase.co/auth/v1/logout?scope=local"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("https://project.supabase.co/auth/v1/token/extra"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("https://project.supabase.co/auth/v1/token/"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("https://project.supabase.co/auth/v1/token.evil"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("/auth/v1/token"), AUTH_LOOKUP_TIMEOUT_MS);
  assert.equal(authFetchTimeoutMs("not a url"), AUTH_LOOKUP_TIMEOUT_MS);
});

test("a failed session refresh keeps cookies that were already rotated", () => {
  const source = readFileSync(new URL("./proxy.ts", import.meta.url), "utf8");
  assert.match(source, /return supabaseResponse;/);
  assert.doesNotMatch(source, /catch\s*\{[^}]*NextResponse\.next/);
  assert.match(source, /fetchWithAuthDeadline/);
  assert.doesNotMatch(source, /preserveSessionRefresh/);
});
