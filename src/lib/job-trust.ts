import { spelledOutNames, withoutLookalikes, type CountryCode } from "@/lib/countries";
import { getCurrencySymbol } from "@/lib/currency";
import { isDirectSource } from "@/lib/job-sources";
import { isActiveJob } from "@/lib/jobs";
import { hasUsLocationContext } from "@/lib/location-context";
import { foldTokens } from "@/lib/text";
import { requisitionKeys, workdayRequisitionKey } from "@/lib/workday-requisition";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed, Workplace } from "@/types/job";

type CurrencyArea = {
  currency: string;
  countries?: readonly CountryCode[];
  /** Folded names besides those of the countries. */
  places?: readonly string[];
  /** Codes besides those of the countries. */
  codes?: readonly string[];
};

/** Not read as countries: they are also US states or common words. */
const ambiguousCodes = new Set<CountryCode>(["CA", "DE", "IN", "NO", "SE"]);

// The first area named in a location wins.
const currencyAreas: CurrencyArea[] = [
  { currency: "GBP", countries: ["GB"], codes: ["uk"] },
  {
    currency: "EUR",
    countries: ["ES", "FR", "DE", "IT", "NL", "BE", "AT", "PT", "FI", "IE"],
    places: [
      "cataluna", "catalunya", "andalucia", "pais vasco", "galicia", "comunidad valenciana", "madrid", "barcelona",
      "italia", "provincia di"
    ]
  },
  { currency: "CHF", countries: ["CH"] },
  { currency: "CAD", countries: ["CA"] },
  { currency: "AUD", countries: ["AU"], places: ["new south wales"] },
  { currency: "NZD", countries: ["NZ"] },
  { currency: "ZAR", countries: ["ZA"] },
  { currency: "INR", countries: ["IN"] },
  { currency: "SGD", countries: ["SG"] },
  { currency: "MXN", countries: ["MX"] },
  { currency: "BRL", countries: ["BR"] },
  { currency: "PLN", countries: ["PL"] },
  { currency: "DKK", countries: ["DK"] },
  { currency: "NOK", countries: ["NO"] },
  { currency: "SEK", countries: ["SE"] },
  { currency: "JPY", places: ["japan", "日本"], codes: ["jp"] },
  {
    currency: "CAD",
    places: [
      "ontario", "quebec", "british columbia", "alberta", "manitoba", "saskatchewan", "nova scotia", "new brunswick",
      "newfoundland", "prince edward island"
    ]
  }
];

const currencyRules = currencyAreas.map(({ currency, countries = [], places = [], codes = [] }) => {
  const names = [...countries.flatMap(spelledOutNames), ...places].map(withoutLookalikes);
  return {
    currency,
    pattern: new RegExp(`(?:^| )(?:${names.join("|")})(?: |$)`),
    codes: [...countries.filter((code) => !ambiguousCodes.has(code)).map((code) => code.toLowerCase()), ...codes]
  };
});

/** Which currency wins when a location has the codes of several countries. Names use the order above. */
const codeCurrencyOrder = ["GBP", "EUR", "CHF", "AUD", "DKK", "MXN", "BRL", "PLN", "SGD", "NZD", "ZAR", "JPY"];

/** Any word of a space-separated list. */
function wholeWords(list: string) {
  return new RegExp(`\\b(${list.replaceAll(" ", "|")})\\b`, "gi");
}

const languageRules: { label: string; pattern: RegExp; weight: number }[] = [
  {
    label: "Spanish",
    weight: 2,
    pattern: wholeWords(
      "años buscamos conocimientos experiencia habilidades ingenier[oa]s? jornada ofrecemos requisitos "
        + "administrador especialista plataformas seguridad funciones incorporación contrato"
    )
  },
  { label: "Spanish", weight: 3, pattern: /[¿¡]|\b\w+o\/a\b|\(h\/x\/m\)/gi },
  { label: "Spanish", weight: 1, pattern: /ñ/gi },
  {
    label: "French",
    weight: 2,
    pattern: wholeWords(
      "affaires chargé compétences conformité contrat entreprise expérience ingénieur poste recherchons"
    )
  },
  { label: "French", weight: 3, pattern: /\(h\/f\)|[œ]/gi },
  { label: "German", weight: 2, pattern: /\b(berufserfahrung|erfahrung|kenntnisse|stellenangebot)\b/gi },
  { label: "German", weight: 3, pattern: /ß/g },
  { label: "Italian", weight: 2, pattern: /\b(cerchiamo|contratto|esperienza|ingegnere|lavoro|requisiti)\b/gi },
  { label: "Portuguese", weight: 2, pattern: /\b(conhecimentos|contratação|engenheiro|experiência|vaga)\b/gi },
  { label: "Dutch", weight: 2, pattern: /\b(ervaring|functie|vacature|werkzaamheden)\b/gi }
];

