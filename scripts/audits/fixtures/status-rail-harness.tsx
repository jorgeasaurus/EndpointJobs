import { useLayoutEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";

import { filterReducer, initialFilterState } from "@/components/job-board/filter-model";
import { CommandStatusRail } from "@/components/job-board/status-rail";

const startFilters = { ...initialFilterState, query: "intune" };
const tools = ["Intune", "PowerShell", "SCCM", "Autopilot", "Jamf", "Okta", "Kandji", "Tanium"] as const;
const metrics = {
  mappedJobsCount: 1,
  remoteJobsCount: 1,
  salaryJobsCount: 1,
  leadershipJobsCount: 0,
  seniorityCounts: { Associate: 0, Mid: 1, Senior: 0, Staff: 0, Lead: 0, Manager: 0 },
  topLocations: [],
  toolCounts: tools.map((tool) => ({ tool, count: 1 }))
};

/** Like the Next router, rewrites the address bar after the new page has rendered and tells nobody. */
function Harness() {
  const [url, setUrl] = useState("");
  const [filters, dispatch] = useReducer(filterReducer, startFilters);
  useLayoutEffect(() => {
    if (url) window.history.replaceState(null, "", url);
  }, [url]);
  return (
    <>
      <button type="button" onClick={() => setUrl("/board")}>Navigate to /board</button>
      <CommandStatusRail
        activeJobsCount={1}
        filters={filters}
        metrics={metrics}
        onFilter={dispatch}
        visibleJobsCount={1}
      />
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("missing status rail harness node");
createRoot(root).render(<Harness />);
