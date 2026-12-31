import assert from "node:assert/strict";
import test from "node:test";

import { mapLocationLabels, resolveJobMapLocation } from "../../src/lib/map-location";

const labelOf = (location: string) => resolveJobMapLocation(location)?.label;

test("every pin label resolves to its own pin", () => {
  assert.deepEqual(mapLocationLabels.filter((label) => labelOf(label) !== label), []);
});

test("common spellings of the newly matched pins resolve, and lookalikes do not", () => {
  for (const [location, label] of [
    ["New York, NY 10001", "New York, NY"],
    ["New York, New York, United States", "New York, NY"],
    ["Pittsburgh, Allegheny County", "Pittsburgh, PA"],
    ["Memphis, Tennessee, United States", "Memphis, TN"],
    ["Salt Lake City, Utah, United States", "Salt Lake City, UT"],
    ["Wilmington, New Castle County", "Wilmington, DE"],
    ["Wilmington, New Hanover County", undefined],
    ["Maryland", "Maryland"],
    ["Tokyo, Japan", undefined],
    ["Baltimore, Maryland, United States", "Baltimore, MD"],
    ["Maryland Heights, MO", undefined],
    ["Rochester, New York", undefined],
    ["New Bern, NC", undefined]
  ] as const) {
    assert.equal(labelOf(location), label, location);
  }
});
