import { createHash } from "node:crypto";

import type {
  EndpointTool,
  Job,
  Platform,
  RoleFamily,
  Seniority,
  TermsProfile,
  Workplace
} from "../../src/types/job";
import {
  endpointRoleTerms,
  endpointToolDefinitions,
  identifiesEndpointRole,
  platformDefinitions,
  roleFamilyInferenceRules,
  technicalRoleTitleTerms,
  type RoleFamilyInferenceRule
} from "../../src/lib/job-taxonomy";
import { getCurrencySymbol } from "../../src/lib/currency";
import { repairJobDescription } from "../../src/lib/job-description";
import { findPostedAtEvidence } from "../../src/lib/jobs";
import { hasExplicitOnsiteWorkplace } from "../../src/lib/workplace";
import { classifyVisaSponsorship } from "./visa-sponsorship";
import { resolveJobMapLocation } from "./map-location";

const toolAliases = endpointToolDefinitions;
const platformAliases = platformDefinitions;
const staleDays = getJobStaleDays();
const configuredDescriptionMaxLength = Number(process.env.JOB_DESCRIPTION_MAX_LENGTH ?? 12000);
const configuredDescriptionMinLength = Number(process.env.JOB_DESCRIPTION_MIN_LENGTH ?? 420);
const descriptionMaxLength =
  Number.isFinite(configuredDescriptionMaxLength) && configuredDescriptionMaxLength >= 1000
    ? configuredDescriptionMaxLength
    : 12000;
const descriptionMinLength =
  Number.isFinite(configuredDescriptionMinLength) && configuredDescriptionMinLength >= 261
    ? configuredDescriptionMinLength
    : 420;
const sponsorshipDescription = Symbol("sponsorshipDescription");
type JobWithSponsorshipDescription = Job & { [sponsorshipDescription]?: string };

/** When a listing stops being current. `at` is the source's own closing date. */
export type Lifetime =
  /** Stale a fixed period after publication. */
  | { kind: "posted" }
  /** The source only lists open roles, so each refresh renews it. */
  | { kind: "fetched" }
  /** The source's closing date wins; without one this is `posted`. */
  | { kind: "closes"; at: string | undefined }
  /** Whichever comes first: the closing date or the `posted` period. */
  | { kind: "capped"; at: string | undefined };

export type JobCandidate = {
  id: string;
  title: string;
  company: string;
  location?: string;
  workplace?: Workplace;
  postedAt?: string;
  fetchedAt: Date;
  lifetime?: Lifetime;
  staleAfter?: string;
  source: string;
  sourceUrl: string | undefined;
  applyUrl?: string;
  attributionLabel: string;
  termsProfile: TermsProfile;
  description?: string;
  // Already-decoded provider text must not be parsed as HTML again.
  descriptionFormat?: "html" | "text";
  sourceTags?: Array<string | undefined>;
  postedAtEvidence?: string;
  haystackParts?: unknown[];
  // Provider search evidence can admit a listing but must not supply published metadata.
  relevanceOnlyParts?: string[];
  salary?: Job["salary"];
  roleFamily?: RoleFamily;
  seniority?: Seniority;
  employmentType?: string;
};

