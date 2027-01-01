import assert from "node:assert/strict";
import test from "node:test";

import { inferLocationCurrency } from "../../src/lib/job-trust";
import { resolveJobMapLocation } from "../../src/lib/map-location";
import { inferAddressCountry, remoteApplicantCountries } from "../../src/lib/rich-result-schema";
import {
  formatQualifiedCountry,
  qualifyLocationForCountry
} from "../job-refresh/country-location";
import {
  getRapidApiLinkedInLocationFilters,
  partitionJobCountryCodes,
  prioritizeRapidApiCountryCodes
} from "../job-refresh/high-volume-countries";
import { publicJobBoardProviders } from "../job-refresh/providers/public-job-boards";
import { serpApiProvider } from "../job-refresh/providers/serpapi";
import { makeJob } from "./shared";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

const adzunaProvider = publicJobBoardProviders.find((provider) => provider.id === "adzuna");

test("Adzuna qualifies locations and currencies across CA, NL, AU, PL, UK-wide, BE, AT, NZ, and ZA", async () => {
  assert.ok(adzunaProvider);
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  process.env.ADZUNA_APP_ID = "test-id";
  process.env.ADZUNA_APP_KEY = "test-key";
  process.env.JOB_ADZUNA_COUNTRIES = "gb,ca,nl,au,pl,be,at,nz,za";
  process.env.JOB_ADZUNA_QUERIES = "endpoint engineer";
  for (const code of ["GB", "CA", "NL", "AU", "PL", "BE", "AT", "NZ", "ZA"]) {
    delete process.env[`JOB_ADZUNA_${code}_QUERIES`];
    delete process.env[`JOB_ADZUNA_${code}_WHERE`];
  }

  const fixtures: Record<string, { displayName: string; url: string; min: number; max: number }> = {
    gb: { displayName: "Manchester, Greater Manchester", url: "https://www.adzuna.co.uk/details/gb-1", min: 55000, max: 70000 },
    ca: { displayName: "Toronto, Ontario", url: "https://www.adzuna.ca/details/ca-1", min: 110000, max: 135000 },
    nl: { displayName: "Amsterdam, Noord-Holland", url: "https://www.adzuna.nl/details/nl-1", min: 65000, max: 80000 },
    au: { displayName: "Melbourne, Victoria", url: "https://www.adzuna.com.au/details/au-1", min: 130000, max: 155000 },
    pl: { displayName: "Warsaw, Mazowieckie", url: "https://www.adzuna.pl/details/pl-1", min: 180000, max: 220000 },
    be: { displayName: "Brussels", url: "https://www.adzuna.be/details/be-1", min: 60000, max: 75000 },
    at: { displayName: "Wien", url: "https://www.adzuna.at/details/at-1", min: 62000, max: 78000 },
    nz: { displayName: "Auckland", url: "https://www.adzuna.co.nz/details/nz-1", min: 115000, max: 135000 },
    za: { displayName: "Cape Town, Western Cape", url: "https://www.adzuna.co.za/details/za-1", min: 850000, max: 1100000 }
  };

  globalThis.fetch = async (input) => {
    const country = new URL(String(input)).pathname.split("/")[4] ?? "";
    const fixture = fixtures[country];
    if (!fixture) return Response.json({ results: [] });
    return Response.json({
      results: [{
        id: `${country}-1`,
        title: "Endpoint Engineer",
        company: { display_name: "Example Corp" },
        location: { display_name: fixture.displayName },
        description: "Manage Microsoft Intune and Jamf Pro endpoints.",
        redirect_url: fixture.url,
        salary_min: fixture.min,
        salary_max: fixture.max
      }]
    });
  };

  let jobs;
  try {
    jobs = (await adzunaProvider.fetchJobs({
      url: adzunaProvider.defaultUrl,
      fetchedAt: new Date("2026-12-31T12:00:00.000Z")
    })).filter((job) => job !== null);
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(
    jobs.map((job) => ({
      id: job.id,
      location: job.location,
      mapLabel: job.mapLocation?.label,
      currency: job.salary?.currency,
      country: inferAddressCountry(job)
    })),
    [
      { id: "adzuna-gb-1", location: "Manchester, Greater Manchester, UK", mapLabel: "Manchester, UK", currency: "GBP", country: "GB" },
      { id: "adzuna-ca-1", location: "Toronto, Ontario, Canada", mapLabel: "Toronto, Canada", currency: "CAD", country: "CA" },
      { id: "adzuna-nl-1", location: "Amsterdam, Noord-Holland, Netherlands", mapLabel: "Amsterdam, Netherlands", currency: "EUR", country: "NL" },
      { id: "adzuna-au-1", location: "Melbourne, Victoria, Australia", mapLabel: "Melbourne, Australia", currency: "AUD", country: "AU" },
      { id: "adzuna-pl-1", location: "Warsaw, Mazowieckie, Poland", mapLabel: "Warsaw, Poland", currency: "PLN", country: "PL" },
      { id: "adzuna-be-1", location: "Brussels, Belgium", mapLabel: "Brussels, Belgium", currency: "EUR", country: "BE" },
      { id: "adzuna-at-1", location: "Wien, Austria", mapLabel: "Vienna, Austria", currency: "EUR", country: "AT" },
      { id: "adzuna-nz-1", location: "Auckland, New Zealand", mapLabel: "Auckland, New Zealand", currency: "NZD", country: "NZ" },
      { id: "adzuna-za-1", location: "Cape Town, Western Cape, South Africa", mapLabel: "Cape Town, South Africa", currency: "ZAR", country: "ZA" }
    ]
  );
});

test("SerpAPI ca market searches Canada on google.ca with CAD salaries", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const requestUrls: URL[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "ca";
  process.env.JOB_SERPAPI_CA_QUERIES = "endpoint engineer";
  process.env.JOB_SERPAPI_CA_LOCATIONS = "Canada";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  globalThis.fetch = async (input) => {
    requestUrls.push(new URL(String(input)));
    return Response.json({
      jobs_results: [{
        job_id: "endpoint-canada",
        title: "Endpoint Engineer",
        company_name: "Northwind Canada",
        location: "Vancouver, BC, Canada",
        description: "Manage Microsoft Intune and macOS endpoints.",
        detected_extensions: { salary: "$115K–$135K a year" },
        apply_options: [{ title: "Northwind", link: "https://example.ca/jobs/endpoint-canada" }]
      }]
    });
  };

  let jobs;
  try {
    jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-12-31T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(requestUrls.map((url) => ({
    domain: url.searchParams.get("google_domain"),
    gl: url.searchParams.get("gl"),
    location: url.searchParams.get("location")
  })), [{ domain: "google.ca", gl: "ca", location: "Canada" }]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.mapLocation?.label, "Vancouver, Canada");
  assert.deepEqual(
    { currency: jobs[0]?.salary?.currency, min: jobs[0]?.salary?.min, max: jobs[0]?.salary?.max },
    { currency: "CAD", min: 115_000, max: 135_000 }
  );
});

test("TheirStack, RapidAPI Daily, and LinkedIn batch core growth countries cleanly", () => {
  assert.deepEqual(
    partitionJobCountryCodes(["US", "DE", "ES", "GB", "CA", "NL", "AU", "PL", "DK", "SE", "BR", "SG", "IN"]),
    [
      ["US", "DE"],
      ["ES"],
      ["GB", "CA", "NL", "AU", "PL"],
      ["DK", "SE", "BR"],
      ["SG"],
      ["IN"]
    ]
  );

  assert.deepEqual(
    prioritizeRapidApiCountryCodes(["us", "de", "es", "br", "gb", "ca", "nl", "au", "pl", "dk"]),
    ["es", "gb", "ca", "nl", "au", "pl", "br", "dk", "us", "de"]
  );

  const originalEnv = { ...process.env };
  try {
    process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER = '"United States" OR "Remote"';
    delete process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER;
    delete process.env.JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER;
    delete process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER;
    delete process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER;
    process.env.JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER = '"United Kingdom" OR "Canada"';
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Remote"',
      '"United Kingdom" OR "Canada"'
    ]);

    process.env.JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER = "   ";
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), ['"United States" OR "Remote"']);
  } finally {
    restoreProcessEnv(originalEnv);
  }
});

