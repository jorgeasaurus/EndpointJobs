import type {
  EndpointTool,
  Platform,
  RoleFamily,
  Seniority,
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
import { hasExplicitOnsiteWorkplace } from "../../src/lib/workplace";
import { cleanText, containsAlias, formatSlugLabel, hasAnyAlias, normalizeSearchText } from "./posting-text";

type Terms = readonly string[];
type LabelRule<Label extends string> = { label: Label; terms: Terms };

/** Titles that name another job, even when the posting mentions endpoint tools. */
const titleRejections: ReadonlyArray<{ terms: Terms; unlessTitleHas: Terms }> = [
  { terms: ["customer support", "tier 1", "tier 2", "help desk", "service desk"], unlessTitleHas: [] },
  {
    terms: [
      "technical support", "support analyst",
      "application security", "appsec",
      "trading system", "trading systems", "trade system", "trade systems",
      "trading-system", "trading-systems", "trade-system", "trade-systems"
    ],
    unlessTitleHas: endpointRoleTerms
  },
  {
    terms: ["software engineer", "software development engineer", "developer"],
    unlessTitleHas: [
      "client engineering", "macos client", "end user computer", "end-user computer",
      "systems engineer macos", "system development engineer macos"
    ]
  }
];

/** SAP uses "MDM" for master data management. */
const sapDataTitleTerms = ["mdm", "mdg"];
const sapDeviceTitleTerms = ["endpoint", "intune", "device", "workplace", "end user"];

const strongTools = endpointToolDefinitions.filter(identifiesEndpointRole).map(({ tool }) => tool);
const technicalTitleTerms = [
  ...technicalRoleTitleTerms,
  "engineer", "ingeniero", "administrator", "admin", "tecnico", "técnico", "especialista"
];
const endUserOperationsTerms = [
  "desktop", "workstation", "end user", "end-user", "studio it",
  "client fleet", "client infrastructure", "device fleet", "device trust", "device management",
  "digital workplace", "zero-touch", "zero touch", "m365", "microsoft 365", "intune", "jamf",
  "macos client", "digital employee experience", "tech operations"
];

export function isEndpointRelevant(haystack: string, title: string, tools: EndpointTool[]) {
  const titleText = normalizeSearchText(title);
  const titleHas = (terms: Terms) => hasAnyAlias(titleText, terms);
  const postingHas = (terms: Terms) => hasAnyAlias(haystack, terms);
  const namesStrongTool = (found: EndpointTool[]) => strongTools.some((tool) => found.includes(tool));
  if (namesAnotherJob(titleHas, postingHas)) return false;

  return titleHas(endpointRoleTerms)
    || (titleHas(technicalTitleTerms) && namesStrongTool(deriveTools(titleText)))
    || (titleHas(technicalRoleTitleTerms)
      && (namesStrongTool(tools) || (postingHas(endpointRoleTerms) && postingHas(endUserOperationsTerms))));
}

function namesAnotherJob(titleHas: (terms: Terms) => boolean, postingHas: (terms: Terms) => boolean) {
  const isSapDataRole = titleHas(["sap"])
    && (titleHas(sapDataTitleTerms) || postingHas(["master data"]))
    && !titleHas(sapDeviceTitleTerms);
  return isSapDataRole
    || titleRejections.some(({ terms, unlessTitleHas }) => titleHas(terms) && !titleHas(unlessTitleHas));
}

export function deriveTools(haystack: string) {
  return endpointToolDefinitions.filter(({ aliases }) => hasAnyAlias(haystack, aliases)).map(({ tool }) => tool);
}

export function derivePlatforms(haystack: string) {
  return platformDefinitions.filter(({ aliases }) => hasAnyAlias(haystack, aliases)).map(({ platform }) => platform);
}

type MatchReasonRule = { label: string } & (
  /** Every listed tool or platform was found. */
  | { found: ReadonlyArray<EndpointTool | Platform> }
  /** The posting uses any of these phrases. */
  | { terms: Terms }
);

/** Ordered by how much each reason tells a candidate; a listing shows the first five. */
const matchReasonRules: readonly MatchReasonRule[] = [
  { label: "Jamf + macOS", found: ["Jamf", "macOS"] },
  { label: "Kandji MDM", found: ["Kandji"] },
  { label: "Intune + Autopilot", found: ["Intune", "Autopilot"] },
  { label: "SCCM/MECM", found: ["SCCM"] },
  { label: "Fleet MDM", found: ["Fleet MDM"] },
  { label: "NinjaOne remediation", found: ["NinjaOne"] },
  { label: "Tanium endpoint security", found: ["Tanium"] },
  { label: "Endpoint engineering", terms: ["endpoint", "endpoints"] },
  { label: "MDM", terms: ["mdm"] },
  { label: "UEM", terms: ["uem"] },
  { label: "Device management", terms: ["device management"] },
  { label: "Client platform", terms: ["client platform"] },
  { label: "PowerShell automation", found: ["PowerShell"] },
  { label: "App packaging", terms: ["packaging"] },
  { label: "Endpoint security", terms: ["endpoint security", "edr"] },
  { label: "Compliance evidence", terms: ["compliance", "audit"] },
  { label: "Desktop engineering", terms: ["desktop"] },
  { label: "IT client services", terms: ["it client services"] },
  {
    label: "End-user computing",
    terms: ["end user computing", "end-user computing", "end user computer", "end-user computer"]
  },
  { label: "Digital workplace", terms: ["digital workplace"] },
  { label: "Employee experience", terms: ["employee experience"] },
  { label: "Windows platform", found: ["Windows"] },
  { label: "macOS platform", found: ["macOS"] }
];

export function deriveMatchReasons(haystack: string, tools: EndpointTool[], platforms: Platform[]) {
  const found = new Set<EndpointTool | Platform>([...tools, ...platforms]);
  const reasons = matchReasonRules
    .filter((rule) => "found" in rule ? rule.found.every((name) => found.has(name)) : hasAnyAlias(haystack, rule.terms))
    .map(({ label }) => label);

  if (reasons.length > 0) return reasons.slice(0, 5);
  if (tools.length > 0) return [tools.slice(0, 2).join(" + ")];
  if (platforms.length > 0) return [`${platforms.slice(0, 2).join(" + ")} platform`];
  return ["Endpoint role"];
}

export function inferRoleFamily(haystack: string, tools: EndpointTool[], platforms: Platform[]): RoleFamily {
  const matches = (rule: RoleFamilyInferenceRule) => {
    const signals = [
      rule.aliases && hasAnyAlias(haystack, rule.aliases),
      rule.tools?.some((tool) => tools.includes(tool)),
      rule.platforms?.some((platform) => platforms.includes(platform))
    ].filter((signal) => signal !== undefined);
    return rule.match === "all" ? signals.every(Boolean) : signals.some(Boolean);
  };
  return roleFamilyInferenceRules.find(matches)?.family ?? "Endpoint Engineering";
}

const experienceRules: ReadonlyArray<LabelRule<Seniority>> = [
  { label: "Senior", terms: ["senior", "sr"] },
  { label: "Associate", terms: ["associate", "junior"] }
];
/** Descriptions mention managers and leads who are not the hire, so only a title grants these levels. */
const titleSeniorityRules: ReadonlyArray<LabelRule<Seniority>> = [
  { label: "Manager", terms: ["manager"] },
  { label: "Lead", terms: ["lead"] },
  { label: "Staff", terms: ["staff", "principal"] },
  ...experienceRules
];

export function inferSeniority(haystack: string, title = haystack): Seniority {
  return firstLabel(title, titleSeniorityRules) ?? firstLabel(haystack, experienceRules) ?? "Mid";
}

export function inferEmploymentType(haystack: string) {
  return firstLabel(haystack, [
    { label: "Contract", terms: ["contract"] },
    { label: "Part-time", terms: ["part time", "part-time"] }
  ]) ?? "Full-time";
}

function firstLabel<Label extends string>(text: string, rules: ReadonlyArray<LabelRule<Label>>) {
  return rules.find(({ terms }) => hasAnyAlias(text, terms))?.label;
}

export function inferWorkplace(location: string | undefined, haystack: string): Workplace {
  const text = normalizeSearchText(`${location ?? ""} ${haystack}`);
  if (hasExplicitOnsiteWorkplace(text)) return "On-site";
  if (containsAlias(text, "remote")) return "Remote";
  if (containsAlias(text, "hybrid")) return "Hybrid";
  return location ? "On-site" : "Unknown";
}

const workplaceLabels = new Map<string, Workplace>([
  ["onsite", "On-site"],
  ["hybrid", "Hybrid"],
  ["remote", "Remote"]
]);

/** Reads a source's own workplace label, such as "on_site" or "Remote". */
export function parseWorkplace(value: unknown) {
  return workplaceLabels.get(cleanText(value).toLowerCase().replace(/[\s_-]/g, ""));
}

type WorkplaceFlags = { remote?: boolean; hybrid?: boolean; on_site?: boolean };

/** A role may allow several arrangements; the most flexible one wins. */
export function flaggedWorkplace({ remote, hybrid, on_site: onSite }: WorkplaceFlags = {}): Workplace | undefined {
  if (remote) return "Remote";
  if (hybrid) return "Hybrid";
  return onSite ? "On-site" : undefined;
}

const employmentTypeStems = [
  ["contract", "Contract"],
  ["part", "Part-time"],
  ["temp", "Temporary"],
  ["intern", "Internship"],
  ["full", "Full-time"]
] as const;

export function normalizeEmploymentTypeLabel(value: unknown) {
  const label = cleanText(value);
  const searchable = normalizeSearchText(label);
  const known = employmentTypeStems.find(([stem]) => searchable.includes(stem));
  return known?.[1] ?? (formatSlugLabel(label) || undefined);
}

export function normalizeFirstEmploymentType(values: unknown[]) {
  return values.map(normalizeEmploymentTypeLabel).find((label) => label !== undefined);
}
