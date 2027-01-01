import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "@playwright/test";

import { initialFilterState } from "../../src/components/job-board/filter-model";
import { DescriptionContent } from "../../src/components/job-board/description-content";
import { PostedDate } from "../../src/components/job-labels";
import { queryBoardPage } from "../../src/lib/board-page";
import { selectLanding } from "../../src/lib/landing";
import { isDescriptionHeading, repairJobDescription, toDescriptionBlocks } from "../../src/lib/job-description";
import { cardSourceLabels, isBoilerplateListingText, presentSummary } from "../../src/lib/listing-copy";
import { hasListedSalary, hasShownSalary } from "../../src/lib/shown-salary";
import { bundleHarness } from "./harness-bundle";
import { makeJob } from "./shared";

const adzunaPreview = "Adzuna listing preview for Experis: Kanton Genf, Schweiz · Unknown · Windows platform · macOS platform. Full description is available on the source posting.";

test("boilerplate listings are detected by structure, not one exact sentence", () => {
  assert.equal(isBoilerplateListingText(adzunaPreview), true);
  assert.equal(
    isBoilerplateListingText("Job posting preview for Northwind. The complete description is on the original posting."),
    true
  );
  assert.equal(
    isBoilerplateListingText("Listing preview for Contoso. A description is available on the employer site."),
    true
  );
  assert.equal(isBoilerplateListingText("Adzuna listing preview for Experis"), false);
  assert.equal(
    isBoilerplateListingText("We are hiring an endpoint engineer to manage Intune, Autopilot, and Windows devices for the company."),
    false
  );
  assert.equal(isBoilerplateListingText("Full description is available on the source posting."), false);
});

