import assert from "node:assert/strict";
import test from "node:test";

import { getResultsHeadingLabel } from "./results-heading-label";

test("one selected tool names itself in the results heading", () => {
  assert.equal(getResultsHeadingLabel({ selectedTools: ["Intune"], workplace: "Any" }, 414), "Intune jobs");
  assert.equal(getResultsHeadingLabel({ selectedTools: ["Kandji"], workplace: "Any" }, 1), "Kandji/Iru job");
});

test("remote results say so, with the tool when there is one", () => {
  assert.equal(getResultsHeadingLabel({ selectedTools: [], workplace: "Remote" }, 320), "remote endpoint jobs");
  assert.equal(getResultsHeadingLabel({ selectedTools: ["Jamf"], workplace: "Remote" }, 40), "remote Jamf jobs");
});

test("other filters keep the general heading", () => {
  assert.equal(getResultsHeadingLabel({ selectedTools: [], workplace: "Any" }, 1167), "endpoint opportunities");
  assert.equal(getResultsHeadingLabel({ selectedTools: ["Intune", "Jamf"], workplace: "Hybrid" }, 9), "endpoint opportunities");
});