/** The language with the highest score of two or more, or the earlier rule on a tie. */
export function listingLanguage(job: Pick<Job, "title" | "summary" | "description">) {
  const text = `${job.title}\n${job.description ?? ""}`;
  const scores = new Map<string, number>();
  for (const { label, pattern, weight } of languageRules) {
    const matches = text.match(pattern)?.length ?? 0;
    scores.set(label, (scores.get(label) ?? 0) + matches * weight);
  }
  const best = Math.max(...scores.values());
  return best < 2 ? undefined : [...scores.keys()].find((label) => scores.get(label) === best);
}

export function prepareBoardFeed(feed: JobsFeed, now = new Date()): JobsFeed {
  return {
    ...feed,
    jobs: feed.jobs.filter((job) => isActiveJob(job, now)).map(withPresentedSalary)
  };
}

/** A set of listings for one opening. A merged group points to the group that absorbed it. */
type Group = { mergedInto?: Group; requisition: string | undefined; winner?: Listing };
type Listing = { job: Job; group: Group };

function rootGroup(group: Group): Group {
  let root = group;
  while (root.mergedInto) {
    // Skip a step for the next lookup. Otherwise each copy of a listing makes every later lookup longer.
    root.mergedInto = root.mergedInto.mergedInto ?? root.mergedInto;
    root = root.mergedInto;
  }
  return root;
}

function mergeGroups(left: Group, right: Group) {
  const from = rootGroup(left);
  const into = rootGroup(right);
  if (from === into) return;
  // A listing without an ID can match one opening by role and another by link.
  if (from.requisition && into.requisition && from.requisition !== into.requisition) return;
  from.mergedInto = into;
  into.requisition ??= from.requisition;
}

export function dedupeJobs(jobs: readonly Job[]) {
  const roles = requisitionKeys(jobs, duplicateKey);
  const postings = requisitionKeys(jobs, (job) => postingKey(job) ?? `id:${job.id}`);
  const owners = new Map<string, Group>();
  const listings = jobs.map((job, index): Listing => {
    const group: Group = { requisition: workdayRequisitionKey(job) };
    for (const key of [`role ${roles[index]}`, `posting ${postings[index]}`]) {
      const owner = owners.get(key);
      if (owner) mergeGroups(owner, group);
      else owners.set(key, group);
    }
    return { job, group };
  });

  for (const listing of listings) {
    const root = rootGroup(listing.group);
    if (!root.winner || preferDuplicate(listing.job, root.winner.job)) root.winner = listing;
  }
  return listings.filter((listing) => rootGroup(listing.group).winner === listing).map(({ job }) => job);
}

type WorkplaceFilter = "Any" | Exclude<Workplace, "Unknown">;

export function dedupeWorkplaceJobs(jobs: readonly Job[], workplace: WorkplaceFilter) {
  return dedupeJobs(filterWorkplaceJobs(jobs, workplace));
}

export function filterWorkplaceJobs(jobs: readonly Job[], workplace: WorkplaceFilter) {
  return jobs.filter((job) => workplace === "Any" || getJobWorkplace(job) === workplace);
}

export function dedupedWorkplaceCounts(jobs: readonly Job[], scopeJobs = dedupeWorkplaceJobs) {
  return {
    Any: scopeJobs(jobs, "Any").length,
    Remote: scopeJobs(jobs, "Remote").length,
    Hybrid: scopeJobs(jobs, "Hybrid").length,
    "On-site": scopeJobs(jobs, "On-site").length
  };
}