test("Map pins, country inference, and currencies handle new markets without US collisions", () => {
  assert.equal(resolveJobMapLocation("Vancouver, BC, Canada")?.label, "Vancouver, Canada");
  assert.equal(resolveJobMapLocation("Vancouver, WA"), undefined);
  assert.equal(resolveJobMapLocation("London, Ontario, Canada")?.label, "London, Canada");
  assert.equal(resolveJobMapLocation("London, UK")?.label, "London, UK");
  assert.equal(resolveJobMapLocation("Birmingham, UK")?.label, "Birmingham, UK");
  assert.equal(resolveJobMapLocation("Birmingham, AL")?.label, "Birmingham, AL");
  assert.equal(resolveJobMapLocation("Vienna, Austria")?.label, "Vienna, Austria");
  assert.equal(resolveJobMapLocation("Vienna, VA")?.label, "Northern Virginia");
  assert.equal(resolveJobMapLocation("Dublin, Ireland")?.label, "Dublin, Ireland");
  assert.equal(resolveJobMapLocation("Dublin, OH"), undefined);
  assert.equal(resolveJobMapLocation("Belfast, Northern Ireland")?.label, "Belfast, UK");
  assert.equal(resolveJobMapLocation("Northern Ireland")?.label, "United Kingdom");
  assert.equal(resolveJobMapLocation("Warsaw, Poland")?.label, "Warsaw, Poland");
  assert.equal(resolveJobMapLocation("Warsaw, IN"), undefined);
  assert.equal(resolveJobMapLocation("Copenhagen, Denmark")?.label, "Copenhagen, Denmark");
  assert.equal(resolveJobMapLocation("Stockholm, Sweden")?.label, "Stockholm, Sweden");
  assert.equal(resolveJobMapLocation("Helsinki, Finland")?.label, "Helsinki, Finland");
  assert.equal(resolveJobMapLocation("Oslo, Norway")?.label, "Oslo, Norway");
  assert.equal(resolveJobMapLocation("Lisbon, Portugal")?.label, "Lisbon, Portugal");

  for (const [location, expectedCountry, expectedCurrency] of [
    ["Amsterdam, Netherlands", "NL", "EUR"],
    ["Warsaw, Poland", "PL", "PLN"],
    ["Copenhagen, Denmark", "DK", "DKK"],
    ["Stockholm, Sweden", "SE", "SEK"],
    ["Helsinki, Finland", "FI", "EUR"],
    ["Oslo, Norway", "NO", "NOK"],
    ["Brussels, Belgium", "BE", "EUR"],
    ["Dublin, Ireland", "IE", "EUR"],
    ["Belfast, Northern Ireland", "GB", "GBP"],
    ["Manchester, England", "GB", "GBP"],
    ["Vienna, Austria", "AT", "EUR"],
    ["Lisbon, Portugal", "PT", "EUR"],
    ["Auckland, New Zealand", "NZ", "NZD"],
    ["Johannesburg, South Africa", "ZA", "ZAR"]
  ] as const) {
    assert.equal(inferAddressCountry(makeJob({ location, mapLocation: undefined })), expectedCountry, location);
    assert.equal(inferLocationCurrency(location), expectedCurrency, location);
  }

  assert.equal(inferAddressCountry(makeJob({ location: "New England, MA", mapLocation: undefined })), "US");
  assert.equal(inferAddressCountry(makeJob({ location: "Sydney, New South Wales, Australia", mapLocation: undefined })), "AU");
  assert.equal(inferLocationCurrency("London, SE"), undefined);
  assert.equal(inferLocationCurrency("London SE"), undefined);
  assert.equal(resolveJobMapLocation("London, Canada")?.label, "London, Canada");
  assert.equal(resolveJobMapLocation("London, On-site")?.label, "London, UK");
  assert.equal(resolveJobMapLocation("East London, Buffalo City, South Africa")?.label, "East London, South Africa");
  assert.equal(resolveJobMapLocation("East London, South Africa")?.label, "East London, South Africa");
  assert.equal(resolveJobMapLocation("East London, Eastern Cape, South Africa")?.label, "East London, South Africa");
  assert.equal(resolveJobMapLocation("East London, Amathole, South Africa")?.label, "South Africa");
  assert.equal(resolveJobMapLocation("East London, UK")?.label, "London, UK");
  assert.equal(resolveJobMapLocation("Toronto, CA")?.label, "Toronto, Canada");
  assert.equal(resolveJobMapLocation("Toronto, ON, CA")?.label, "Toronto, Canada");
  assert.equal(resolveJobMapLocation("Vancouver, BC, CA")?.label, "Vancouver, Canada");
  assert.equal(resolveJobMapLocation("Waterloo, Canada")?.label, "Waterloo, Canada");
  assert.equal(resolveJobMapLocation("Christchurch, New Zealand")?.label, "Christchurch, New Zealand");
  assert.equal(resolveJobMapLocation("Christchurch, UK"), undefined);
  assert.equal(resolveJobMapLocation("Christchurch, England"), undefined);
  assert.equal(resolveJobMapLocation("Christchurch, Dorset"), undefined);
  assert.equal(resolveJobMapLocation("Brampton, Ontario, Canada")?.label, "Mississauga, Canada");
  assert.equal(resolveJobMapLocation("Brampton, UK"), undefined);
  assert.equal(resolveJobMapLocation("Brampton, Cumbria"), undefined);
  assert.deepEqual(
    remoteApplicantCountries(makeJob({ location: "Remote - Netherlands; Poland; Sweden", workplace: "Remote" })),
    ["NL", "PL", "SE"]
  );
});