export function toEndpointJob(candidate: JobCandidate): Job | null {
  const title = cleanText(candidate.title);
  const company = cleanText(candidate.company);
  const sourceUrl = cleanUrl(candidate.sourceUrl);
  const applyUrl = cleanUrl(candidate.applyUrl) ?? sourceUrl;

  if (!title || !company || !sourceUrl || !applyUrl) {
    return null;
  }

  const rawLocation = cleanText(candidate.location);
  const location = rawLocation || "Unknown";
  const mapLocation = resolveJobMapLocation(location);
  const sourceTags = (candidate.sourceTags ?? []).map(cleanText).filter(Boolean);
  const description = candidate.descriptionFormat === "text"
    ? candidate.description ?? ""
    : stripHtml(candidate.description ?? "");
  const haystack = normalizeSearchText(
    [
      title,
      company,
      rawLocation,
      ...(candidate.haystackParts ?? []),
      sourceTags.join(" "),
      description
    ].join(" ")
  );
  const tools = deriveTools(haystack);
  const platforms = derivePlatforms(haystack);
  const matchReasons = deriveMatchReasons(haystack, tools, platforms);

  const relevanceHaystack = normalizeSearchText(
    [haystack, ...(candidate.relevanceOnlyParts ?? [])].join(" ")
  );

  if (!isEndpointRelevant(relevanceHaystack, title, deriveTools(relevanceHaystack))) {
    return null;
  }

  const postedAtEvidence = findPostedAtEvidence([
    candidate.postedAtEvidence,
    candidate.postedAt,
    ...sourceTags
  ]);
  const postedAt = parseDateLike(candidate.postedAt) ?? candidate.fetchedAt.toISOString();
  const lifetime: Lifetime = candidate.lifetime ?? { kind: "posted" };
  const staleAfter = candidate.staleAfter ?? endOfLifetime(lifetime, postedAt, candidate.fetchedAt);

  // The source says this listing has already closed.
  if ("at" in lifetime && staleAfter <= candidate.fetchedAt.toISOString()) {
    return null;
  }

  const job: JobWithSponsorshipDescription = {
    id: candidate.id,
    title,
    company,
    location,
    ...(mapLocation ? { mapLocation } : {}),
    workplace: hasExplicitOnsiteWorkplace(haystack)
      ? "On-site"
      : (candidate.workplace ?? inferWorkplace(rawLocation, haystack)),
    postedAt,
    ...(postedAtEvidence ? { postedAtEvidence } : {}),
    fetchedAt: candidate.fetchedAt.toISOString(),
    staleAfter,
    expiresAt: staleAfter,
    source: candidate.source,
    sourceUrl,
    applyUrl,
    attributionLabel: candidate.attributionLabel,
    termsProfile: candidate.termsProfile,
    summary: summarize(description),
    description: normalizeDescription(description, "text"),
    visaSponsorship: classifyVisaSponsorship(description, sourceUrl),
    tags: normalizeTags(sourceTags, tools, platforms),
    matchReasons,
    tools,
    platforms,
    roleFamily: candidate.roleFamily ?? inferRoleFamily(haystack, tools, platforms),
    seniority: candidate.seniority ?? inferSeniority(haystack, title),
    employmentType: cleanText(candidate.employmentType) || inferEmploymentType(haystack),
    ...(candidate.salary ? { salary: candidate.salary } : {}),
    [sponsorshipDescription]: description
  };
  return job;
}

function endOfLifetime(lifetime: Lifetime, postedAt: string, fetchedAt: Date) {
  const periodEnd = addDays(new Date(postedAt), staleDays).toISOString();
  switch (lifetime.kind) {
    case "posted": return periodEnd;
    case "fetched": return addDays(fetchedAt, staleDays).toISOString();
    case "closes": return lifetime.at ?? periodEnd;
    case "capped": return lifetime.at && lifetime.at < periodEnd ? lifetime.at : periodEnd;
  }
}

export function getSponsorshipClassificationDescription(job: Job) {
  return (job as JobWithSponsorshipDescription)[sponsorshipDescription] ?? job.description ?? "";
}