export function inferLocationCurrency(location: string) {
  const folded = foldTokens(location);
  if (!folded || hasUsLocationContext(folded)) return undefined;
  const named = currencyRules.find(({ pattern }) => pattern.test(folded));
  if (named) return named.currency;
  const segments = new Set([...location.split(",").map(foldTokens), folded.split(" ").at(-1)]);
  const coded = currencyRules.filter(({ codes }) => codes.some((code) => segments.has(code)));
  return codeCurrencyOrder.find((currency) => coded.some((rule) => rule.currency === currency));
}

const explicitCurrencyMarker =
  /(?:US\$|A\$|C\$|NZ\$|S\$|[€£]|\b(?:AUD|CAD|CHF|DKK|EUR|GBP|INR|JPY|MXN|NOK|NZD|PLN|SEK|SGD|USD|ZAR)\b)/i;

/** Replaces an assumed USD salary with the currency of the job's location. */
export function presentSalary({ location, salary }: Pick<Job, "location" | "salary">) {
  if (salary?.currency !== "USD" || salary.currencySource === "source") return salary;
  if (explicitCurrencyMarker.test(salary.label)) return salary;
  const currency = inferLocationCurrency(location);
  if (!currency) return salary;
  const label = salaryLabel(salary, getCurrencySymbol(currency));
  return { ...salary, currency, currencySource: "default" as const, label };
}

function salaryLabel({ min, max, label }: NonNullable<Job["salary"]>, symbol: string) {
  if (min && max) return `${symbol}${formatSalaryAmount(min)}-${symbol}${formatSalaryAmount(max)}`;
  return min || max ? `${symbol}${formatSalaryAmount(min ?? max ?? 0)}` : label.replaceAll("$", symbol);
}

function formatSalaryAmount(value: number) {
  return value >= 1000 ? `${Math.round(value / 1000)}k` : value.toString();
}

export function withPresentedSalary<T extends Pick<Job, "location" | "salary">>(job: T): T {
  const salary = presentSalary(job);
  return salary === job.salary ? job : { ...job, salary };
}

function duplicateKey(job: Job) {
  return [job.company, job.title, job.location, getJobWorkplace(job)].map(foldTokens).join("|");
}

function postingKey(job: Job) {
  return canonicalPostingUrl(job.applyUrl ?? "") ?? canonicalPostingUrl(job.sourceUrl);
}

const trackingParamNames = new Set([
  "ref",
  "src",
  "source",
  "gclid",
  "fbclid",
  "dclid",
  "gclsrc",
  "gbraid",
  "wbraid",
  "msclkid",
  "mc_eid",
  "mc_cid",
  "yclid",
  "twclid",
  "ttclid",
  "igshid",
  "gad_source",
  "gad_campaignid",
  "_ga",
  "_gl",
  "trackingid",
  "refid"
]);

function isTrackingParam(key: string) {
  const name = key.toLowerCase();
  return name.startsWith("utm_") || trackingParamNames.has(name);
}

function compareCodeUnits(left: string, right: string) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function canonicalPostingUrl(value: string) {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  const query = [...url.searchParams]
    .filter(([key]) => !isTrackingParam(key))
    .sort(([key, item], [otherKey, otherItem]) => compareCodeUnits(key, otherKey) || compareCodeUnits(item, otherItem))
    .map(([key, item]) => `${encodeURIComponent(key)}=${encodeURIComponent(item)}`)
    .join("&");
  return `${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "") || "/"}${query && `?${query}`}`;
}

function preferDuplicate(candidate: Job, current: Job) {
  const lead = duplicateScore(candidate) - duplicateScore(current);
  return lead > 0 || (lead === 0 && candidate.id < current.id);
}

function duplicateScore(job: Job) {
  const descriptionLength = job.description?.length ?? 0;
  return Number(job.postedAt !== job.fetchedAt) * 4
    + Number(descriptionLength > 0) * 2
    + Number(Boolean(job.salary))
    + Number(isDirectSource(job)) * 2
    + Math.min(descriptionLength, 4000) / 4000;
}
