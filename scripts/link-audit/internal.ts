import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

import { extractLinks, mapBounded, normalizeLink, request, type Observation } from "./check";

type InternalResult = Observation & { observations: Observation[] };

const maxCrawledUrls = 10_000;
const robotsNoindex = /<meta\b[^>]*name="robots"[^>]*content="[^"]*noindex/i;

export async function auditInternal(base: string) {
  const { origin } = new URL(base);
  const sitemapUrls = await loadSitemap(origin);
  const seen = new Set([`${origin}/`, `${origin}/api-docs`, ...sitemapUrls]);
  const externalNavigation = new Set<string>();
  const results: InternalResult[] = [];

  let queue = [...seen];
  while (queue.length > 0) {
    if (seen.size > maxCrawledUrls) throw new Error("Internal crawl exceeded 10,000 URLs");
    const pages = await mapBounded(queue, 6, (url) => checkPage(url, origin));
    results.push(...pages.map(({ result }) => result));

    const known = seen.size;
    for (const link of pages.flatMap((page) => page.links)) {
      (new URL(link).origin === origin ? seen : externalNavigation).add(link);
    }
    // A Set keeps insertion order, so the new pages are the ones past the old size.
    queue = [...seen].slice(known);
    console.log(`Internal: ${results.length} checked, ${queue.length} newly discovered`);
  }
  return {
    sitemapUrls: sitemapUrls.length,
    results: results.sort((a, b) => a.url.localeCompare(b.url)),
    externalNavigation: [...externalNavigation].sort()
  };
}

async function loadSitemap(origin: string) {
  const { observation, body } = await request(`${origin}/sitemap.xml`, { allowedInternalOrigin: origin });
  if (observation.outcome !== "reachable") throw new Error("Cannot load sitemap");
  const loc = z.string()
    .transform((value) => normalizeLink(value, origin))
    .pipe(z.string({ error: "Sitemap contains an invalid HTTP URL" })
      .startsWith(`${origin}/`, { error: "Sitemap contains another origin" }));
  const sitemap = z.object({ urlset: z.object({ url: z.array(z.object({ loc })).min(1) }) });
  const parser = new XMLParser({ isArray: (name) => name === "url" });
  return sitemap.parse(parser.parse(body)).urlset.url.map((entry) => entry.loc);
}

async function checkPage(url: string, origin: string) {
  const check = () => request(url, { allowedInternalOrigin: origin });
  const first = await check();
  const needsRetry = first.observation.outcome === "dead" || first.observation.outcome === "transient";
  const { observation, body } = needsRetry ? await check() : first;
  const observations = needsRetry ? [first.observation, observation] : [observation];
  const doubt = findDoubt(observations, body);
  const result: InternalResult = {
    ...observation,
    ...(doubt ? { outcome: "unverified", reason: doubt } : {}),
    observations
  };
  return { result, links: extractLinks(body, observation.finalUrl ?? url) };
}

/** Why the last response is not proof on its own. */
function findDoubt(observations: Observation[], body: string) {
  const outcomes = observations.map(({ outcome }) => outcome);
  const [first, last] = [outcomes[0], outcomes.at(-1)];
  if (last === "reachable" && robotsNoindex.test(body)) {
    return "HTTP success with noindex; inspect for streamed not-found";
  }
  if (last === "reachable" && first !== "reachable") {
    return `Recovered after initial ${first}; destination was not consistently reachable`;
  }
  if (last === "dead" && first !== "dead") return "Not-found response was not confirmed by both attempts";
  return undefined;
}