export function isEndpointRelevant(
  haystack: string,
  title: string,
  tools: EndpointTool[]
) {
  const normalizedTitle = normalizeSearchText(title);
  const hasStrongTool = toolAliases.some(
    (definition) => identifiesEndpointRole(definition) && tools.includes(definition.tool)
  );
  const hasEndpointRole = endpointRoleTerms.some((term) =>
    containsAlias(haystack, term)
  );
  const hasEndpointTitle = endpointRoleTerms.some((term) =>
    containsAlias(normalizedTitle, term)
  );
  const hasTechnicalTitle = technicalRoleTitleTerms.some((term) =>
    containsAlias(normalizedTitle, term)
  );
  const titleLooksTechnical =
    hasTechnicalTitle ||
    containsAlias(normalizedTitle, "engineer") ||
    containsAlias(normalizedTitle, "ingeniero") ||
    containsAlias(normalizedTitle, "administrator") ||
    containsAlias(normalizedTitle, "admin") ||
    containsAlias(normalizedTitle, "tecnico") ||
    containsAlias(normalizedTitle, "técnico") ||
    containsAlias(normalizedTitle, "especialista");
  const titleHasStrongTool = toolAliases.some(
    (definition) => identifiesEndpointRole(definition) && definition.aliases.some((alias) => containsAlias(normalizedTitle, alias))
  );
  const hasEndUserOpsSignal = [
    "desktop",
    "workstation",
    "end user",
    "end-user",
    "studio it",
    "client fleet",
    "client infrastructure",
    "device fleet",
    "device trust",
    "device management",
    "digital workplace",
    "zero-touch",
    "zero touch",
    "m365",
    "microsoft 365",
    "intune",
    "jamf",
    "macos client",
    "digital employee experience",
    "tech operations"
  ].some((term) => containsAlias(haystack, term));
  const looksLikeFrontlineSupport =
    containsAlias(normalizedTitle, "service desk") ||
    containsAlias(normalizedTitle, "help desk") ||
    containsAlias(normalizedTitle, "customer support") ||
    containsAlias(normalizedTitle, "technical support") ||
    containsAlias(normalizedTitle, "support analyst");
  const looksLikeEntrySupport =
    containsAlias(normalizedTitle, "customer support") ||
    containsAlias(normalizedTitle, "tier 1") ||
    containsAlias(normalizedTitle, "tier 2") ||
    containsAlias(normalizedTitle, "help desk") ||
    containsAlias(normalizedTitle, "service desk");
  const looksLikeApplicationSecurity =
    containsAlias(normalizedTitle, "application security") ||
    containsAlias(normalizedTitle, "appsec");
  const looksLikeTradingInfrastructure =
    ["trading system", "trading systems", "trade system", "trade systems", "trading-system", "trading-systems", "trade-system", "trade-systems"].some((term) =>
      containsAlias(normalizedTitle, term)
    );
  const looksLikeSoftwareProductRole =
    containsAlias(normalizedTitle, "software engineer") ||
    containsAlias(normalizedTitle, "software development engineer") ||
    containsAlias(normalizedTitle, "developer");
  const looksLikeSapDataManagement =
    containsAlias(normalizedTitle, "sap") &&
    (containsAlias(normalizedTitle, "mdm") ||
      containsAlias(normalizedTitle, "mdg") ||
      containsAlias(haystack, "master data")) &&
    !["endpoint", "intune", "device", "workplace", "end user"].some((term) =>
      containsAlias(normalizedTitle, term)
    );
  const hasClientEngineeringTitle = [
    "client engineering",
    "macos client",
    "end user computer",
    "end-user computer",
    "systems engineer macos",
    "system development engineer macos"
  ].some((term) => containsAlias(normalizedTitle, term));

  if (
    looksLikeEntrySupport ||
    looksLikeSapDataManagement ||
    (looksLikeFrontlineSupport && !hasEndpointTitle) ||
    (looksLikeApplicationSecurity && !hasEndpointTitle) ||
    (looksLikeTradingInfrastructure && !hasEndpointTitle) ||
    (looksLikeSoftwareProductRole && !hasClientEngineeringTitle)
  ) {
    return false;
  }

  return (
    hasEndpointTitle ||
    (titleHasStrongTool && titleLooksTechnical) ||
    (hasStrongTool && hasTechnicalTitle) ||
    (hasTechnicalTitle && hasEndpointRole && hasEndUserOpsSignal)
  );
}

export function deriveTools(haystack: string) {
  return toolAliases
    .filter(({ aliases }) => aliases.some((alias) => containsAlias(haystack, alias)))
    .map(({ tool }) => tool);
}

export function derivePlatforms(haystack: string) {
  return platformAliases
    .filter(({ aliases }) => aliases.some((alias) => containsAlias(haystack, alias)))
    .map(({ platform }) => platform);
}

type MatchReasonContext = {
  haystack: string;
  tools: EndpointTool[];
  platforms: Platform[];
};

