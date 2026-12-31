import { z } from "zod";

import { collectJobs, type SourceCandidate } from "../collect";
import type { ProviderAdapter } from "../provider";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  normalizeDescription,
  parseDateLike,
  stripHtml
} from "../shared";
import { nested, oneOrMany } from "../wire";
import { fetchXml, xmlText } from "../xml";

const xmlLabel = xmlText.transform(cleanText);
// The feed writes UTC times as "Tue, 14 Jul 2026 08:00:00:0", which no date parser accepts.
const utcDate = xmlText.transform((value) => parseDateLike(value?.replace(/:0$/, " GMT")));

const schoolJob = z.object({
  title: xmlLabel, link: xmlText, guid: xmlText, description: xmlText, pubDate: xmlText.transform(parseDateLike),
  "joblisting:jobId": xmlLabel, "joblisting:jobType": xmlLabel, "joblisting:location": xmlLabel,
  "joblisting:advertiseFromDateUTC": utcDate, "joblisting:advertiseToDateTimeUTC": utcDate,
  "joblisting:department": xmlLabel, "joblisting:division": xmlLabel,
  "joblisting:categories": nested({ "joblisting:category": oneOrMany(z.object({ Category: xmlLabel })) }),
  "joblisting:examplesofduties": xmlText, "joblisting:qualifications": xmlText,
  "joblisting:supplementalinformation": xmlText
});

function toCandidate(raw: z.output<typeof schoolJob>, company: string): SourceCandidate {
  const sourceUrl = cleanUrl(raw.link ?? raw.guid) ?? "";
  const closesAt = raw["joblisting:advertiseToDateTimeUTC"];
  const prose = stripHtml([
    raw.description,
    raw["joblisting:examplesofduties"],
    raw["joblisting:qualifications"],
    raw["joblisting:supplementalinformation"]
  ].filter(Boolean).join("\n\n"));
  return {
    id: buildStableJobId("schooljobs", company, raw.title, raw["joblisting:jobId"] || sourceUrl),
    title: raw.title,
    company,
    location: raw["joblisting:location"],
    postedAt: raw["joblisting:advertiseFromDateUTC"] ?? raw.pubDate,
    lifetime: { kind: "listed", at: closesAt },
    source: "SchoolJobs",
    sourceUrl,
    attributionLabel: `SchoolJobs / ${company}`,
    termsProfile: "public-api",
    // Classified from the published text, so sections and truncation match what readers see.
    description: normalizeDescription(prose, "text") ?? cleanText(prose),
    descriptionFormat: "text",
    sourceTags: [
      raw["joblisting:department"],
      raw["joblisting:division"],
      raw["joblisting:jobType"],
      ...raw["joblisting:categories"]["joblisting:category"].map(({ Category }) => Category)
    ],
    employmentType: raw["joblisting:jobType"],
    // Openings without a closing date stay open until filled, so no expiry is published for them.
    finish: (job) => ({ ...job, expiresAt: closesAt })
  };
}

const channel = z.object({ title: xmlLabel, item: oneOrMany(schoolJob) });

const feed = z.object({
  // Repeated channels name no single agency, so they read as an empty feed; a missing one is an error.
  rss: z.object({ channel: z.unknown().transform((value) => Array.isArray(value) ? {} : value).pipe(channel) })
}).transform(({ rss: { channel } }) => {
  // "Tacoma Public Schools (WA), WA"
  const company = channel.title.replace(/\s*\([A-Z]{2}\),\s*[A-Z]{2}$/i, "") || "Tacoma Public Schools";
  return channel.item.map((raw) => toCandidate(raw, company));
});

export const schoolJobsProvider: ProviderAdapter<"schooljobs"> = {
  id: "schooljobs",
  displayName: "SchoolJobs",
  defaultUrl: "https://www.schooljobs.com/SearchEngine/JobsFeed?agency=tacomapublicschools",
  fetchJobs: ({ url, fetchedAt }) => collectJobs({
    label: "SchoolJobs",
    fetchedAt,
    targets: [url],
    describe: () => "feed",
    onFailure: { kind: "abort" },
    load: (target) => fetchXml("SchoolJobs", target, feed, {
      accept: "application/rss+xml, application/xml, text/xml"
    })
  })
};
