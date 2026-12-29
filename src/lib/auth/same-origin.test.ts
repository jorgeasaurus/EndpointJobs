import assert from "node:assert/strict";
import test from "node:test";

import {
  checkSameOriginMutation,
  isJsonContentType,
  normalizeHost,
  originMatchesHost,
  rejectCrossOriginMutation
} from "./same-origin";

test("normalizeHost takes the first host entry and lowercases it", () => {
  assert.equal(normalizeHost("EndpointJobs.dev"), "endpointjobs.dev");
  assert.equal(normalizeHost("endpointjobs.dev, proxy.internal"), "endpointjobs.dev");
  assert.equal(normalizeHost("  localhost:3000  "), "localhost:3000");
  assert.equal(normalizeHost(""), null);
  assert.equal(normalizeHost(null), null);
});

test("originMatchesHost validates scheme, host, and optional forwarded protocol", () => {
  assert.equal(originMatchesHost("https://endpointjobs.dev", "endpointjobs.dev"), true);
  assert.equal(originMatchesHost("https://ENDPOINTJOBS.DEV", "endpointjobs.dev"), true);
  assert.equal(originMatchesHost("https://endpointjobs.dev", "endpointjobs.dev, internal", "https"), true);
  assert.equal(originMatchesHost("http://localhost:3000", "localhost:3000", "http"), true);

  assert.equal(originMatchesHost("http://endpointjobs.dev", "endpointjobs.dev", "https"), false);
  assert.equal(originMatchesHost("https://sub.endpointjobs.dev", "endpointjobs.dev"), false);
  assert.equal(originMatchesHost("https://evil.example", "endpointjobs.dev"), false);
  assert.equal(originMatchesHost("null", "endpointjobs.dev"), false);
  assert.equal(originMatchesHost("ftp://endpointjobs.dev", "endpointjobs.dev"), false);
  assert.equal(originMatchesHost(null, "endpointjobs.dev"), false);
  assert.equal(originMatchesHost("https://endpointjobs.dev", null), false);
});

test("isJsonContentType allows application/json with optional parameters", () => {
  assert.equal(isJsonContentType("application/json"), true);
  assert.equal(isJsonContentType("application/json; charset=utf-8"), true);
  assert.equal(isJsonContentType("Application/JSON;charset=UTF-8"), true);
  assert.equal(isJsonContentType("text/plain"), false);
  assert.equal(isJsonContentType("text/plain; charset=utf-8"), false);
  assert.equal(isJsonContentType("application/x-www-form-urlencoded"), false);
  assert.equal(isJsonContentType(null), false);
});

test("checkSameOriginMutation enforces Origin, Sec-Fetch-Site, and optional JSON content-type", () => {
  const validJson = new Request("https://endpointjobs.dev/api/account/delete", {
    method: "POST",
    headers: {
      host: "endpointjobs.dev",
      origin: "https://endpointjobs.dev",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json; charset=utf-8"
    }
  });
  assert.deepEqual(checkSameOriginMutation(validJson, { requireJson: true }), { ok: true });

  const validForwardedHost = new Request("http://127.0.0.1:3000/api/account/saved", {
    method: "DELETE",
    headers: {
      host: "127.0.0.1:3000",
      "x-forwarded-host": "endpointjobs.dev, edge.vercel.internal",
      "x-forwarded-proto": "https",
      origin: "https://endpointjobs.dev",
      "sec-fetch-site": "same-origin"
    }
  });
  assert.deepEqual(checkSameOriginMutation(validForwardedHost), { ok: true });

  const missingOrigin = new Request("https://endpointjobs.dev/api/account/delete", {
    method: "POST",
    headers: {
      host: "endpointjobs.dev",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json"
    }
  });
  assert.equal(checkSameOriginMutation(missingOrigin, { requireJson: true }).ok, false);

  for (const site of ["cross-site", "same-site", "none"]) {
    const blocked = new Request("https://endpointjobs.dev/api/account/delete", {
      method: "POST",
      headers: {
        host: "endpointjobs.dev",
        origin: "https://endpointjobs.dev",
        "sec-fetch-site": site,
        "content-type": "application/json"
      }
    });
    const result = checkSameOriginMutation(blocked, { requireJson: true });
    assert.equal(result.ok, false, site);
    if (!result.ok) assert.equal(result.status, 403, site);
  }

  const siblingSubdomain = new Request("https://endpointjobs.dev/api/account/delete", {
    method: "POST",
    headers: {
      host: "endpointjobs.dev",
      origin: "https://blog.endpointjobs.dev",
      "sec-fetch-site": "same-site",
      "content-type": "application/json"
    }
  });
  const siblingResult = checkSameOriginMutation(siblingSubdomain, { requireJson: true });
  assert.equal(siblingResult.ok, false);
  if (!siblingResult.ok) assert.equal(siblingResult.status, 403);

  const textPlain = new Request("https://endpointjobs.dev/api/account/delete", {
    method: "POST",
    headers: {
      host: "endpointjobs.dev",
      origin: "https://endpointjobs.dev",
      "sec-fetch-site": "same-origin",
      "content-type": "text/plain"
    }
  });
  const response = rejectCrossOriginMutation(textPlain, { requireJson: true });
  assert.equal(response?.status, 415);
});
