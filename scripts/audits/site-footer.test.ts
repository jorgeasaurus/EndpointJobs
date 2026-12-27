import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { getApiDocsPath, getJobsDirectoryPath, getRemoteJobsPath } from "../../src/app/site-metadata";
import { SiteFooter } from "../../src/components/job-board/site-footer";

const footer = renderToStaticMarkup(createElement(SiteFooter, { updatedAt: "2026-10-27T00:00:00.000Z" }));

/** The opening tag of the footer link with this visible text. */
function linkTag(text: string) {
  const tag = footer.match(new RegExp(`<a [^>]*>${text}</a>`))?.[0];
  assert.ok(tag, `the footer has no "${text}" link`);
  return tag;
}

test("the footer groups its links under labelled Browse and Project lists", () => {
  for (const [id, label] of [["browse", "Browse"], ["project", "Project"]]) {
    assert.match(footer, new RegExp(`id="footer-group-${id}">${label}<`));
    assert.match(footer, new RegExp(`<ul class="footer-link-list" aria-labelledby="footer-group-${id}">`));
  }
  assert.doesNotMatch(footer, /Popular endpoint job searches/);
});

test("the footer links remote jobs, the directory, and API docs", () => {
  assert.match(linkTag("Remote jobs"), new RegExp(`href="${getRemoteJobsPath()}"`));
  assert.match(linkTag("Job directory"), new RegExp(`href="${getJobsDirectoryPath()}"`));
  assert.match(linkTag("API docs"), new RegExp(`href="${getApiDocsPath()}"`));
});

test("the footer project links open issues and support in a new tab", () => {
  assert.match(linkTag("Report / request"), /href="https:\/\/github\.com\/jorgeasaurus\/EndpointJobs\/issues\/new\?template=report-or-request\.yml"/);
  assert.match(linkTag("Support the board"), /href="https:\/\/buymeacoffee\.com\/jorgeasaurus"/);
  for (const text of ["Report / request", "Support the board"]) {
    assert.match(linkTag(text), /rel="noopener noreferrer"/);
    assert.match(linkTag(text), /target="_blank"/);
  }
});

test("the header keeps the MCP guide and leaves API docs, issues, and support to the footer", () => {
  const header = readFileSync(new URL("../../src/components/job-board/topbar.tsx", import.meta.url), "utf8");
  assert.match(header, /getMcpDocsPath\(\)/);
  assert.doesNotMatch(header, /getApiDocsPath\(\)|buymeacoffee|report-or-request/);
});
