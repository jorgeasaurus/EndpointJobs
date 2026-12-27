import assert from "node:assert/strict";
import test from "node:test";

import { getResultsHeadingLabel } from "./results-heading-label";

test("one selected tool names itself in the results heading", () => {
  assert.equal(getResultsHeadingLabel(["Intune"], 414), "Intune jobs");
  assert.equal(getResultsHeadingLabel(["Kandji"], 1), "Kandji/Iru job");
});

test("no tool or several tools keep the general heading", () => {
  assert.equal(getResultsHeadingLabel([], 1167), "endpoint opportunities");
  assert.equal(getResultsHeadingLabel(["Intune", "Jamf"], 500), "endpoint opportunities");
});
