import assert from "node:assert/strict";
import test from "node:test";

import { getJobJsonLd, serializeJsonLd } from "../../src/app/structured-data";
import { isRichResultEligible, jobPostingAddress } from "../../src/lib/rich-result-schema";
import { jobPostingBaseSalary } from "../../src/lib/shown-salary";
import type { Job } from "../../src/types/job";
import { makeJob } from "./shared";

function address(location: string, addressCountry: string) {
  return jobPostingAddress(location, addressCountry);
}

function posting(job: Job) {
  const graph = getJobJsonLd(job)["@graph"];
  return graph.find((node) => node["@type"] === "JobPosting");
}

test("explicit US states and Swiss cantons become addressRegion", () => {
  assert.deepEqual(address("Memphis, TN", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Memphis",
    addressRegion: "TN",
    addressCountry: "US"
  });
  assert.deepEqual(address("Costa Mesa, California, United States", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Costa Mesa",
    addressRegion: "California",
    addressCountry: "US"
  });
  assert.deepEqual(address("Eysins, Vaud, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Eysins",
    addressRegion: "Vaud",
    addressCountry: "CH"
  });
  assert.deepEqual(address("San Mateo, CA United States", "US"), {
    "@type": "PostalAddress",
    addressLocality: "San Mateo",
    addressRegion: "CA",
    addressCountry: "US"
  });
  assert.deepEqual(address("Brazil, IN", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Brazil",
    addressRegion: "IN",
    addressCountry: "US"
  });
});

test("city and country-only text do not gain an invented region or locality", () => {
  assert.deepEqual(address("Hyderabad, India", "IN"), {
    "@type": "PostalAddress",
    addressLocality: "Hyderabad",
    addressCountry: "IN"
  });
  assert.deepEqual(address("San Francisco", "US"), {
    "@type": "PostalAddress",
    addressLocality: "San Francisco",
    addressCountry: "US"
  });
  assert.deepEqual(address("India", "IN"), {
    "@type": "PostalAddress",
    addressCountry: "IN"
  });
  assert.deepEqual(address("United States", "US"), {
    "@type": "PostalAddress",
    addressCountry: "US"
  });
  assert.deepEqual(address("Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressCountry: "CH"
  });
});

test("dotted country and district abbreviations stay explicit", () => {
  assert.deepEqual(address("Memphis, TN, U.S.", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Memphis",
    addressRegion: "TN",
    addressCountry: "US"
  });
  assert.deepEqual(address("Austin, TX, U.S.A.", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Austin",
    addressRegion: "TX",
    addressCountry: "US"
  });
  assert.deepEqual(address("Washington, D.C.", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Washington",
    addressRegion: "D.C.",
    addressCountry: "US"
  });
  assert.deepEqual(address("Washington, DC", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Washington",
    addressRegion: "DC",
    addressCountry: "US"
  });
  assert.deepEqual(address("U.S.", "US"), {
    "@type": "PostalAddress",
    addressCountry: "US"
  });
});

test("a ZIP or other suffix on DC stays in the original locality", () => {
  for (const location of [
    "Washington, DC 20001",
    "Washington, D.C. 20001",
    "Washington, DC 20001-1234",
    "Washington, D.C. 20",
    "Washington, DC ABC",
    "DC 20001"
  ]) {
    assert.deepEqual(address(location, "US"), {
      "@type": "PostalAddress",
      addressLocality: location,
      addressCountry: "US"
    }, location);
    assert.equal("postalCode" in address(location, "US"), false, location);
    assert.equal("addressRegion" in address(location, "US"), false, location);
  }
});

test("a state with only a rejected country suffix keeps the original text", () => {
  for (const location of ["TX, US 20001", "TX, United States!!!", "TX, USA abc", "CA, U.S. extra", "U.S., TX", "U.S.A., TX", "U..S, TX", "TX, U.S.A.A", "United States., TX"]) {
    assert.deepEqual(address(location, "US"), {
      "@type": "PostalAddress",
      addressLocality: location,
      addressCountry: "US"
    }, location);
    assert.equal("addressRegion" in address(location, "US"), false, location);
  }
});

test("punctuation stuck to a state or country keeps the original text", () => {
  for (const location of [
    "Austin, TN!!",
    "Austin, TX, United States!!!",
    "Washington, DC!!",
    "CA United States!!!",
    "Austin, TX.",
    "Austin, Texas."
  ]) {
    assert.deepEqual(address(location, "US"), {
      "@type": "PostalAddress",
      addressLocality: location,
      addressCountry: "US"
    }, location);
    assert.equal("addressRegion" in address(location, "US"), false, location);
  }
  assert.deepEqual(address("Schweiz., Vaud", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Schweiz., Vaud",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Eysins, Vaud.", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Eysins, Vaud.",
    addressCountry: "CH"
  });
});