const matchReasonRules: Array<{
  label: string;
  matches: (context: MatchReasonContext) => boolean;
}> = [
  {
    label: "Jamf + macOS",
    matches: ({ platforms, tools }) => tools.includes("Jamf") && platforms.includes("macOS")
  },
  { label: "Kandji MDM", matches: ({ tools }) => tools.includes("Kandji") },
  {
    label: "Intune + Autopilot",
    matches: ({ tools }) => tools.includes("Intune") && tools.includes("Autopilot")
  },
  { label: "SCCM/MECM", matches: ({ tools }) => tools.includes("SCCM") },
  { label: "Fleet MDM", matches: ({ tools }) => tools.includes("Fleet MDM") },
  { label: "NinjaOne remediation", matches: ({ tools }) => tools.includes("NinjaOne") },
  { label: "Tanium endpoint security", matches: ({ tools }) => tools.includes("Tanium") },
  {
    label: "Endpoint engineering",
    matches: ({ haystack }) => hasAnyAlias(haystack, ["endpoint", "endpoints"])
  },
  { label: "MDM", matches: ({ haystack }) => containsAlias(haystack, "mdm") },
  { label: "UEM", matches: ({ haystack }) => containsAlias(haystack, "uem") },
  {
    label: "Device management",
    matches: ({ haystack }) => containsAlias(haystack, "device management")
  },
  { label: "Client platform", matches: ({ haystack }) => containsAlias(haystack, "client platform") },
  { label: "PowerShell automation", matches: ({ tools }) => tools.includes("PowerShell") },
  { label: "App packaging", matches: ({ haystack }) => containsAlias(haystack, "packaging") },
  {
    label: "Endpoint security",
    matches: ({ haystack }) => hasAnyAlias(haystack, ["endpoint security", "edr"])
  },
  {
    label: "Compliance evidence",
    matches: ({ haystack }) => hasAnyAlias(haystack, ["compliance", "audit"])
  },
  { label: "Desktop engineering", matches: ({ haystack }) => containsAlias(haystack, "desktop") },
  {
    label: "IT client services",
    matches: ({ haystack }) => containsAlias(haystack, "it client services")
  },
  {
    label: "End-user computing",
    matches: ({ haystack }) =>
      hasAnyAlias(haystack, [
        "end user computing",
        "end-user computing",
        "end user computer",
        "end-user computer"
      ])
  },
  { label: "Digital workplace", matches: ({ haystack }) => containsAlias(haystack, "digital workplace") },
  {
    label: "Employee experience",
    matches: ({ haystack }) => containsAlias(haystack, "employee experience")
  },
  { label: "Windows platform", matches: ({ platforms }) => platforms.includes("Windows") },
  { label: "macOS platform", matches: ({ platforms }) => platforms.includes("macOS") }
];

export function deriveMatchReasons(
  haystack: string,
  tools: EndpointTool[],
  platforms: Platform[]
) {
  const context = { haystack, platforms, tools };
  const reasons = matchReasonRules
    .filter((rule) => rule.matches(context))
    .map((rule) => rule.label);

  if (reasons.length > 0) {
    return reasons.slice(0, 5);
  }

  if (tools.length > 0) {
    return [tools.slice(0, 2).join(" + ")];
  }

  if (platforms.length > 0) {
    return [platforms.slice(0, 2).join(" + ") + " platform"];
  }

  return ["Endpoint role"];
}

export function inferRoleFamily(
  haystack: string,
  tools: EndpointTool[],
  platforms: Platform[]
): RoleFamily {
  const matchedRule = roleFamilyInferenceRules.find((rule) =>
    matchesRoleFamilyRule(rule, haystack, tools, platforms)
  );

  return matchedRule?.family ?? "Endpoint Engineering";
}

function matchesRoleFamilyRule(
  rule: RoleFamilyInferenceRule,
  haystack: string,
  tools: EndpointTool[],
  platforms: Platform[]
) {
  const signals = [
    rule.aliases ? hasAnyAlias(haystack, rule.aliases) : undefined,
    rule.tools ? rule.tools.some((tool) => tools.includes(tool)) : undefined,
    rule.platforms ? rule.platforms.some((platform) => platforms.includes(platform)) : undefined
  ].filter((signal): signal is boolean => signal !== undefined);

  if (signals.length === 0) {
    return false;
  }

  return rule.match === "all"
    ? signals.every(Boolean)
    : signals.some(Boolean);
}

export function inferSeniority(haystack: string, title = haystack): Seniority {
  if (containsAlias(title, "manager")) return "Manager";
  if (containsAlias(title, "lead")) return "Lead";
  if (containsAlias(title, "staff") || containsAlias(title, "principal")) return "Staff";
  if (containsAlias(title, "senior") || containsAlias(title, "sr")) return "Senior";
  if (containsAlias(title, "associate") || containsAlias(title, "junior")) return "Associate";
  if (containsAlias(haystack, "senior") || containsAlias(haystack, "sr")) return "Senior";
  if (containsAlias(haystack, "associate") || containsAlias(haystack, "junior")) return "Associate";
  return "Mid";
}

