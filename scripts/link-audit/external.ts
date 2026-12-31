import { setTimeout as delay } from "node:timers/promises";

import type { Job } from "../../src/types/job";
import { mapBounded, normalizeLink, request, type Observation } from "./check";
import { classifyProviderPayload, getProviderProbe, type ProviderProbe } from "./providers";

type Destination = { url: string; jobIds: string[]; sources: string[] };
export type ExternalResult = Destination & { outcome: Observation["outcome"]; observations: Observation[] };

export async function auditExternal(jobs: readonly Job[], navigationUrls: readonly string[] = []) {
  const listed = collectDestinations(jobs);
  const listedUrls = new Set(listed.map(({ url }) => url));
  const navigation = [...new Set(navigationUrls.map(destinationKey))]
    .filter((url) => !listedUrls.has(url))
    .map((url) => ({ url, jobIds: [], sources: ["site-navigation"] }));

  const hosts = Map.groupBy([...listed, ...navigation], ({ url }) => URL.parse(url)?.host);
  // One request chain per destination host and at most eight chains in flight.
  const results = await mapBounded([...hosts.values()].sort((a, b) => b.length - a.length), 8, async (group) => {
    const entries: ExternalResult[] = [];
    for (const destination of group) {
      entries.push(await checkDestination(destination));
      await delay(150);
    }
    console.log(`External: ${entries.length} destinations checked on ${URL.parse(group[0]?.url ?? "")?.host}`);
    return entries;
  });
  return results.flat().sort((a, b) => a.url.localeCompare(b.url));
}

export function collectDestinations(jobs: readonly Job[]): Destination[] {
  const listings = jobs.flatMap(({ id, source, sourceUrl, applyUrl }) =>
    [sourceUrl, applyUrl].filter((url) => url).map((url = "") => ({ url: destinationKey(url), id, source })));
  return Array.from(Map.groupBy(listings, ({ url }) => url), ([url, entries]) => ({
    url,
    jobIds: [...new Set(entries.map(({ id }) => id))],
    sources: [...new Set(entries.map(({ source }) => source))]
  }));
}

export async function checkDestination(destination: Destination): Promise<ExternalResult> {
  const checkPage = async () => (await request(destination.url)).observation;
  const probe = getProviderProbe(destination.url);
  const page = await checkPage();
  const api = probe && await checkProvider(probe);
  const observations = api ? [page, api] : [page];

  // A recognized response from the original job-ID API independently proves removal,
  // even when the HTML redirects to a board. Its own redirect/transport guards still apply.
  const lastDead = observations.findLast(({ outcome }) => outcome === "dead");
  if (!lastDead) {
    // A live API does not repair a broken application URL; both must be reachable.
    const broken = observations.find(({ outcome }) => outcome !== "reachable");
    return { ...destination, outcome: broken?.outcome ?? "reachable", observations };
  }
  await delay(500);
  const repeat = probe && lastDead === api ? await checkProvider(probe) : await checkPage();
  const outcome = repeat.outcome === "dead" ? "dead" : "unverified";
  return { ...destination, outcome, observations: [...observations, repeat] };
}

async function checkProvider(probe: ProviderProbe): Promise<Observation> {
  const { observation, body } = await request(probe.url);
  // Payload evidence cannot override transport, redirect, or truncation uncertainty.
  if (observation.outcome !== "reachable" && observation.outcome !== "dead") return observation;
  const { status, reason } = classifyProviderPayload(probe, observation.status ?? 0, body);
  return { ...observation, outcome: status === "ok" ? "reachable" : status, reason };
}

/** A URL that cannot be parsed stays as written, so its request reports it. */
function destinationKey(url: string) {
  return normalizeLink(url, url) ?? url;
}
