import { getEndpointToolLabel } from "@/lib/job-taxonomy";

import type { FilterState } from "./filter-model";

/** Names a single tool and Remote, so `/remote` and each `/[tool]` page have their own h1. */
export function getResultsHeadingLabel(
  { selectedTools, workplace }: Pick<FilterState, "selectedTools" | "workplace">,
  total: number
) {
  const tool = selectedTools.length === 1 ? getEndpointToolLabel(selectedTools[0]) : "";
  const remote = workplace === "Remote";
  if (!tool && !remote) return "endpoint opportunities";
  return `${remote ? "remote " : ""}${tool || "endpoint"} ${total === 1 ? "job" : "jobs"}`;
}