export function inferEmploymentType(haystack: string) {
  if (containsAlias(haystack, "contract")) return "Contract";
  if (containsAlias(haystack, "part time") || containsAlias(haystack, "part-time")) return "Part-time";
  return "Full-time";
}

export function inferWorkplace(location: string | undefined, haystack: string): Workplace {
  const text = normalizeSearchText(`${location ?? ""} ${haystack}`);

  if (hasExplicitOnsiteWorkplace(text)) return "On-site";
  if (containsAlias(text, "remote")) return "Remote";
  if (containsAlias(text, "hybrid")) return "Hybrid";
  if (location) return "On-site";
  return "Unknown";
}

/** Reads a source's own workplace label, such as "on_site" or "Remote". */
export function parseWorkplace(value: unknown): Workplace | undefined {
  switch (cleanText(value).toLowerCase().replace(/[\s_-]/g, "")) {
    case "onsite": return "On-site";
    case "hybrid": return "Hybrid";
    case "remote": return "Remote";
    default: return undefined;
  }
}

function normalizeTags(
  sourceTags: string[],
  tools: EndpointTool[],
  platforms: Platform[]
) {
  return Array.from(new Set([...platforms, ...tools, ...sourceTags]))
    .filter(Boolean)
    .slice(0, 12);
}

const salaryAmountPattern = String.raw`\$?\s*([0-9]{2,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]{5,6}(?:\.[0-9]{1,2})?|[0-9]{2,3}(?:\.[0-9]{1,2})?)(\s*[kK])?`;
const salaryRangeSeparatorPattern = String.raw`\s*(?:-|\u2013|\u2014|\bto\b|\band\b)\s*`;
const salaryContextPattern = String.raw`(?:annual(?:ly)?|salary|compensation|base pay|pay range|pay transparency|hiring range|estimated annual pay range|targeted base salary range)`;
const annualSalaryPatterns = [
  new RegExp(
    String.raw`${salaryContextPattern}[^\n]{0,420}?${salaryAmountPattern}${salaryRangeSeparatorPattern}${salaryAmountPattern}(?:\s*(?:usd|us dollars))?(?:\s*(?:annually|annual|per year|/year|a year|yearly))?`,
    "gi"
  ),
  new RegExp(
    String.raw`${salaryAmountPattern}${salaryRangeSeparatorPattern}${salaryAmountPattern}\s*(?:usd|us dollars)?\s*(?:annually|annual|per year|/year|a year|yearly)`,
    "gi"
  )
];

export function normalizeSalary(
  min?: number,
  max?: number,
  currency = "USD",
  currencySource: "source" | "default" = "default"
) {
  const salaryMin = min && min > 0 ? min : undefined;
  const salaryMax = max && max > 0 ? max : undefined;

  if (!salaryMin && !salaryMax) {
    return undefined;
  }

  const code = /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD";
  const symbol = getCurrencySymbol(code);
  const label =
    salaryMin && salaryMax
      ? `${symbol}${formatSalaryAmount(salaryMin)}-${symbol}${formatSalaryAmount(salaryMax)}`
      : `${symbol}${formatSalaryAmount(salaryMin ?? salaryMax ?? 0)}`;

  return {
    ...(salaryMin ? { min: salaryMin } : {}),
    ...(salaryMax ? { max: salaryMax } : {}),
    currency: code,
    currencySource,
    label
  };
}

/** An annual range in any currency, labelled with full amounts ("CHF 120,000-CHF 140,000"). */
export function fullAmountSalary(min: number | undefined, max: number | undefined, currency: string) {
  const amounts = [min, max].filter((value): value is number => value !== undefined && value > 0);
  if (amounts.length === 0 || !/^[A-Z]{3}$/.test(currency)) return undefined;
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 });
  return {
    ...(min ? { min } : {}),
    ...(max ? { max } : {}),
    currency,
    label: amounts.map((value) => format.format(value)).join("-")
  };
}

