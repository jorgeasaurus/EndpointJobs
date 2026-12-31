import { filterTable, type FilterKey, type FilterText } from "@/components/job-board/filter-model";
import { filterParams } from "@/lib/board-search-params";

type Documentation = { openApiName: string; description?: string };

export type JobsApiQueryDefinition = Documentation & (
  | FilterText
  | { kind: "integer"; minimum: 1; maximum?: number; default: number }
);

const filterDocumentation: Record<FilterKey, Documentation> = {
  query: { openApiName: "Query" },
  locationQuery: { openApiName: "Location" },
  selectedPlatforms: { openApiName: "Platforms", description: "Comma-separated platform names." },
  selectedTools: { openApiName: "Tools", description: "Comma-separated endpoint tool names." },
  selectedMetroAreas: {
    openApiName: "MetroAreas",
    description: "Pipe-separated metro area names (values contain commas, e.g. London, UK|Berlin, Germany)."
  },
  workplace: { openApiName: "Workplace" },
  sponsorship: {
    openApiName: "Sponsorship",
    description:
      "Visa sponsorship stated in the listing. Missing information is not-stated; "
      + "remote work does not imply sponsorship."
  },
  salaryOnly: { openApiName: "SalaryShown", description: "Require disclosed salary." },
  leadershipOnly: { openApiName: "Leadership", description: "Require leadership roles." },
  minimumSalary: {
    openApiName: "MinimumSalary",
    description: "Minimum USD salary floor; listings qualify when their salary ceiling meets it."
  },
  seniority: { openApiName: "Seniority" },
  roleFamily: { openApiName: "RoleFamily" },
  freshness: { openApiName: "Freshness", description: "Maximum posted age in days." },
  sort: { openApiName: "Sort" }
};

// The published documents list `location` after the metro areas.
const [query, location, platforms, tools, metroAreas, ...otherFilters] = filterParams;
const documentedFilters = [query, platforms, tools, metroAreas, location, ...otherFilters]
  .map(([key, param]): [string, JobsApiQueryDefinition] => (
    [param, { ...filterTable[key].text, ...filterDocumentation[key] }]
  ));

export const jobsApiQueryContract = Object.assign(Object.fromEntries(documentedFilters), {
  page: { kind: "integer", openApiName: "Page", minimum: 1, default: 1 },
  limit: { kind: "integer", openApiName: "Limit", minimum: 1, maximum: 100, default: 20 }
} as const);

export const jobsApiQueryDefinitions = new Map<string, JobsApiQueryDefinition>(Object.entries(jobsApiQueryContract));

export function getJobsApiOpenApiAppliedFiltersSchema() {
  const properties = Object.fromEntries([...jobsApiQueryDefinitions].flatMap(([name, definition]) => {
    if (definition.kind === "integer") return [];
    return [[name === "salary" ? "salaryShown" : name, toAppliedFilterSchema(definition)]];
  }));
  return { type: "object", required: Object.keys(properties), properties };
}

export function getJobsApiOpenApiParameters() {
  return Object.fromEntries([...jobsApiQueryDefinitions].map(([name, definition]) => [
    definition.openApiName,
    {
      name,
      in: "query",
      ...(definition.kind === "multi" && {
        style: definition.separator === "|" ? "pipeDelimited" : "form",
        explode: false
      }),
      ...(definition.description && { description: definition.description }),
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

function toAppliedFilterSchema(filter: FilterText) {
  switch (filter.kind) {
    case "text":
      return { type: ["string", "null"] };
    case "multi":
      return { type: "array", items: { type: "string", enum: filter.values } };
    case "enum":
      if (isFlag(filter)) return { type: "boolean" };
      return filter.default
        ? { type: "string", enum: filter.values }
        : { type: ["string", "null"], enum: [...filter.values, null] };
  }
}

/** A single-value enum is an on/off switch: absent, or set to its only value. */
function isFlag({ values }: { values: readonly string[] }) {
  return values.length === 1;
}
