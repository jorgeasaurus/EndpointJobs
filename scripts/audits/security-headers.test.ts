import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildContentSecurityPolicy, buildSecurityHeaders } from "../../src/lib/security-headers";
import { defined } from "./defined";

test("security headers include HSTS, framing, sniffing, referrer, permissions, and CSP", () => {
  const headers = new Map(buildSecurityHeaders().map((entry) => [entry.key, entry.value]));
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(headers.get("X-Frame-Options"), "DENY");
  assert.equal(headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(headers.get("Strict-Transport-Security") ?? "", /max-age=\d+/);
  assert.ok(headers.get("Permissions-Policy"));

  const csp = headers.get("Content-Security-Policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /https:\/\/\*\.supabase\.co/);
  assert.match(csp, /https:\/\/appreciate-button\.com/);
  assert.match(csp, /https:\/\/\*\.basemaps\.cartocdn\.com/);
  assert.match(csp, /worker-src 'self' blob:/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
});

test("CSP includes configured Supabase origin and dev-only unsafe-eval", () => {
  const custom = buildContentSecurityPolicy({ supabaseUrl: "http://127.0.0.1:54321" });
  assert.match(custom, /http:\/\/127\.0\.0\.1:54321/);
  assert.match(custom, /ws:\/\/127\.0\.0\.1:54321/);
  assert.doesNotMatch(custom, /'unsafe-eval'/);

  const dev = buildContentSecurityPolicy({ isDev: true });
  assert.match(dev, /'unsafe-eval'/);
});

test("next.config.ts applies security headers and workflows are pinned with scoped write permissions", () => {
  const nextConfig = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  assert.match(nextConfig, /buildSecurityHeaders/);
  assert.match(nextConfig, /async headers\(\)/);

  for (const workflow of ["ci.yml", "refresh-jobs.yml", "react-doctor.yml"]) {
    const content = readFileSync(new URL(`../../.github/workflows/${workflow}`, import.meta.url), "utf8");
    const usesMatches = [...content.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)].map((match) => defined(match[1]));
    assert.ok(usesMatches.length > 0, `${workflow} should declare actions`);
    for (const ref of usesMatches) {
      assert.match(ref, /@[0-9a-f]{40}$/, `${workflow} action ${ref} must be pinned to a full commit SHA`);
    }
  }

  const refresh = readFileSync(new URL("../../.github/workflows/refresh-jobs.yml", import.meta.url), "utf8");
  const beforeJobs = refresh.split(/^jobs:/m)[0] ?? "";
  assert.match(beforeJobs, /contents:\s*read/);
  assert.doesNotMatch(beforeJobs, /contents:\s*write/);
  assert.match(refresh, /\n  commit:\n[\s\S]*?contents:\s*write/);
});
