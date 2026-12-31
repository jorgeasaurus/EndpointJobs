import { z } from "zod";

import { eachBoard, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  cleanText,
  inferWorkplace,
  normalizeEmploymentTypeLabel,
  parseWorkplace,
  stripHtml
} from "../shared";
import { date, flag, lenientList, names, nested, required, rows, text } from "../wire";
import { accountName, defaultAshbyBoards, defaultGreenhouseBoards, defaultLeverCompanies } from "./employer-boards";
import { workableProvider } from "./workable";

const greenhouseJob = z.object({
  id: required, title: required, absolute_url: required, first_published: date, updated_at: date, content: text,
  location: nested({ name: text }), departments: names, offices: lenientList(z.object({ name: text, location: text }))
});

function greenhouseCandidate(raw: z.output<typeof greenhouseJob>, board: string): SourceCandidate {
  const title = cleanText(raw.title);
  const company = accountName(board);
  const location = cleanText(raw.location.name);
  const description = stripHtml(raw.content ?? "");
  const sourceTags = [...raw.departments, ...raw.offices.flatMap((office) => [office.name, office.location])]
    .map(cleanText);
  const evidence = withoutWorkplaceLookalikes([title, company, ...sourceTags, description].join(" "));

  return {
    id: `greenhouse-${board}-${raw.id}`,
    title,
    company,
    location,
    workplace: locationWorkplace(location)
      ?? parseWorkplace(description.match(/#LI-(Hybrid|Remote|Onsite)\b/i)?.[1])
      ?? inferWorkplace(location, evidence),
    postedAt: raw.first_published ?? raw.updated_at,
    source: "Greenhouse",
    sourceUrl: raw.absolute_url,
    attributionLabel: `Greenhouse / ${company}`,
    termsProfile: "public-api",
    description,
    descriptionFormat: "text",
    sourceTags
  };
}

/** Reads a marker such as "Boston, MA (Hybrid)"; the most office-bound one wins. */
function locationWorkplace(location: string) {
  const markers = [/\bon[\s-]?site\b/i, /\bhybrid\b/i, /\bremote\b/i].map((marker) => location.match(marker)?.[0]);
  return parseWorkplace(markers.find(Boolean));
}

/** Drops "hybrid" and "remote" where they describe Exchange topology or the work itself, not where it is done. */
function withoutWorkplaceLookalikes(value: string) {
  return value
    .replace(/\bExchange\s*\((?:on[ -]premis(?:e|es)|online|server|hybrid|[\s,/-])+\)/gi, "Exchange")
    .replace(/\bremote\s+(?:(?:IT|technical)\s+)?support\b|\bremote\s+production\s+locations\b/gi, "offsite support");
}

const leverJob = z.object({
  id: required, text: required, hostedUrl: required, applyUrl: text, workplaceType: text,
  createdAt: date,
  categories: nested({ team: text, department: text, location: text, commitment: text }),
  descriptionPlain: text, description: text, additionalPlain: text, additional: text,
  lists: lenientList(z.object({ text, content: text }))
});

function leverCandidate(raw: z.output<typeof leverJob>, account: string): SourceCandidate {
  const company = accountName(account);
  const { team, department, location, commitment } = raw.categories;
  const lists = raw.lists.map((list) => [list.text, list.content].join(" ")).join(" ");

  return {
    id: `lever-${account}-${raw.id}`,
    title: raw.text,
    company,
    location,
    postedAt: raw.createdAt,
    lifetime: { kind: "fetched" },
    source: "Lever",
    sourceUrl: raw.hostedUrl,
    applyUrl: raw.applyUrl,
    attributionLabel: `Lever / ${company}`,
    termsProfile: "public-api",
    description: [raw.descriptionPlain, raw.description, lists, raw.additionalPlain, raw.additional].join(" "),
    sourceTags: [team, department, commitment, raw.workplaceType],
    employmentType: commitment
  };
}

const ashbyJob = z.object({
  id: required, title: required, jobUrl: required, applyUrl: text, department: text, team: text,
  employmentType: text, location: text, publishedAt: date, isRemote: flag, workplaceType: text,
  descriptionPlain: text, descriptionHtml: text
});

function ashbyCandidate(raw: z.output<typeof ashbyJob>, board: string): SourceCandidate {
  const company = accountName(board);

  return {
    id: `ashby-${board}-${raw.id}`,
    title: raw.title,
    company,
    location: raw.location,
    workplace: parseWorkplace(raw.workplaceType) ?? (raw.isRemote ? "Remote" : undefined),
    postedAt: raw.publishedAt,
    lifetime: { kind: "fetched" },
    source: "Ashby",
    sourceUrl: raw.jobUrl,
    applyUrl: raw.applyUrl,
    attributionLabel: `Ashby / ${company}`,
    termsProfile: "public-api",
    description: raw.descriptionPlain ?? raw.descriptionHtml,
    sourceTags: [raw.department, raw.team, raw.employmentType, raw.workplaceType],
    employmentType: normalizeEmploymentTypeLabel(raw.employmentType)
  };
}

export const atsBoardProviders = [
  {
    id: "greenhouse",
    displayName: "Greenhouse",
    defaultUrl: "https://boards-api.greenhouse.io/v1/boards",
    fetchJobs: eachBoard("Greenhouse", "JOB_GREENHOUSE_BOARDS", defaultGreenhouseBoards, async (baseUrl, board) => {
      const url = buildUrl(baseUrl, { content: "true" }, `${encodeURIComponent(board)}/jobs`);
      const { jobs } = await fetchJson(`Greenhouse ${board}`, url, z.object({ jobs: rows(greenhouseJob) }));
      return jobs.map((raw) => greenhouseCandidate(raw, board));
    })
  },
  {
    id: "lever",
    displayName: "Lever",
    defaultUrl: "https://api.lever.co/v0/postings",
    fetchJobs: eachBoard("Lever", "JOB_LEVER_COMPANIES", defaultLeverCompanies, async (baseUrl, company) => {
      const url = buildUrl(baseUrl, { mode: "json" }, encodeURIComponent(company));
      const jobs = await fetchJson(`Lever ${company}`, url, rows(leverJob));
      return jobs.map((raw) => leverCandidate(raw, company));
    })
  },
  {
    id: "ashby",
    displayName: "Ashby",
    defaultUrl: "https://api.ashbyhq.com/posting-api/job-board",
    fetchJobs: eachBoard("Ashby", "JOB_ASHBY_BOARDS", defaultAshbyBoards, async (baseUrl, board) => {
      const url = buildUrl(baseUrl, {}, encodeURIComponent(board));
      const { jobs } = await fetchJson(`Ashby ${board}`, url, z.object({ jobs: rows(ashbyJob) }));
      return jobs.map((raw) => ashbyCandidate(raw, board));
    })
  },
  workableProvider
] as const satisfies readonly ProviderAdapter[];
