import assert from "node:assert/strict";
import test from "node:test";

import { hasGermanLocationEvidence, mapLocationLabels, resolveJobMapLocation } from "../../src/lib/map-location";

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

test("a pin name split by a semicolon keeps its pin, whatever follows it", () => {
  for (const [location, label] of [
    ["Remote; Australia - Sydney", "Australia"],
    ["Remote; Australia, New Zealand", "Australia"],
    ["Remote; Australia, Canada", "Australia"],
    ["Navi; Mumbai; TX", "Mumbai, India"],
    ["East; Boston, Denver", "Boston, MA"],
    ["Irving; Dallas, Austin", "Dallas, TX"],
    ["Highland Park; Dallas, Austin", "Dallas, TX"],
    ["Saint Francis; Milwaukee, Chicago", "Milwaukee, WI"],
    ["Greater; Seattle Area, Denver", "Seattle, WA"],
    ["Hawthorne; Los Angeles, San Francisco", "Los Angeles, CA"],
    ["Claremont; Los Angeles, San Francisco", "Los Angeles, CA"],
    ["Remote; United States Remote, Austin", "United States"],
    ["SP; Sao Paulo SP, Austin", "São Paulo, Brazil"],
    ["Brasil; Sao Paulo Brasil, Austin", "São Paulo, Brazil"],
    ["DF; Brasilia DF, Austin", "Brasília, Brazil"],
    ["DO; Santo Domingo DO, Austin", "Santo Domingo, Dominican Republic"],
    ["DR; Santo Domingo DR, Austin", "Santo Domingo, Dominican Republic"],
    ["Am Main; Frankfurt am Main, Austin", "Frankfurt, Germany"],
    ["City; Basel City, Austin", "Basel, Switzerland"],
    ["Landschaft; Basel Landschaft, Austin", "Basel, Switzerland"]
  ] as const) {
    assert.equal(labelOf(location), label, location);
  }
});

test("a changed pin does not move the pin of a later job", () => {
  for (const location of ["Austin, TX", "US"]) {
    const pin = resolveJobMapLocation(location);
    assert.ok(pin);
    const { latitude } = pin;
    pin.latitude = 0;
    assert.equal(resolveJobMapLocation(location)?.latitude, latitude, location);
  }
});

test("only a label written like the German pins is German evidence", () => {
  const isGerman = (label: string) => hasGermanLocationEvidence("Dover, DE", { label, latitude: 1, longitude: 1 });
  assert.deepEqual(["Germany", "Berlin, Germany"].map(isGerman), [true, true]);
  assert.deepEqual(
    ["germany", "Berlin, GERMANY", "Munich, Deutschland", "Deutschland", "New Germany"].map(isGerman),
    [false, false, false, false, false]
  );
});