export function extractSalaryFromText(value: string | undefined): Job["salary"] | undefined {
  // Some ATS salary ranges use Hangul filler as an invisible separator.
  const text = cleanText(stripHtml(value ?? "").replace(/\u3164/g, " "));

  if (!text) {
    return undefined;
  }

  for (const pattern of annualSalaryPatterns) {
    pattern.lastIndex = 0;

    let match = pattern.exec(text);
    while (match) {
      const salary = salaryFromRangeMatch(text, match);

      if (salary) {
        return salary;
      }

      match = pattern.exec(text);
    }
  }

  return undefined;
}

function salaryFromRangeMatch(text: string, match: RegExpExecArray) {
  const context = text.slice(Math.max(0, match.index - 80), match.index + match[0].length + 80);

  if (hasNonUsdCurrency(context)) {
    return undefined;
  }

  const usesThousands = Boolean(match[2] || match[4]);
  let min = parseSalaryAmount(match[1], match[2], usesThousands);
  let max = parseSalaryAmount(match[3], match[4], usesThousands);

  if (!min || !max) {
    return undefined;
  }

  if (min > max) {
    [min, max] = [max, min];
  }

  if (!isValidAnnualSalaryRange(min, max)) {
    return undefined;
  }

  return normalizeSalary(min, max, "USD", /\bUSD\b|US\$/i.test(context) ? "source" : "default");
}

function parseSalaryAmount(value: string | undefined, suffix: string | undefined, usesThousands: boolean) {
  if (!value) {
    return undefined;
  }

  const amount = Number(value.replace(/,/g, ""));

  if (!Number.isFinite(amount)) {
    return undefined;
  }

  const normalized = suffix || (usesThousands && amount < 1000) ? amount * 1000 : amount;
  return Math.round(normalized);
}

function isValidAnnualSalaryRange(min: number, max: number) {
  return min >= 20_000 && max <= 1_000_000 && max / min <= 6;
}

function hasNonUsdCurrency(value: string) {
  return /\b(?:cad|aud|gbp|eur|inr|sgd|nzd)\b|[\u00a3\u20ac]/i.test(value) && !/\busd\b/i.test(value);
}

function formatSalaryAmount(value: number) {
  if (value >= 1000) {
    return `${Math.round(value / 1000)}k`;
  }

  return value.toString();
}

export function summarize(value: string) {
  const withoutSpamPrompt = value.split("Please mention the word")[0] ?? value;
  const compact = cleanText(withoutSpamPrompt);

  if (compact.length <= 260) {
    return compact;
  }

  return `${trimToWordBoundary(compact, 257)}...`;
}

export function normalizeDescription(value: string | undefined, format: "html" | "text" = "html") {
  const formatted = repairJobDescription(cleanMultilineText(format === "text" ? value ?? "" : stripHtml(value ?? "")));
  const compact = cleanText(formatted);

  if (!formatted || compact.length < descriptionMinLength) {
    return undefined;
  }

  if (formatted.length <= descriptionMaxLength) {
    return formatted;
  }

  return `${trimToWordBoundary(formatted, descriptionMaxLength - 3)}...`;
}

export function stripHtml(value: string) {
  let listDepth = 0;
  return restoreEscapedPlaceholders(decodeNumericEntities(decodeNamedEntities(protectEscapedPlaceholders(value)))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<(\/?)(ul|ol|li)\b[^>]*>/gi, (_tag, closing: string, element: string) => {
      if (element.toLowerCase() === "li") {
        return closing ? "\n" : `\n${"  ".repeat(Math.max(0, listDepth - 1))}- `;
      }
      listDepth = Math.max(0, listDepth + (closing ? -1 : 1));
      return "\n";
    })
    .replace(/<\/(?:p|div|section|article|header|footer|h[1-6]|tr|table|blockquote)>/gi, "\n")
    .replace(/<(?:p|div|section|article|header|footer|h[1-6]|tr|table|blockquote)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " "));
}

const markupElementNames = new Set(`a abbr address area article aside audio b base bdi bdo blockquote body br button
  canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset
  figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd
  label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture
  pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary
  sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr acronym applet
  basefont big center dir font frame frameset marquee nobr noembed noframes param plaintext rb rtc strike tt xmp
  svg animate animatemotion animatetransform circle clippath defs desc discard ellipse feblend fecolormatrix
  fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight
  fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology
  feoffset fepointlight fespecularlighting fespotlight fetile feturbulence filter foreignobject g hatch hatchpath
  image line lineargradient marker mask metadata mpath path pattern polygon polyline radialgradient rect set stop
  switch symbol text textpath tspan use view math annotation annotation-xml maction merror mfenced mfrac mi
  mmultiscripts mn mo mover mpadded mphantom mprescripts mroot mrow ms mspace msqrt mstyle msub msubsup msup
  mtable mtd mtext mtr munder munderover semantics`
  .split(/\s+/));

