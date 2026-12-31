import { z } from "zod";

import { collectJobs, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  cleanText,
  cleanUrl,
  formatProviderError,
  getCsvConfig,
  getPositiveInteger,
  inferWorkplace,
  normalizeEmploymentTypeLabel,
  parseDateLike,
  parseWorkplace,
  stripHtml
} from "../shared";
import { flag, lenientList, names, nested, required, rows, text } from "../wire";

const defaultGreenhouseBoards = [
  "jamf",
  "automox",
  "tanium",
  "okta",
  "sonyinteractiveentertainmentglobal",
  "verkada",
  "anthropic",
  "doordashusa",
  "commvault",
  "kaseya",
  "kymeratherapeutics",
  "databricks",
  "zscaler",
  "samsara",
  "scaleai",
  "wizinc",
  "stripe",
  "spacex",
  "robinhood",
  "boxinc",
  "datadog",
  "elastic",
  "lyft",
  "instacart",
  "andurilindustries",
  "asana",
  "mongodb",
  "brex",
  "figma",
  "airbnb",
  "discord",
  "reddit",
  "rubrik",
  "dropbox",
  "affirm",
  "duolingo",
  "gitlab",
  "coinbase",
  "canonical",
  "pinterest",
  "block",
  "roblox",
  "huntress",
  "keepersecurity",
  "truveta",
  "intercom",
  "amplitude",
  "ubiquiti",
  "archer56",
  "drweng",
  "obsidiansecurity",
  "later",
  "snorkelai",
  "a16z",
  "mrbeastyoutube",
  "life360",
  "rocketlab",
  "astranis",
  "riotgames",
  "thetradedesk",
  "smartsheet",
  "gusto",
  "carta",
  "pagerduty",
  "point72",
  "hellofresh",
  "sumup"
];

const defaultLeverCompanies = [
  "jumpcloud",
  "brightonjones",
  "hermeus",
  "omnidian",
  "whoop",
  "feldinc",
  "palantir",
  "matchgroup",
  "ro"
];

const defaultAshbyBoards = [
  "1password",
  "docker",
  "cursor",
  "perplexity",
  "openai",
  "cohere",
  "elevenlabs",
  "watershed",
  "suno",
  "voleon",
  "applied",
  "radiant-industries",
  "drata",
  "assured",
  "harvey",
  "fluidstack",
  "Crusoe",
  "langchain",
  "lambda",
  "cognition",
  "cylake-inc",
  "ent-security",
  "protege",
  "temporal"
];

// Only names that title-casing the slug would get wrong.
const accountNames = new Map([
  ["a16z", "Andreessen Horowitz"],
  ["andurilindustries", "Anduril"],
  ["applied", "Applied Intuition"],
  ["archer56", "Archer"],
  ["boxinc", "Box"],
  ["brightonjones", "Brighton Jones"],
  ["cylake-inc", "Cylake"],
  ["doordashusa", "DoorDash"],
  ["drweng", "DRW"],
  ["elevenlabs", "ElevenLabs"],
  ["ent-security", "Ent"],
  ["feldinc", "Feld Entertainment"],
  ["hellofresh", "HelloFresh"],
  ["jumpcloud", "JumpCloud"],
  ["keepersecurity", "Keeper Security"],
  ["kymeratherapeutics", "Kymera Therapeutics"],
  ["langchain", "LangChain"],
  ["matchgroup", "Match Group"],
  ["mongodb", "MongoDB"],
  ["mrbeastyoutube", "MrBeast"],
  ["obsidiansecurity", "Obsidian Security"],
  ["openai", "OpenAI"],
  ["pagerduty", "PagerDuty"],
  ["riotgames", "Riot Games"],
  ["rocketlab", "Rocket Lab"],
  ["scaleai", "Scale AI"],
  ["snorkelai", "Snorkel AI"],
  ["sonyinteractiveentertainmentglobal", "PlayStation"],
  ["sumup", "SumUp"],
  ["thetradedesk", "The Trade Desk"],
  ["wizinc", "Wiz"]
]);

// Title-casing gets these right, but only from lower case, and an operator may write "OKTA".
const titleCasedAccounts = new Set([
  "anthropic", "automox", "cohere", "commvault", "cursor", "databricks", "datadog", "elastic", "instacart", "jamf",
  "kaseya", "life360", "lyft", "okta", "perplexity", "robinhood", "samsara", "stripe", "tanium", "verkada",
  "watershed", "zscaler"
]);

