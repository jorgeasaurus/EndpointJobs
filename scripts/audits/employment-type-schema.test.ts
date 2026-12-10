import assert from "node:assert/strict";
import test from "node:test";

import { normalizeEmploymentType } from "../../src/lib/rich-result-schema";

// JobPosting.employmentType is read by search engines; changing a mapping changes live structured data.
test("JobPosting employmentType mapping is pinned", () => {
  const expected: Record<string, string> = {
    "Full-time": "FULL_TIME",
    full_time: "FULL_TIME",
    Permanent: "FULL_TIME",
    "Part-time": "PART_TIME",
    Contract: "CONTRACTOR",
    Freelance: "CONTRACTOR",
    Internship: "INTERN",
    Contractor: "OTHER",
    Temporary: "OTHER",
    Temp: "OTHER",
    Intern: "OTHER",
    "N/A": "OTHER",
    FlexTime: "OTHER"
  };
  for (const [raw, schemaValue] of Object.entries(expected)) {
    assert.equal(normalizeEmploymentType(raw), schemaValue, raw);
  }
});
