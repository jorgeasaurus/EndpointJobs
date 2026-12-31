import { readFile, writeFile } from "node:fs/promises";

import { z } from "zod";

import { endpointToolNameMap } from "../src/lib/job-taxonomy";
import { getJobsApiOpenApiAppliedFiltersSchema, getJobsApiOpenApiParameters } from "../src/lib/jobs-api-contract";
import { sponsorshipStatuses } from "../src/lib/visa-sponsorship";

const path = "public/openapi.json";
const parameters = getJobsApiOpenApiParameters();
const visaSponsorship = {
  type: "object",
  description: "Sponsorship statement extracted from the listing; absence means not stated.",
  oneOf: [
    {
      required: ["status"],
      properties: { status: { const: "not-stated" } },
      additionalProperties: false
    },
    {
      required: ["status", "evidence", "sourceUrl"],
      properties: {
        status: { type: "string", enum: sponsorshipStatuses.filter((status) => status !== "not-stated") },
        evidence: { type: "string", minLength: 1, description: "Supporting excerpt from the listing." },
        sourceUrl: { type: "string", minLength: 1, format: "uri" }
      },
      additionalProperties: false
    }
  ]
};

/** The parts of the document that code defines. Everything else in the file is written by hand. */
const generated: ReadonlyArray<{ at: string[]; value: unknown }> = [
  { at: ["components", "parameters"], value: parameters },
  {
    at: ["paths", "/api/jobs", "get", "parameters"],
    value: Object.keys(parameters).map((name) => ({ $ref: `#/components/parameters/${name}` }))
  },
  { at: ["components", "schemas", "Filters"], value: getJobsApiOpenApiAppliedFiltersSchema() },
  { at: ["components", "schemas", "Job", "properties", "visaSponsorship"], value: visaSponsorship }
];

const section = z.record(z.string(), z.unknown());

/** Every other key keeps its place, so a regenerated file shows only real changes. */
function replaceAt(node: unknown, [key, ...rest]: string[], value: unknown): unknown {
  if (key === undefined) return value;
  const parent = section.parse(node);
  return { ...parent, [key]: replaceAt(parent[key], rest, value) };
}

const current: unknown = JSON.parse(await readFile(path, "utf8"));
const specification = generated.reduce((document, { at, value }) => replaceAt(document, at, value), current);
await writeFile(path, `${JSON.stringify(specification, null, 2)}\n`);

await writeFile(
  "powershell/EndpointJobs/EndpointTools.json",
  `${JSON.stringify(endpointToolNameMap, null, 2)}\n`
);
