import { z } from "zod";

import { oneOrMany, section } from "../board-wire";
import { collectJobs, type SourceCandidate } from "../collect";
import type { ProviderAdapter } from "../provider";
import { buildProviderJobId, cleanText, cleanUrl, getCsvConfig, parseDateLike } from "../shared";
import { fetchXml, xmlTextOrAddress as field } from "../xml";

const placeholderHost = "techmap.example";
const anything = z.unknown().optional();

const entry = z.object({
  title: field, link: field, guid: field, id: field, pubDate: field, published: field, updated: field,
  description: field, summary: field, content: field, "content:encoded": field, category: oneOrMany(field),
  company: field, author: field, "dc:creator": field, source: field, location: field
});

/** RSS 2.0, Atom, or a bare channel. */
const entries = section({
  rss: section({ channel: section({ item: anything }) }),
  feed: section({ entry: anything }),
  channel: section({ item: anything })
}).transform(({ rss, feed, channel }) => rss.channel.item ?? feed.entry ?? channel.item).pipe(oneOrMany(entry));

type Feed = { name: string; url: string };

function toCandidate(raw: z.output<typeof entry>, feed: Feed): SourceCandidate {
  const sourceUrl = cleanUrl(raw.link) ?? cleanUrl(raw.guid) ?? "";
  return {
    id: buildProviderJobId("techmaprss", feed.name, raw.guid || raw.id, sourceUrl),
    title: cleanText(raw.title),
    company: cleanText(raw.company ?? raw.author ?? raw["dc:creator"] ?? raw.source ?? feed.name),
    location: cleanText(raw.location),
    postedAt: parseDateLike(raw.pubDate ?? raw.published ?? raw.updated),
    source: "Techmap RSS",
    sourceUrl,
    attributionLabel: `Techmap RSS / ${feed.name}`,
    termsProfile: "partner-terms",
    description: [raw.description, raw.summary, raw.content, raw["content:encoded"]].join(" "),
    sourceTags: [feed.name, ...raw.category.map(cleanText)]
  };
}

/** Reads `url` or `Name|url` entries. */
function getFeeds(fallback: string[]) {
  return getCsvConfig("JOB_TECHMAP_RSS_FEEDS", fallback).map((value, index): Feed => {
    const separator = value.indexOf("|");
    const name = separator < 0 ? `Techmap ${index + 1}` : cleanText(value.slice(0, separator));
    const url = cleanUrl(value.slice(separator + 1));
    if (name && url) return { name, url };
    throw new Error(`Invalid JOB_TECHMAP_RSS_FEEDS entry: ${value}`);
  });
}

function getAuthHeaders(): Record<string, string> {
  const { JOB_TECHMAP_RSS_AUTH_HEADER: header, TECHMAP_RSS_TOKEN: token } = process.env;
  const authorization = header ?? (token && `Bearer ${token}`);
  return authorization ? { authorization } : {};
}

export const techmapRssProvider: ProviderAdapter<"techmaprss"> = {
  id: "techmaprss",
  displayName: "Techmap RSS",
  defaultUrl: getFeeds([])[0]?.url ?? `https://${placeholderHost}/rss`,
  fetchJobs: async ({ url, fetchedAt }) => {
    const feeds = getFeeds(url.includes(placeholderHost) ? [] : [url]);
    if (feeds.length === 0) throw new Error("JOB_TECHMAP_RSS_FEEDS is required for the Techmap RSS provider");
    return collectJobs({
      label: "Techmap RSS",
      fetchedAt,
      targets: feeds,
      describe: ({ name }) => name,
      onFailure: { kind: "skip" },
      load: async (feed) => (await fetchXml("Techmap RSS", feed.url, entries, {
        accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        ...getAuthHeaders()
      })).map((raw) => toCandidate(raw, feed))
    });
  }
};
