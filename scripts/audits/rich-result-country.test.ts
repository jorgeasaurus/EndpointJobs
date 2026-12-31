import assert from "node:assert/strict";
import test from "node:test";

import { resolveJobMapLocation } from "../../src/lib/map-location";
import { inferLocationCurrency } from "../../src/lib/job-trust";
import { inferAddressCountry, remoteApplicantCountries } from "../../src/lib/rich-result-schema";
import { makeJob } from "./shared";

test("DE map suffix exception is limited to German cities", () => {
  for (const location of ["Spain, DE", "Brazil, DE", "Peru, DE", "Sydney, DE", "Spain, IN", "Berlin, NH"]) {
    assert.equal(resolveJobMapLocation(location), undefined, location);
  }
  assert.equal(resolveJobMapLocation("Berlin, DE")?.label, "Berlin, Germany");
  assert.equal(resolveJobMapLocation("Munich, DE")?.label, "Munich, Germany");
});

test("ambiguous DE suffix does not override an explicit country in rich results", () => {
  for (const [location, country] of [["Brazil, DE", "BR"], ["Peru, DE", "PE"], ["Spain, DE", "ES"]]) {
    assert.equal(inferAddressCountry(makeJob({ location, mapLocation: undefined })), country);
  }
  assert.equal(inferAddressCountry(makeJob({ location: "Brazil, IN", mapLocation: undefined })), "US");
});

test("Delaware locations retain their map coordinates and US rich-result country", () => {
  const location = "Newark, New Castle County";
  const mapLocation = resolveJobMapLocation(location);
  assert.equal(mapLocation?.label, "Wilmington, DE");
  assert.equal(inferAddressCountry(makeJob({ location, mapLocation })), "US");
  for (const delawareCity of ["Dover, DE", "Newark, DE", "Wilmington, DE", "New Castle, DE"]) {
    assert.equal(inferAddressCountry(makeJob({ location: delawareCity, mapLocation: undefined })), "US");
  }
});

test("German DE suffixes are not labeled as Delaware", () => {
  assert.equal(inferAddressCountry(makeJob({ location: "Berlin, DE", mapLocation: undefined })), "DE");
  assert.equal(inferAddressCountry(makeJob({ location: "Berlin, Germany", mapLocation: undefined })), "DE");
  assert.equal(inferAddressCountry(makeJob({ location: "Munich, DE", mapLocation: undefined })), "DE");
  assert.equal(inferAddressCountry(makeJob({ location: "Dresden, DE", mapLocation: undefined })), "DE");
  assert.equal(inferAddressCountry(makeJob({ location: "Leipzig, DE", mapLocation: undefined })), "DE");
  assert.equal(inferAddressCountry(makeJob({ location: "Bremen, DE", mapLocation: undefined })), "DE");
  assert.equal(
    inferAddressCountry(
      makeJob({
        location: "Campus, DE",
        mapLocation: { label: "Dresden, Germany", latitude: 51.0504, longitude: 13.7373 }
      })
    ),
    "DE"
  );
  assert.equal(inferAddressCountry(makeJob({ location: "Wilmington, DE", mapLocation: undefined })), "US");
  assert.equal(inferAddressCountry(makeJob({ location: "Lewes, DE", mapLocation: undefined })), "US");
  assert.equal(inferAddressCountry(makeJob({ location: "Rue de la Paix, Paris", mapLocation: undefined })), undefined);
});

test("Singapore and India infer SG and IN without breaking Indiana US listings", () => {
  assert.equal(inferAddressCountry(makeJob({ location: "Singapore", mapLocation: undefined })), "SG");
  assert.equal(inferAddressCountry(makeJob({ location: "Central Region, Singapore", mapLocation: undefined })), "SG");
  assert.equal(inferAddressCountry(makeJob({ location: "Mumbai, Maharashtra, India", mapLocation: undefined })), "IN");
  assert.equal(inferAddressCountry(makeJob({ location: "Bengaluru, India", mapLocation: undefined })), "IN");
  assert.equal(inferAddressCountry(makeJob({ location: "Indianapolis, IN", mapLocation: undefined })), "US");
});

test("La Cañada, California is not read as Canada", () => {
  for (const location of [
    "La Canada, Los Angeles County",
    "La Cañada, CA",
    "La Cañada, CA (Hybrid)",
    "La Canada, CA 91011 - Remote",
    "La Cañada Flintridge, California, United States",
    "La Canada Flintridge"
  ]) {
    const mapLocation = resolveJobMapLocation(location);
    assert.notEqual(mapLocation?.label, "Canada", location);
    assert.equal(inferAddressCountry(makeJob({ location, mapLocation })), "US", location);
    assert.equal(inferLocationCurrency(location), undefined, location);
  }
  const mexican = "La Cañada, Baja California, Mexico";
  assert.notEqual(inferAddressCountry(makeJob({ location: mexican, mapLocation: resolveJobMapLocation(mexican) })), "US");
  for (const location of ["Canada", "Toronto, Canada", "Calgary, Alberta, Canada"]) {
    assert.equal(inferAddressCountry(makeJob({ location, mapLocation: resolveJobMapLocation(location) })), "CA", location);
    assert.equal(inferLocationCurrency(location), "CAD", location);
  }
});

test("New Mexico is a US state in the map label too, and a country named earlier still wins", () => {
  const countryAt = (location: string, label: string) =>
    inferAddressCountry({ location, mapLocation: { label, latitude: 1, longitude: 1 } });
  assert.equal(countryAt("Santa Fe", "Santa Fe, New Mexico"), "US");
  assert.equal(countryAt("Lima, Peru", "New Mexico"), "PE");
  assert.equal(countryAt("Santa Fe", "Santa Fe, Mexico"), "MX");
  assert.deepEqual(remoteApplicantCountries(makeJob({ location: "Remote, New Mexico", workplace: "Remote" })), []);
});

test("Ireland inside another word that ends in northern is not the country", () => {
  assert.equal(inferAddressCountry({ location: "nnorthern ireland" }), undefined);
  assert.equal(inferAddressCountry({ location: "Belfast, Northern Ireland" }), "GB");
  assert.equal(inferAddressCountry({ location: "Cork, Ireland" }), "IE");
});