test("a postal or malformed suffix after a state stays the original text", () => {
  for (const location of [
    "Memphis, TN, US 20001",
    "Austin, TX, U.S. 78701",
    "Austin, TX, USA abc",
    "Memphis, TN, U..S",
    "Austin, TX, U..S.A"
  ]) {
    assert.deepEqual(address(location, "US"), {
      "@type": "PostalAddress",
      addressLocality: location,
      addressCountry: "US"
    }, location);
    assert.equal("postalCode" in address(location, "US"), false, location);
    assert.equal("addressRegion" in address(location, "US"), false, location);
  }
});

test("a US place that shares a country name stays in the locality", () => {
  assert.deepEqual(address("Jamaica", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Jamaica",
    addressCountry: "US"
  });
  assert.deepEqual(address("Queens, Jamaica", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Queens, Jamaica",
    addressCountry: "US"
  });
  assert.deepEqual(address("Mexico", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Mexico",
    addressCountry: "US"
  });
  assert.deepEqual(address("Kingston, Jamaica", "JM"), {
    "@type": "PostalAddress",
    addressLocality: "Kingston",
    addressCountry: "JM"
  });
});

test("empty comma parts stay the original text", () => {
  assert.deepEqual(address("Austin,, TX", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Austin,, TX",
    addressCountry: "US"
  });
  assert.deepEqual(address("Austin, TX,", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Austin, TX,",
    addressCountry: "US"
  });
});

test("a shared city and region name stays a locality", () => {
  assert.deepEqual(address("Zürich, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Zürich",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Bern, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Bern",
    addressCountry: "CH"
  });
  assert.deepEqual(address("New York, United States", "US"), {
    "@type": "PostalAddress",
    addressLocality: "New York",
    addressCountry: "US"
  });
  assert.deepEqual(address("California", "US"), {
    "@type": "PostalAddress",
    addressRegion: "California",
    addressCountry: "US"
  });
  assert.deepEqual(address("Vaud", "CH"), {
    "@type": "PostalAddress",
    addressRegion: "Vaud",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Schweiz", "CH"), {
    "@type": "PostalAddress",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Eysins, Vaud, Schweiz", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Eysins",
    addressRegion: "Vaud",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Schwyz, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Schwyz",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Glarus, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Glarus",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Genf", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Genf",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Meyrin, Genf, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Meyrin",
    addressRegion: "Genf",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Bern, Bern-Mittelland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Bern, Bern-Mittelland",
    addressCountry: "CH"
  });
  assert.deepEqual(address("Zürich, ZH, Switzerland", "CH"), {
    "@type": "PostalAddress",
    addressLocality: "Zürich, ZH, Switzerland",
    addressCountry: "CH"
  });
});

test("ambiguous extra commas do not become a region", () => {
  assert.deepEqual(address("Austin, Downtown, TX", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Austin, Downtown, TX",
    addressCountry: "US"
  });
});

test("a city inside a region of the same name gets both fields", () => {
  for (const [location, country, addressLocality, addressRegion] of [
    ["New York, NY", "US", "New York", "NY"],
    ["New York, New York, United States", "US", "New York", "New York"],
    ["Washington, District of Columbia, United States", "US", "Washington", "District of Columbia"],
    ["Luzern, Luzern, Switzerland", "CH", "Luzern", "Luzern"]
  ] as const) {
    assert.deepEqual(address(location, country), {
      "@type": "PostalAddress",
      addressLocality,
      addressRegion,
      addressCountry: country
    }, location);
  }
  for (const location of ["New York, NJ", "Washington, Washington", "California, TX"]) {
    assert.equal("addressRegion" in address(location, "US"), false, location);
  }
});

test("a trailing dash country does not hide the state", () => {
  assert.deepEqual(address("Denver, CO - US", "US"), {
    "@type": "PostalAddress",
    addressLocality: "Denver",
    addressRegion: "CO",
    addressCountry: "US"
  });
});

test("a bare US city takes its state only from a pin for the same city", () => {
  assert.deepEqual(jobPostingAddress("San Francisco", "US", "San Francisco, CA"), {
    "@type": "PostalAddress",
    addressLocality: "San Francisco",
    addressRegion: "CA",
    addressCountry: "US"
  });
  assert.deepEqual(jobPostingAddress("New York, United States", "US", "New York, NY"), {
    "@type": "PostalAddress",
    addressLocality: "New York",
    addressRegion: "NY",
    addressCountry: "US"
  });
  for (const [location, country, label] of [
    ["Hawthorne", "US", "Los Angeles, CA"],
    ["Central US", "US", "United States"],
    ["Hyderabad, India", "IN", "Hyderabad, India"]
  ] as const) {
    assert.equal("addressRegion" in jobPostingAddress(location, country, label), false, location);
  }
});

test("a pin that names no city gives no state to a location without words", () => {
  for (const [location, label] of [["---", "TX"], ["()", "DC"]] as const) {
    assert.deepEqual(jobPostingAddress(location, "US", label), {
      "@type": "PostalAddress",
      addressLocality: location,
      addressCountry: "US"
    });
  }
});

