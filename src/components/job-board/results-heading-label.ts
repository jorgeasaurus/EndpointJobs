import { getEndpointToolLabel } from "@/lib/job-taxonomy";

import type { FilterState } from "./filter-model";

/** Names a single tool and Remote, so `/remote` and each `/[tool]` page have their own h1. */
export function getResultsHeadingLabel(
  { selectedTools: [tool, ...others], workplace }: Pick<FilterState, "selectedTools" | "workplace">,
  total: number
) {
  const subject = tool && others.length === 0 ? getEndpointToolLabel(tool) : "endpoint";
  const remote = workplace === "Remote" ? "remote " : "";
  if (subject === "endpoint" && !remote) return "endpoint opportunities";
  return `${remote}${subject} ${total === 1 ? "job" : "jobs"}`;
}
