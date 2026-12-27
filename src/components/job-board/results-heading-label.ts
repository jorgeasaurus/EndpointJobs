import { getEndpointToolLabel, type EndpointTool } from "@/lib/job-taxonomy";

/** Names the tool when exactly one is selected, so each `/[tool]` page has its own h1. */
export function getResultsHeadingLabel(tools: Iterable<EndpointTool>, total: number) {
  const [tool, ...others] = tools;
  if (!tool || others.length > 0) return "endpoint opportunities";
  return `${getEndpointToolLabel(tool)} ${total === 1 ? "job" : "jobs"}`;
}