test("source headings render as text headings and list items stay marked", () => {
  const blocks = toDescriptionBlocks([
    "Key responsibilities",
    "",
    "Endpoint management (Microsoft Intune)",
    "",
    "- Design, build and maintain Intune configuration profiles.",
    "",
    "- Automate device, app and policy management.",
    "",
    "Qualifications",
    "",
    "-",
    " Scripting: strong PowerShell skills."
  ].join("\n"));

  assert.equal(isDescriptionHeading("Key responsibilities", "Endpoint management (Microsoft Intune)"), true);
  assert.equal(isDescriptionHeading("Endpoint management (Microsoft Intune)", "- Design, build and maintain Intune configuration profiles."), true);
  assert.equal(isDescriptionHeading("Requirements", "Design, build and maintain Intune configuration profiles for the fleet."), true);
  assert.equal(isDescriptionHeading("Key responsibilities"), false);
  assert.equal(isDescriptionHeading("Requirements"), false);
  assert.equal(isDescriptionHeading("Seattle, WA", "Manage endpoints across the enterprise fleet with Intune and Autopilot."), false);
  assert.equal(isDescriptionHeading("Remote", "Manage endpoints across the enterprise fleet with Intune and Autopilot."), false);
  assert.equal(isDescriptionHeading("Full time", "Compensation Details for this endpoint role."), false);
  assert.equal(isDescriptionHeading("Must have PowerShell experience", "Design, build and maintain Intune configuration profiles for the Windows fleet."), false);
  assert.equal(isDescriptionHeading("This is a full-time remote position that can be located anywhere in the U.S"), false);
  assert.deepEqual(blocks[0], { type: "heading", text: "Key responsibilities" });
  assert.deepEqual(blocks[1], { type: "heading", text: "Endpoint management (Microsoft Intune)" });
  assert.equal(blocks[2]?.type, "list");
  if (blocks[2]?.type === "list") {
    assert.deepEqual(blocks[2].items.slice(0, 2), [
      "Design, build and maintain Intune configuration profiles.",
      "Automate device, app and policy management."
    ]);
  }
  assert.deepEqual(blocks.at(-2), { type: "heading", text: "Qualifications" });
  assert.equal(blocks.at(-1)?.type, "list");

  const fragments = toDescriptionBlocks(repairJobDescription([
    "<p>Requirements</p>",
    "<p>Seattle, WA</p>",
    "<p>Must have PowerShell experience</p>",
    "<p>Provides guidance to other technical staff</p>",
    "<p>Key responsibilities</p>",
    "<ul><li>Design, build and maintain Intune configuration profiles.</li></ul>"
  ].join("")));
  assert.deepEqual(
    fragments.flatMap((block) => block.type === "heading" ? [block.text] : []),
    ["Key responsibilities"]
  );
  const fragmentText = fragments.flatMap((block) => block.type === "list" ? block.items : [block.text]).join("\n");
  assert.match(fragmentText, /Requirements/);
  assert.match(fragmentText, /Seattle, WA/);
  assert.match(fragmentText, /Must have PowerShell experience/);
  assert.match(fragmentText, /Provides guidance to other technical staff/);
  const fragmentHtml = renderToStaticMarkup(createElement(DescriptionContent, { blocks: fragments }));
  assert.equal(fragmentHtml.match(/<h3/g)?.length, 1);
  assert.match(fragmentHtml, /<p>Seattle, WA<\/p>/);
  assert.match(fragmentHtml, /<p>Must have PowerShell experience<\/p>/);
  assert.match(fragmentHtml, /<p>Requirements<\/p>/);

  const trailingLocation = toDescriptionBlocks([
    "Oversee backup and recovery systems for the enterprise fleet.",
    "Remote"
  ].join("\n"));
  assert.equal(trailingLocation.some((block) => block.type === "heading"), false);
  assert.match(trailingLocation.map((block) => block.type === "list" ? block.items.join("\n") : block.text).join("\n"), /Remote/);

  const html = renderToStaticMarkup(createElement(DescriptionContent, { blocks }));
  assert.match(html, /<h3 class="description-heading">Key responsibilities<\/h3>/);
  assert.match(html, /<h3 class="description-heading">Endpoint management \(Microsoft Intune\)<\/h3>/);
  assert.match(html, /<ul class="description-list">/);
  assert.match(html, /<li>Design, build and maintain Intune configuration profiles\.<\/li>/);
  assert.equal(html.includes("dangerouslySetInnerHTML"), false);
  assert.equal(html.includes("<script"), false);

  const hostile = toDescriptionBlocks(repairJobDescription(
    "<h3><script>alert(1)</script>Key responsibilities</h3><ul><li>Deploy Intune</li><li><img src=x onerror=alert(1)>Review</li></ul>"
  ));
  const hostileHtml = renderToStaticMarkup(createElement(DescriptionContent, { blocks: hostile }));
  assert.equal(hostileHtml.includes("alert(1)"), false);
  assert.equal(hostileHtml.includes("onerror"), false);
  assert.match(hostileHtml, /Key responsibilities/);
  assert.match(hostileHtml, /Deploy Intune/);
});

test("a repeated summary opening is collapsed", () => {
  const summary = "Company Overview At Enlyte, we combine innovative technology, clinical expertise, and human compassion to help people recover after workplace injuries or auto accidents. Company Overview At Enlyte, we combine innovative technology, clinical expertise, and...";
  const kept = presentSummary(summary);
  assert.equal(kept.match(/Company Overview At Enlyte/g)?.length, 1);
  assert.equal(kept.includes("..."), false);
});

test("summaries get back the spaces missing around labels", () => {
  assert.equal(
    presentSummary("End User Computing (EUC) EngineerJob Title: End User Computing Engineer"),
    "End User Computing (EUC) Engineer Job Title: End User Computing Engineer"
  );
  assert.equal(presentSummary("OverviewInternova Travel Group is hiring."), "Overview Internova Travel Group is hiring.");
  assert.equal(presentSummary("Location Details:India, Remote"), "Location Details: India, Remote");
  assert.equal(
    presentSummary("GoDaddy uses PowerShell, SentinelOne and ServiceNow."),
    "GoDaddy uses PowerShell, SentinelOne and ServiceNow."
  );
});