function accountName(slug: string) {
  const key = slug.toLowerCase();
  return accountNames.get(key) ?? (titleCasedAccounts.has(key) ? key : slug)
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const date = z.string().transform(parseDateLike).optional().catch(undefined);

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
  createdAt: z.number().positive().pipe(z.coerce.date()).transform((value) => value.toISOString())
    .optional().catch(undefined),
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

type WorkableAccount = { name: string; slug: string };

const shortcodeOf = ({ shortcode, id }: { shortcode?: string; id?: string }) => cleanText(shortcode ?? id);

// Fields stay optional so that a sparse detail never blanks what the listing said.
const workableJob = z.object({
  id: required.optional().catch(undefined), shortcode: text, title: required, url: text, published: date,
  location: z.object({ city: text, region: text, country: text, workplace: text }).optional().catch(undefined),
  department: z.union([z.array(text).transform((parts) => parts.join("; ")), text]),
  type: text, workplace: text, remote: z.boolean().optional().catch(undefined),
  description: text, requirements: text, benefits: text
}).refine(shortcodeOf, "names no job");
type WorkableJob = z.output<typeof workableJob>;

// A bare array has always read as an account with no openings.
const workablePage = z.object({ results: lenientList(workableJob), nextPage: text })
  .or(z.array(z.unknown()).transform(() => ({ results: [], nextPage: undefined })));

/** Reads a "slug" or "Display Name|slug" entry; only the first bar separates. */
function workableAccount(entry: string): WorkableAccount {
  const [first = "", ...rest] = entry.split("|");
  const isNamed = rest.length > 0;
  const label = cleanText(first);
  const slug = cleanText(isNamed ? rest.join("|") : first).toLowerCase();
  if (!slug || !label) throw new Error(`Invalid JOB_WORKABLE_ACCOUNTS entry: ${entry}`);
  return { name: isNamed ? label : accountName(slug), slug };
}

async function fetchWorkableListings(baseUrl: string, slug: string) {
  const maxPages = getPositiveInteger(process.env.JOB_WORKABLE_MAX_PAGES, 25);
  const url = buildUrl(baseUrl, {}, `${encodeURIComponent(slug)}/jobs`);
  const listings: WorkableJob[] = [];
  const seenTokens = new Set<string>();
  let token: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const { results, nextPage } = await fetchJson(`Workable ${slug}`, url, workablePage, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token })
    });
    listings.push(...results);
    if (!nextPage) return listings;
    if (seenTokens.has(nextPage)) throw new Error("repeated pagination token");
    seenTokens.add(nextPage);
    token = nextPage;
  }

  throw new Error(`incomplete after ${maxPages} pages`);
}

async function withWorkableDetail(listing: WorkableJob, slug: string) {
  if (process.env.JOB_WORKABLE_FETCH_DETAILS === "false") return listing;
  const shortcode = shortcodeOf(listing);
  const baseUrl = process.env.JOB_WORKABLE_DETAIL_API_URL ?? "https://apply.workable.com/api/v1/accounts";
  const path = `${encodeURIComponent(slug)}/jobs/${encodeURIComponent(shortcode)}`;

  try {
    return { ...listing, ...await fetchJson("Workable detail", buildUrl(baseUrl, {}, path), workableJob) };
  } catch (error) {
    console.warn(`Skipping Workable/${slug}/${shortcode} detail: ${formatProviderError(error)}`);
    return listing;
  }
}

function workableCandidate(raw: WorkableJob, { name, slug }: WorkableAccount): SourceCandidate {
  const shortcode = shortcodeOf(raw);
  const { city, region, country, workplace } = raw.location ?? {};
  const employmentType = normalizeEmploymentTypeLabel(raw.type);

  return {
    id: `workable-${slug}-${shortcode}`,
    title: raw.title,
    company: name,
    location: [city, region, country].map(cleanText).filter(Boolean).join(", "),
    workplace: parseWorkplace(raw.workplace ?? workplace) ?? (raw.remote ? "Remote" : undefined),
    postedAt: raw.published,
    lifetime: { kind: "fetched" },
    source: "Workable",
    sourceUrl: cleanUrl(raw.url)
      ?? `https://apply.workable.com/${encodeURIComponent(slug)}/j/${encodeURIComponent(shortcode)}/`,
    attributionLabel: `Workable / ${name}`,
    termsProfile: "public-api",
    description: [raw.description, raw.requirements, raw.benefits].join(" "),
    sourceTags: [raw.department, employmentType, raw.workplace, workplace],
    employmentType
  };
}

async function loadWorkableAccount(baseUrl: string, account: WorkableAccount) {
  const candidates: SourceCandidate[] = [];
  for (const listing of await fetchWorkableListings(baseUrl, account.slug)) {
    candidates.push(workableCandidate(await withWorkableDetail(listing, account.slug), account));
  }
  return candidates;
}

/** Reads a list setting. One holding only separators is a mistake, not a request for nothing. */
export function requiredList(envKey: string, fallback: string[]) {
  const values = getCsvConfig(envKey, fallback);
  if (values.length === 0) throw new Error(`${envKey} is set but lists nothing`);
  return values;
}

type LoadBoard = (url: string, board: string, fetchedAt: Date) => Promise<SourceCandidate[]>;

/** Collects one public board per employer slug; a broken board never costs the others. */
export function eachBoard(
  label: string,
  envKey: string,
  boards: string[],
  load: LoadBoard
): ProviderAdapter["fetchJobs"] {
  return async ({ url, fetchedAt }) => collectJobs({
    label,
    fetchedAt,
    targets: requiredList(envKey, boards),
    describe: (board) => board,
    onFailure: { kind: "skip" },
    load: (board) => load(url, board, fetchedAt)
  });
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
  {
    id: "workable",
    displayName: "Workable",
    defaultUrl: "https://apply.workable.com/api/v3/accounts",
    fetchJobs: async ({ url, fetchedAt }) => collectJobs({
      label: "Workable",
      fetchedAt,
      targets: requiredList("JOB_WORKABLE_ACCOUNTS", ["BKF Engineers|bkfengineers"]).map(workableAccount),
      describe: ({ slug }) => slug,
      onFailure: { kind: "skip" },
      load: (account) => loadWorkableAccount(url, account)
    })
  }
] as const satisfies readonly ProviderAdapter[];