function protectEscapedPlaceholders(value: string) {
  return value
    .replace(/(?:&lt;|&#(?:x0*3c|0*60);)(\/?)([a-z][\w-]*)([^<>]*?)(?:&gt;|&#(?:x0*3e|0*62);)/gi, protectEscapedPlaceholder)
    .replace(/&lt;|&#(?:x0*3c|0*60);/gi, "\uE002")
    .replace(/&gt;|&#(?:x0*3e|0*62);/gi, "\uE003");
}

function protectEscapedPlaceholder(_encoded: string, closing: string, name: string, suffix: string) {
  return markupElementNames.has(name.toLowerCase()) || name.includes("-") || Boolean(suffix.trim())
    ? `<${closing}${name}${suffix}>`
    : `\uE000${closing}${name}\uE001`;
}

function restoreEscapedPlaceholders(value: string) {
  return value
    .replace(/\uE000(\/?[a-z][\w-]*)\uE001/gi, "<$1>")
    .replace(/\uE002/g, "<")
    .replace(/\uE003/g, ">");
}

function trimToWordBoundary(value: string, maxLength: number) {
  const trimmed = value.slice(0, maxLength).trimEnd();
  const lastWhitespace = trimmed.match(/\s+\S*$/)?.index ?? -1;

  if (lastWhitespace >= Math.floor(maxLength * 0.72)) {
    return trimmed.slice(0, lastWhitespace).trimEnd();
  }

  return trimmed;
}

export function getString(value: unknown) {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }

  return undefined;
}

export function cleanText(value: unknown) {
  return decodeEntities(value == null ? "" : String(value))
    .replace(/\s+/g, " ")
    .trim();
}

function cleanMultilineText(value: unknown) {
  return decodeEntities(value == null ? "" : String(value))
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      if (!line.trim()) return "";
      const indentation = line.match(/^[ \t]*/)?.[0] ?? "";
      return indentation.replace(/\t/g, "    ") + line.slice(indentation.length).replace(/[^\S\n]+/g, " ").trimEnd();
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

export function normalizeSearchText(value: string) {
  return cleanText(value).toLowerCase();
}

export function normalizeEmploymentTypeLabel(value: unknown) {
  const label = cleanText(value);

  if (!label) {
    return undefined;
  }

  const normalized = normalizeSearchText(label);

  if (normalized.includes("contract")) return "Contract";
  if (normalized.includes("part")) return "Part-time";
  if (normalized.includes("temp")) return "Temporary";
  if (normalized.includes("intern")) return "Internship";
  if (normalized.includes("full")) return "Full-time";
  return formatSlugLabel(label);
}

export function normalizeFirstEmploymentType(values: unknown[]) {
  for (const value of values) {
    const employmentType = normalizeEmploymentTypeLabel(value);

    if (employmentType) {
      return employmentType;
    }
  }

  return undefined;
}

export function containsAlias(haystack: string, alias: string) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(haystack);
}

function hasAnyAlias(haystack: string, aliases: readonly string[]) {
  return aliases.some((alias) => containsAlias(haystack, alias));
}

export function cleanUrl(value: string | undefined) {
  if (!value) {
    return undefined;
  }

  try {
    return new URL(value).toString();
  } catch {
    return undefined;
  }
}

function decodeEntities(value: string) {
  return decodeNumericEntities(decodeNamedEntities(value));
}

function decodeNamedEntities(value: string) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "-")
    .replace(/&ndash;/gi, "-");
}

function decodeNumericEntities(value: string) {
  return value.replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, entity: string) => {
    const isHex = entity[0].toLowerCase() === "x";
    const codePoint = Number.parseInt(isHex ? entity.slice(1) : entity, isHex ? 16 : 10);
    if (codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return "\uFFFD";
    if (codePoint === 8211 || codePoint === 8212) return "-";
    return String.fromCodePoint(codePoint);
  });
}

