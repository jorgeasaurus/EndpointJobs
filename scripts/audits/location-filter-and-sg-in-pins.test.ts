import assert from "node:assert/strict";
import test from "node:test";

import { filterJobs, initialFilterState } from "../../src/components/job-board/filter-model";
import { resolveJobMapLocation } from "../../src/lib/map-location";
import { makeJob } from "./shared";

test("locationQuery uses word-start matching and exact token boundaries for India, Niger, and Peru", () => {
  const jobs = [
    makeJob({
      id: "india-mumbai",
      location: "Mumbai, Maharashtra, India",
      mapLocation: { label: "Mumbai, India", latitude: 19.076, longitude: 72.8777 }
    }),
    makeJob({
      id: "india-remote",
      location: "India, Remote",
      workplace: "Remote",
      mapLocation: { label: "India", latitude: 20.5937, longitude: 78.9629 }
    }),
    makeJob({
      id: "india-bengaluru",
      location: "Bengaluru, India",
      mapLocation: { label: "Bengaluru, India", latitude: 12.9716, longitude: 77.5946 }
    }),
    makeJob({
      id: "us-indiana",
      location: "Indiana",
      mapLocation: { label: "Indianapolis, IN", latitude: 39.7684, longitude: -86.1581 }
    }),
    makeJob({
      id: "us-indianapolis",
      location: "Zionsville, Boone County",
      mapLocation: { label: "Indianapolis, IN", latitude: 39.7684, longitude: -86.1581 }
    }),
    makeJob({
      id: "us-indian-head",
      location: "Indian Head, MD"
    }),
    makeJob({
      id: "west-indies",
      location: "West Indies",
      mapLocation: { label: "Caribbean", latitude: 15, longitude: -73 }
    }),
    makeJob({
      id: "singapore",
      location: "Central Region, Singapore",
      mapLocation: { label: "Singapore", latitude: 1.3521, longitude: 103.8198 }
    }),
    makeJob({
      id: "niger",
      location: "Niamey, Niger"
    }),
    makeJob({
      id: "nigeria",
      location: "Lagos, Nigeria"
    }),
    makeJob({
      id: "peru",
      location: "Lima, Perú",
      mapLocation: { label: "Lima, Peru", latitude: -12.0464, longitude: -77.0428 }
    }),
    makeJob({
      id: "perugia",
      location: "Perugia, Italy",
      mapLocation: { label: "Italy", latitude: 41.8719, longitude: 12.5674 }
    }),
    makeJob({
      id: "austin",
      location: "Austin, TX",
      mapLocation: { label: "Austin, TX", latitude: 30.2672, longitude: -97.7431 }
    }),
    makeJob({
      id: "us-code-remote",
      location: "Remote, US",
      workplace: "Remote",
      mapLocation: { label: "United States", latitude: 39.8283, longitude: -98.5795 }
    }),
    makeJob({
      id: "us-remote",
      location: "United States",
      workplace: "Remote",
      mapLocation: { label: "United States", latitude: 39.8283, longitude: -98.5795 }
    })
  ];

  const matchingIds = (locationQuery: string) =>
    filterJobs(jobs, { ...initialFilterState, locationQuery }).map((job) => job.id);

  assert.deepEqual(matchingIds("India"), ["india-mumbai", "india-remote", "india-bengaluru"]);
  assert.deepEqual(matchingIds("Bengaluru, India"), ["india-bengaluru"]);
  assert.deepEqual(matchingIds("Indiana"), ["us-indiana", "us-indianapolis"]);
  assert.deepEqual(matchingIds("Indi"), [
    "india-mumbai",
    "india-remote",
    "india-bengaluru",
    "us-indiana",
    "us-indianapolis",
    "us-indian-head",
    "west-indies"
  ]);
  assert.deepEqual(matchingIds("Singapore"), ["singapore"]);
  assert.deepEqual(matchingIds("Singa"), ["singapore"]);
  assert.deepEqual(matchingIds("Niger"), ["niger"]);
  assert.deepEqual(matchingIds("Peru"), ["peru"]);
  assert.deepEqual(matchingIds("Perú"), ["peru"]);
  assert.deepEqual(matchingIds("US"), ["us-code-remote"]);
  assert.deepEqual(matchingIds("United States"), ["us-code-remote", "us-remote"]);
});

test("resolveJobMapLocation maps Singapore and major Indian cities while guarding US-state and non-India collisions", () => {
  assert.deepEqual(resolveJobMapLocation("Singapore"), {
    label: "Singapore",
    latitude: 1.3521,
    longitude: 103.8198
  });
  assert.equal(resolveJobMapLocation("Singapore, SG")?.label, "Singapore");
  assert.equal(resolveJobMapLocation("Central Region, Singapore")?.label, "Singapore");
  assert.equal(resolveJobMapLocation("Singapore, MI"), undefined);
  assert.equal(resolveJobMapLocation("Singapore; MI"), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan"), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan (Remote)"), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan, Hybrid, US"), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan, Remote, U.S."), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan, Remote, US")?.label, "United States");
  assert.equal(resolveJobMapLocation("Singapore, Michigan, U.S."), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan, U.S.A."), undefined);
  assert.equal(resolveJobMapLocation("Singapore, Michigan 49453, US"), undefined);

  const expectedIndianPins: Array<[string, string]> = [
    ["Bengaluru, IN", "Bengaluru, India"],
    ["Hyderabad, Telangana, India", "Hyderabad, India"],
    ["Mumbai, Maharashtra, India", "Mumbai, India"],
    ["Navi Mumbai, India", "Mumbai, India"],
    ["Mumbai, IN", "Mumbai, India"],
    ["Pune, Maharashtra, India", "Pune, India"],
    ["Chennai, Tamil Nadu, India", "Chennai, India"],
    ["Chennai, TN", "Chennai, India"],
    ["Gurugram, Haryana, India", "Gurugram, India"],
    ["Gurgaon, Haryana, India", "Gurugram, India"],
    ["Noida, Uttar Pradesh, India", "Noida, India"],
    ["New Delhi, India", "New Delhi, India"],
    ["Delhi, India", "New Delhi, India"],
    ["Delhi, NCR, India", "New Delhi, India"],
    ["Delhi, DL, India", "New Delhi, India"],
    ["Kolkata, West Bengal, India", "Kolkata, India"],
    ["Kochi, Ernakulam, India", "Kochi, India"],
    ["Kochi, Kerala, India", "Kochi, India"],
    ["Kochi, KL, India", "Kochi, India"],
    ["Indore, Madhya Pradesh, India", "Indore, India"],
    ["Indore, IN", "Indore, India"],
    ["Ahmedabad, Gujarat, India", "Ahmedabad, India"],
    ["India", "India"],
    ["India, IN", "India"]
  ];

  for (const [location, expectedLabel] of expectedIndianPins) {
    assert.equal(resolveJobMapLocation(location)?.label, expectedLabel, location);
  }

  for (const unmapped of [
    "Delhi, NY",
    "Delhi, CA",
    "Kochi, Japan",
    "Indore, WV",
    "Indore; WV",
    "Indore, West Virginia",
    "Indore, West Virginia 25111",
    "Indore, West Virginia (Remote) 25111",
    "Indore, West Virginia (Hybrid)",
    "Indore, WV, Hybrid, U.S.A.",
    "India, TX",
    "India, Texas",
    "Bengaluru, Indiana",
    "Bengaluru, IN, U.S.",
    "Chennai, Tennessee",
    "Berlin, Delaware",
    "Berlin, DE, U.S."
  ]) {
    assert.equal(resolveJobMapLocation(unmapped), undefined, unmapped);
  }
});
