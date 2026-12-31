import { freshnessFilterDayValues, minimumSalaryFilterValues } from "@/lib/job-filters";
import { platformOptions, roleFamilyOptions, seniorityOptions, toolOptions } from "@/lib/jobs";
import { metroAreaOptions } from "@/lib/metro-areas";
import { sponsorshipStatuses } from "@/lib/visa-sponsorship";

export type JobsApiQueryDefinition =
  | { kind: "text"; openApiName: string; minimumLength: number; maximumLength: number }
  | { kind: "multi"; openApiName: string; description: string; values: readonly string[]; separator: "," | "|" }
  | { kind: "enum"; openApiName: string; description?: string; values: readonly string[]; default?: string }
  | { kind: "integer"; openApiName: string; minimum: 1; maximum?: number; default: number };

const minimumSalaryValues = minimumSalaryFilterValues.filter((value) => value !== "Any");

export const jobsApiQueryContract = {
  q: { kind: "text", openApiName: "Query", minimumLength: 1, maximumLength: 200 },
  platforms: {
    kind: "multi",
    openApiName: "Platforms",
    description: "Comma-separated platform names.",
    values: platformOptions,
    separator: ","
  },
  tools: {
    kind: "multi",
    openApiName: "Tools",
    description: "Comma-separated endpoint tool names.",
    values: toolOptions,
    separator: ","
  },
  metroAreas: {
    kind: "multi",
    openApiName: "MetroAreas",
    description: "Pipe-separated metro area names (values contain commas, e.g. London, UK|Berlin, Germany).",
    values: metroAreaOptions,
    separator: "|"
  },
  location: { kind: "text", openApiName: "Location", minimumLength: 1, maximumLength: 200 },
  workplace: { kind: "enum", openApiName: "Workplace", values: ["Remote", "Hybrid", "On-site"] },
  sponsorship: {
    kind: "enum",
    openApiName: "Sponsorship",
    description:
      "Visa sponsorship stated in the listing. Missing information is not-stated; "
      + "remote work does not imply sponsorship.",
    values: sponsorshipStatuses
  },
  salary: { kind: "enum", openApiName: "SalaryShown", description: "Require disclosed salary.", values: ["1"] },
  leadership: { kind: "enum", openApiName: "Leadership", description: "Require leadership roles.", values: ["1"] },
  minSalary: {
    kind: "enum",
    openApiName: "MinimumSalary",
    description: "Minimum USD salary floor; listings qualify when their salary ceiling meets it.",
    values: minimumSalaryValues
  },
  seniority: { kind: "enum", openApiName: "Seniority", values: seniorityOptions },
  family: { kind: "enum", openApiName: "RoleFamily", values: roleFamilyOptions },
  freshness: {
    kind: "enum",
    openApiName: "Freshness",
    description: "Maximum posted age in days.",
    values: freshnessFilterDayValues
  },
  sort: { kind: "enum", openApiName: "Sort", default: "newest", values: ["newest", "salary", "company"] },
  page: { kind: "integer", openApiName: "Page", minimum: 1, default: 1 },
  limit: { kind: "integer", openApiName: "Limit", minimum: 1, maximum: 100, default: 20 }
} as const satisfies Record<string, JobsApiQueryDefinition>;

const queryEntries: [string, JobsApiQueryDefinition][] = Object.entries(jobsApiQueryContract);

export function getJobsApiOpenApiAppliedFiltersSchema() {
  const properties = Object.fromEntries(queryEntries.flatMap(([name, definition]) => {
    if (definition.kind === "integer") return [];
    return [[name === "salary" ? "salaryShown" : name, toAppliedFilterSchema(definition)]];
  }));
  return { type: "object", required: Object.keys(properties), properties };
}

export function getJobsApiOpenApiParameters() {
  return Object.fromEntries(queryEntries.map(([name, definition]) => [
    definition.openApiName,
    {
      name,
      in: "query",
      ...(definition.kind === "multi" && {
        style: definition.separator === "|" ? "pipeDelimited" : "form",
        explode: false
      }),
      ...("description" in definition && { description: definition.description }),
      schema: toOpenApiSchema(definition)
    }
  ]));
}

function toOpenApiSchema(definition: JobsApiQueryDefinition) {
  switch (definition.kind) {
    case "integer": {
      const { minimum, maximum, default: initial } = definition;
      return { type: "integer", minimum, ...(maximum && { maximum }), default: initial };
    }
    case "text":
      return { type: "string", minLength: definition.minimumLength, maxLength: definition.maximumLength };
    case "multi":
      return {
        type: "array",
        items: { type: "string", enum: definition.values },
        example: definition.values.slice(0, 2)
      };
    case "enum":
      return {
        type: "string",
        ...(isFlag(definition) ? { const: definition.values[0] } : { enum: definition.values }),
        ...(definition.default && { default: definition.default })
      };
  }
}

function toAppliedFilterSchema(definition: Exclude<JobsApiQueryDefinition, { kind: "integer" }>) {
  switch (definition.kind) {
    case "text":
      return { type: ["string", "null"] };
    case "multi":
      return { type: "array", items: { type: "string", enum: definition.values } };
    case "enum":
      if (isFlag(definition)) return { type: "boolean" };
      return definition.default
        ? { type: "string", enum: definition.values }
        : { type: ["string", "null"], enum: [...definition.values, null] };
  }
}

/** A single-value enum is an on/off switch: absent, or set to its only value. */
function isFlag({ values }: { values: readonly string[] }) {
  return values.length === 1;
}