test("names that start with capitals stay whole, including ones stored with a break", () => {
  const names = "NBCUniversal TEKsystems VMWare FSLogix XCTest RESTful VBScript JPMorgan NEFilterDataProvider";
  assert.equal(repairJobDescription(names), names);
  assert.equal(
    repairJobDescription("a leader within NBC\nUniversal ’s team, using FS\nLogix and VM\nWare"),
    "a leader within NBCUniversal’s team, using FSLogix and VMWare"
  );
  assert.equal(repairJobDescription("REQUIREMENTSThe role needs MDMHands on work in Austin, TXJoin us"),
    "REQUIREMENTS\nThe role needs MDM\nHands on work in Austin, TX\nJoin us");
  assert.equal(repairJobDescription("TOOLSIntune SKILLSPython SCCMWindows"), "TOOLS\nIntune SKILLS\nPython SCCM\nWindows");
});

test("names that start in lowercase stay whole, including ones stored with a break", () => {
  const names = "Tune osQuery, pfSense and swiftDialog daily.";
  assert.equal(repairJobDescription(names), names);
  assert.equal(repairJobDescription("Tune os\nQuery, pf\nSense and swift\nDialog daily."), names);
  assert.equal(repairJobDescription("Own the fleetExperience with Intune"), "Own the fleet\nExperience with Intune");
});

test("wrapped lines, lone markers, and a repeated opening do not become list items", () => {
  const opening = "The engineer leads the workplace platform for the whole company.";
  assert.deepEqual(toDescriptionBlocks([
    opening,
    "",
    `${opening} The role spans endpoints and identity.`,
    "",
    "- Define the roadmap for digital",
    "workplace platforms across the company.",
    "-",
    "Own Intune and Autopilot."
  ].join("\n")), [
    { type: "paragraph", text: `${opening} The role spans endpoints and identity.` },
    { type: "list", items: [
      "Define the roadmap for digital workplace platforms across the company.",
      "Own Intune and Autopilot."
    ] }
  ]);
});

test("only the last short label at the end of a section becomes a heading", () => {
  const opening = "This is a long paragraph line that describes the team in sufficient detail for the test";
  assert.deepEqual(toDescriptionBlocks(`${opening}\nRequired Qualifications\nQA`), [
    { type: "list", items: [opening, "Required Qualifications"] },
    { type: "heading", text: "QA" }
  ]);
  assert.deepEqual(toDescriptionBlocks(`${opening}\nQA`), [
    { type: "paragraph", text: opening },
    { type: "heading", text: "QA" }
  ]);
});

test("a workplace label that lost its place is still a heading", () => {
  const text = "We manage laptops for the whole company";
  assert.deepEqual(toDescriptionBlocks(repairJobDescription(`Remote - {{location}}:\n${text}`)), [
    { type: "heading", text: "Remote -" },
    { type: "paragraph", text }
  ]);
  for (const line of ["Remote - US:", "Remote:", "Hybrid role:", "Full-time:"]) {
    assert.deepEqual(toDescriptionBlocks(`${line}\n${text}`), [{ type: "list", items: [line, text] }], line);
  }
});

test("overlapping product names keep the longer name whole", () => {
  for (const text of ["Manage OneDriveDiscovery for the fleet", "macOSharePoint"]) {
    assert.equal(repairJobDescription(text), text);
  }
  assert.equal(
    repairJobDescription("Token \uE0005\uE001 stays and PowerShell too"),
    "Token stays and PowerShell too"
  );
});

test("scripts are removed before styles, frames and objects", () => {
  assert.equal(
    repairJobDescription("<style>/* <script> */</style> Hello <script>x()</script> World"),
    "/* World"
  );
  assert.equal(
    repairJobDescription("<p>a</p><style>a<script>b</style>c</script><p>d</p>"),
    "a\na\nd"
  );
});