test("U.SA is not a spelling of the country", () => {
  for (const location of ["Austin, TX, U.SA", "Austin, TX, U.SA.", "U.SA"]) {
    assert.deepEqual(jobPostingAddress(location, "US"), {
      "@type": "PostalAddress",
      addressLocality: location,
      addressCountry: "US"
    });
  }
});

test("JobPosting emits the listed salary and omits unknown street and postal code", () => {
  const job = makeJob({
    location: "Costa Mesa, California, United States",
    workplace: "Hybrid",
    description: `Endpoint <Engineer> role. ${"Own endpoint platforms and automation. ".repeat(40)}`,
    salary: {
      min: 132000,
      max: 175000,
      currency: "USD",
      currencySource: "source",
      label: "$132k-$175k"
    }
  });
  const serialized = serializeJsonLd(getJobJsonLd(job));
  assert.match(serialized, /"addressLocality":"Costa Mesa"/);
  assert.match(serialized, /"addressRegion":"California"/);
  assert.match(serialized, /"addressCountry":"US"/);
  assert.doesNotMatch(serialized, /streetAddress|postalCode/);
  assert.match(serialized, /"baseSalary":\{"@type":"MonetaryAmount","currency":"USD","value":\{"@type":"QuantitativeValue","minValue":132000,"maxValue":175000,"unitText":"YEAR"\}\}/);
  assert.equal(serialized.includes("\\u003cp>"), true);
  assert.equal(serialized.includes("&lt;Engineer&gt;"), true);
  assert.equal(serialized.includes("<"), false);
});

test("baseSalary needs a known currency and pay period", () => {
  const base = (location: string, country: string, salary: Job["salary"]) =>
    jobPostingBaseSalary(makeJob({ location, salary }), country);
  const value = (location: string, country: string, salary: Job["salary"]) => base(location, country, salary)?.value;

  assert.deepEqual(value("Austin, TX", "US", {
    min: 55, max: 70, currency: "USD", currencySource: "source", label: "$55-$70/hr"
  }), { "@type": "QuantitativeValue", minValue: 55, maxValue: 70, unitText: "HOUR" });
  assert.deepEqual(value("Austin, TX", "US", {
    min: 90000, max: 90000, currency: "USD", currencySource: "default", label: "$90k-$90k"
  }), { "@type": "QuantitativeValue", value: 90000, unitText: "YEAR" });
  assert.equal(base("London, UK", "GB", {
    min: 65000, max: 80000, currency: "GBP", currencySource: "source", label: "£65k-£80k"
  })?.currency, "GBP");

  assert.equal(base("Austin, TX", "US", undefined), undefined);
  assert.equal(base("Austin, TX", "US", {
    min: 35, max: 40, currency: "USD", currencySource: "source", label: "$35-$40"
  }), undefined);
  assert.equal(base("Austin, TX", "US", {
    min: 5000, max: 6000, currency: "USD", currencySource: "source", label: "$5k-$6k"
  }), undefined);
  assert.equal(base("Madrid, Spain", "ES", {
    min: 60000, max: 90000, currency: "USD", currencySource: "default", label: "$60k-$90k"
  }), undefined);
});

test("remote jobs name the countries they hire in and carry no address", () => {
  const description = "Complete role details. ".repeat(60);
  const remotePosting = (location: string, workplace: Job["workplace"] = "Remote") =>
    posting(makeJob({ description, location, workplace })) as Record<string, unknown> | undefined;

  for (const [location, countries] of [
    ["United States", ["United States"]],
    ["Remote, United States", ["United States"]],
    ["U.S. Remote", ["United States"]],
    ["US Remote", ["United States"]],
    ["Remote - USA", ["United States"]],
    ["Australia - Remote", ["Australia"]],
    ["Remote (United States | Canada)", ["United States", "Canada"]]
  ] as const) {
    const job = remotePosting(location);
    assert.equal(job?.jobLocationType, "TELECOMMUTE", location);
    assert.deepEqual(job?.applicantLocationRequirements, countries.map((name) => ({ "@type": "Country", name })), location);
    assert.equal(job && "jobLocation" in job, false, location);
  }

  for (const location of ["Remote", "Bangalore, India", "Austin, TX", "Remote - EMEA", "San Francisco, CA, United States; US Remote West Coast"]) {
    assert.equal(remotePosting(location), undefined, location);
  }
  const onSite = remotePosting("Austin, TX", "On-site");
  assert.ok(onSite && "jobLocation" in onSite);
  assert.equal("jobLocationType" in onSite, false);
});

test("hybrid remote labels and multi-location jobs still omit JobPosting", () => {
  const description = "Complete role details. ".repeat(60);
  const multi = makeJob({
    description,
    location: "Austin, TX; Seattle, WA",
    workplace: "Hybrid"
  });
  assert.equal(isRichResultEligible(multi), false);
  for (const location of ["San Francisco, CA | New York City, NY", "Remote (US)"]) {
    assert.equal(isRichResultEligible(makeJob({ description, location, workplace: "Hybrid" })), false, location);
  }
  assert.equal(posting(multi), undefined);
});