test("Country qualification expands Canadian CA and newly added ISO codes without rewriting California", () => {
  assert.equal(formatQualifiedCountry("ca"), "Canada");
  assert.equal(formatQualifiedCountry("se"), "Sweden");
  assert.equal(formatQualifiedCountry("gb"), "United Kingdom");
  assert.equal(formatQualifiedCountry("nl"), "Netherlands");
  assert.equal(qualifyLocationForCountry("Toronto, Ontario, CA", "CA"), "Toronto, Ontario, Canada");
  assert.equal(qualifyLocationForCountry("Toronto, ON, CA", "CA"), "Toronto, ON, Canada");
  assert.equal(qualifyLocationForCountry("Toronto, CA", "CA"), "Toronto, Canada");
  assert.equal(qualifyLocationForCountry("CA", "CA"), "Canada");
  assert.equal(qualifyLocationForCountry("Ontario, CA", "CA"), "Ontario, CA");
  assert.equal(qualifyLocationForCountry("San Jose, CA", "CA"), "San Jose, CA");
  assert.equal(qualifyLocationForCountry("Irvine, CA", "CA"), "Irvine, CA");
  assert.equal(qualifyLocationForCountry("Toronto, ON, CA; Austin, TX", "CA"), "Toronto, ON, Canada; Austin, TX");

  const torontoLoc = qualifyLocationForCountry("Toronto, Ontario, CA", "CA");
  assert.equal(resolveJobMapLocation(torontoLoc)?.label, "Toronto, Canada");
  assert.equal(inferAddressCountry(makeJob({ location: torontoLoc, mapLocation: resolveJobMapLocation(torontoLoc) })), "CA");
  assert.equal(inferLocationCurrency(torontoLoc), "CAD");
});

test("a location with several country codes keeps one fixed currency order", () => {
  for (const [location, currency] of [
    ["On-site, DK, NZ", "DKK"],
    ["Stockholm, PL, ZA", "PLN"],
    ["SG, Albuquerque, ZA", "SGD"],
    ["Panama, Vancouver, DK, BR", "DKK"],
    ["ZA, Milan, MX, SE", "MXN"],
    ["JP, ZA", "ZAR"],
    ["AT, UK", "GBP"],
    ["Mexico, New Zealand", "NZD"]
  ] as const) assert.equal(inferLocationCurrency(location), currency, location);
});