test("card dates use one relative label and unknown ingest dates stay unknown", () => {
  const now = new Date("2026-10-27T12:00:00.000Z");
  const shownDate = (postedAt: string) => {
    const job = makeJob({ postedAt, fetchedAt: "2026-10-27T11:00:00.000Z", tags: ["Full-time"] });
    return renderToStaticMarkup(createElement(PostedDate, { className: "posted-pill", iconSize: 15, job, now }))
      .replace(/<[^>]+>/g, "");
  };
  assert.equal(shownDate("2026-10-25T12:00:00.000Z"), "2d ago");
  assert.equal(shownDate("2026-10-27T09:00:00.000Z"), "3h ago");
  assert.equal(shownDate("2026-10-27T11:00:00.000Z"), "Date unknown");
});

test("a card keeps one source name", () => {
  assert.deepEqual(cardSourceLabels("Arbeitnow", "Arbeitnow"), { badge: "Arbeitnow", detail: undefined });
  assert.deepEqual(cardSourceLabels("Adzuna", "Adzuna"), { badge: "Adzuna", detail: undefined });
  assert.deepEqual(cardSourceLabels("SerpAPI Google Jobs", "Google Jobs via SerpAPI"), {
    badge: "SerpAPI Google Jobs",
    detail: undefined
  });
  assert.deepEqual(cardSourceLabels("Greenhouse", "Greenhouse / Anduril"), {
    badge: undefined,
    detail: "Greenhouse / Anduril"
  });
});

test("the salary stat counts assumed currencies and the newest preview does not", () => {
  const stated = makeJob({
    id: "stated",
    title: "Stated",
    company: "Stated",
    location: "Seattle, WA",
    postedAt: "2026-10-26T00:00:00.000Z",
    sourceUrl: "https://example.com/stated",
    applyUrl: "https://example.com/stated/apply",
    salary: { min: 120000, max: 150000, currency: "USD", currencySource: "source", label: "$120k-$150k" }
  });
  const estimated = makeJob({
    id: "estimated",
    title: "Estimated",
    company: "Estimated",
    location: "Austin, TX",
    postedAt: "2026-10-27T00:00:00.000Z",
    sourceUrl: "https://example.com/estimated",
    applyUrl: "https://example.com/estimated/apply",
    salary: { min: 90000, max: 110000, currency: "USD", currencySource: "default", label: "$90k-$110k" }
  });
  const jobs = [estimated, stated];
  const page = queryBoardPage({
    updatedAt: "2026-10-27T00:00:00.000Z",
    source: { name: "Audit", url: "https://example.com/audit" },
    jobs
  }, initialFilterState, 1);

  assert.equal(hasListedSalary(estimated), true);
  assert.equal(hasShownSalary(estimated), false);
  assert.equal(page.metrics.salaryJobsCount, 2);
  assert.deepEqual(selectLanding(jobs).preview.map(({ job }) => job.id), ["stated"]);
});

test("the mobile overflow menu opens, closes on Escape and outside click, and moves focus", { timeout: 60_000 }, async () => {
  const js = await bundleHarness(new URL("./fixtures/topbar-overflow-harness.tsx", import.meta.url));
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : { channel: "chrome" })
  });

  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><html><body><div id=\"root\"></div></body></html>");
    await page.addScriptTag({ content: js });
    const menu = page.getByRole("button", { name: "More links" });
    await menu.waitFor();
    await assert.equal(await menu.getAttribute("aria-expanded"), "false");
    assert.ok(await menu.getAttribute("aria-controls"));

    await menu.click();
    await assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await page.getByRole("link", { name: "API docs" }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "API docs");

    await page.keyboard.press("Escape");
    await assert.equal(await menu.getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More links");

    await menu.click();
    await page.getByRole("button", { name: "Outside" }).click();
    await assert.equal(await menu.getAttribute("aria-expanded"), "false");
  } finally {
    await browser.close();
  }
});
