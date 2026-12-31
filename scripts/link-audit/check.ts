import { decodeHTMLAttribute } from "entities";

import { requestPublic, UnsafeDestinationError } from "./network";
import { getProviderProbe } from "./providers";

export type Outcome = "reachable" | "dead" | "blocked" | "auth" | "rate-limited" | "transient" | "unverified";
type Verdict = { outcome: Outcome; reason: string };
export type Observation = Verdict & { url: string; status?: number; finalUrl?: string };

type Page = { status: number; title: string; url: string; requestedUrl: string };

const maxBodyBytes = 8_000_000;
const challengeTitle =
  /just a moment|access denied|security check|verify you are human|attention required|robot or human/i;

/** The first matching rule wins. */
const verdictRules: ReadonlyArray<Verdict & { matches: (page: Page) => boolean }> = [
  {
    outcome: "blocked",
    reason: "Access/bot protection; destination validity unknown",
    matches: ({ status, title }) => status === 403 || status === 999 || challengeTitle.test(title)
  },
  { outcome: "rate-limited", reason: "Rate limited; not a dead link", matches: ({ status }) => status === 429 },
  {
    outcome: "auth",
    reason: "Authentication required",
    matches: ({ status, url }) => status === 401 || /\/(?:login|signin|authwall)(?:\/|$)/i.test(new URL(url).pathname)
  },
  {
    outcome: "transient",
    reason: "Server/timeout failure",
    matches: ({ status }) => status >= 500 || status === 408
  },
  {
    outcome: "unverified",
    reason: "Redirected to a different resource; posting availability unverified",
    matches: (page) => (isSuccess(page) || isMissing(page)) && !isSameResource(page.requestedUrl, page.url)
  },
  { outcome: "dead", reason: "HTTP 404 or 410; requires repeat confirmation", matches: isMissing },
  { outcome: "reachable", reason: "HTTP success; does not prove vacancy remains open", matches: isSuccess }
];

export function classify(status: number, body: string, url: string, requestedUrl = url): Verdict {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? "";
  const rule = verdictRules.find(({ matches }) => matches({ status, title, url, requestedUrl }));
  return { outcome: rule?.outcome ?? "unverified", reason: rule?.reason ?? `Unexpected HTTP ${status}` };
}

export async function request(
  url: string,
  options: { allowedInternalOrigin?: string } = {}
): Promise<{ observation: Observation; body: string }> {
  try {
    const { response, cleanup } = await requestPublic(url, {
      ...options,
      signal: AbortSignal.timeout(20_000),
      headers: {
        "User-Agent": "EndpointJobs-LinkAudit/1.0",
        Accept: "text/html,application/json,application/xml;q=0.9,*/*;q=0.8"
      }
    });
    const { body, isTruncated } = await readBody(response).finally(cleanup);
    const verdict: Verdict = isTruncated
      ? { outcome: "unverified", reason: "Response exceeded 8 MB audit limit; coverage incomplete" }
      : classify(response.status, body, response.url, url);
    return { body, observation: { url, status: response.status, finalUrl: response.url, ...verdict } };
  } catch (error) {
    const outcome = error instanceof UnsafeDestinationError ? "blocked" : "transient";
    return { body: "", observation: { url, outcome, reason: error instanceof Error ? error.message : String(error) } };
  }
}

/** Bounds memory even for unexpectedly large destination documents. */
async function readBody(response: Response) {
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  const reader = response.body?.getReader();
  while (reader && bytes < maxBodyBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    body += decoder.decode(value, { stream: true });
  }
  await reader?.cancel();
  return { body, isTruncated: bytes >= maxBodyBytes };
}

export async function mapBounded<T, R>(items: readonly T[], concurrency: number, work: (item: T) => Promise<R>) {
  if (concurrency < 1) throw new Error("Concurrency must be a positive integer");
  const results: R[] = [];
  const queue = items.entries();
  const drain = async () => {
    // Every worker drains the same iterator.
    for (const [index, item] of queue) results[index] = await work(item);
  };
  await Promise.all(Array.from({ length: concurrency }, drain));
  return results;
}

export function normalizeLink(href: string, base: string) {
  const url = URL.parse(href, base);
  if (!url || !/^https?:$/.test(url.protocol)) return undefined;
  url.hash = "";
  return url.href;
}

// Complete tags are consumed, so quoted attribute values cannot introduce fake anchors.
const attributeText = String.raw`[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*`;
const endOfName = String.raw`\b(?![a-z\d:-]+\b)`;
const markup = new RegExp([
  String.raw`<!--[\s\S]*?(?:-->|$)`,
  "<![^>]*>",
  String.raw`<(script|style|textarea|title)${endOfName}${attributeText}>[\s\S]*?(?:</\1\s*>|$)`,
  `<a${endOfName}(?<anchor>${attributeText})>`,
  `</?[a-z]${attributeText}>`
].join("|"), "gi");
const attribute = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

export function extractLinks(html: string, base: string) {
  const links = Array.from(html.matchAll(markup), ({ groups }) => {
    // HTML uses the first occurrence of a duplicate attribute.
    const href = groups?.anchor?.matchAll(attribute).find(([, name = ""]) => name.toLowerCase() === "href");
    const value = href?.slice(2).find((quoted) => quoted !== undefined) ?? "";
    return href && normalizeLink(decodeHTMLAttribute(value), base);
  });
  return [...new Set(links.filter((link) => link !== undefined))];
}

function isSuccess({ status }: Page) {
  return status >= 200 && status < 300;
}

function isMissing({ status }: Page) {
  return status === 404 || status === 410;
}

function isSameResource(requested: string, final: string) {
  const probe = getProviderProbe(requested);
  return canonicalUrl(requested) === canonicalUrl(final) || (probe && probe.url === getProviderProbe(final)?.url);
}

function canonicalUrl(value: string) {
  const url = new URL(value);
  url.protocol = "https:";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/$/, "");
  const identity = new URLSearchParams(
    [...url.searchParams].filter(([key]) => !/^utm_/i.test(key) && key !== "trk" && key !== "gh_src")
  );
  identity.sort();
  url.search = identity.toString();
  return url.href;
}