export function parseDateLike(value: string | undefined) {
  if (!value) {
    return undefined;
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export function parseStrictIsoDate(value: string | undefined) {
  const normalized = value?.trim();
  if (!normalized) return undefined;

  const calendarDate = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(normalized);
  if (!calendarDate) return undefined;
  if (normalized.includes("T") && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)) return undefined;
  const [, year, month, day] = calendarDate;
  const candidate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (candidate.getUTCFullYear() !== Number(year)
    || candidate.getUTCMonth() !== Number(month) - 1
    || candidate.getUTCDate() !== Number(day)) return undefined;

  return parseDateLike(normalized);
}

function normalizeIdPart(value: string) {
  return normalizeSearchText(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

export function buildStableJobId(source: string, account: string, title: string, sourceUrl: string) {
  const readable = [source, account, title]
    .map(normalizeIdPart)
    .filter(Boolean)
    .join("-");

  return `${readable}-${shortHash(sourceUrl)}`;
}

export function buildProviderJobId(
  source: string,
  account: string,
  nativeId: string | undefined,
  sourceUrl: string
) {
  const identity = cleanText(nativeId);

  // Preserve lossless IDs only where separators cannot blur account/native-ID boundaries.
  if (/^[a-z0-9]+$/.test(source) && /^[a-z0-9]+$/.test(account) && account.length <= 96
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(identity) && identity.length <= 96
    && nativeId === identity) {
    return `${source}-${account}-${identity}`;
  }

  const fullIdentity = JSON.stringify([source, account, identity ? ["native", nativeId] : ["url", sourceUrl]]);
  const readable = [source, account]
    .map(normalizeIdPart)
    .filter(Boolean)
    .join("-");

  // `--` cannot appear in the readable native-ID form, which forbids empty segments.
  return `${readable}--${shortHash(fullIdentity)}`;
}

function shortHash(value: string) {
  return createHash("sha1").update(value).digest("hex").slice(0, 10);
}

export function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60 * 1000);
}

export function parseRelativeAgeDate(value: string | undefined, fetchedAt: Date) {
  const text = normalizeSearchText(value ?? "");

  if (!text) {
    return undefined;
  }

  if (containsAlias(text, "today") || containsAlias(text, "just posted")) {
    return fetchedAt.toISOString();
  }

  if (containsAlias(text, "yesterday")) {
    return addDays(fetchedAt, -1).toISOString();
  }

  const match = text.match(/(\d+)\+?\s+(minute|hour|day|week|month)s?\s+ago/);

  if (!match) {
    return parseDateLike(value);
  }

  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === "hour") return new Date(fetchedAt.getTime() - amount * 60 * 60 * 1000).toISOString();
  if (unit === "minute") return new Date(fetchedAt.getTime() - amount * 60 * 1000).toISOString();
  const days = unit === "month" ? amount * 30 : unit === "week" ? amount * 7 : amount;

  return addDays(fetchedAt, -days).toISOString();
}

export function formatSlugLabel(value: unknown) {
  return cleanText(value)
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function getCsvConfig(envKey: string, fallback: string[]) {
  const configured = process.env[envKey];
  const values = configured ? configured.split(",") : fallback;

  return values.map((value) => value.trim()).filter(Boolean);
}

export function getJobStaleDays() {
  return getPositiveInteger(process.env.JOB_STALE_DAYS, 45);
}

export function getPositiveInteger(value: string | undefined, fallback: number) {
  if (!value || !/^\d+$/.test(value.trim())) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function getBoundedInteger(value: string | undefined, fallback: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, getNonNegativeInteger(value, fallback)));
}

export function getOptionalPositiveInteger(value: string | undefined) {
  if (!value || !/^\d+$/.test(value.trim())) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function getNonNegativeInteger(value: string | undefined, fallback: number) {
  if (value === undefined || !/^\d+$/.test(value.trim())) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function formatProviderError(error: unknown) {
  if (error instanceof Error) {
    const message = error.message.trim();
    return message || error.name || "Error";
  }

  if (typeof error === "string") {
    return error;
  }

  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;

    if (typeof message === "string" && message.trim()) {
      return message;
    }

    try {
      const json = JSON.stringify(error);

      if (json && json !== "{}") {
        return json;
      }
    } catch {
      return Object.prototype.toString.call(error);
    }

    return Object.prototype.toString.call(error);
  }

  return String(error);
}

export function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}
