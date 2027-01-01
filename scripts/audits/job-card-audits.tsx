import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import BoardPage from "../../src/app/board/page";
import JobPage from "../../src/app/jobs/[id]/page";
import { JobBoard } from "../../src/components/job-board";
import { AnimatedNumber } from "../../src/components/job-board/animated-number";
import { initialFilterState } from "../../src/components/job-board/filter-model";
import { JobMap } from "../../src/components/job-board/job-map";
import { Topbar } from "../../src/components/job-board/topbar";
import { queryBoardPage } from "../../src/lib/board-page";
import { formatUpdatedAt, isActiveJob } from "../../src/lib/jobs";
import type { Job } from "../../src/types/job";
import { JobContextCards } from "../../src/components/job-board/job-context-cards";
import { WorkplaceFilters } from "../../src/components/job-board/workplace-filters";
import { ToggleButton } from "../../src/components/job-board/toggle-button";
import { ToolChips } from "../../src/components/job-board/tool-chips";
import { JobMapCanvasLoading } from "../../src/components/job-board/job-map-loading";

import {
  assertEqual,
  assertIncludes,
  assertNotEqual,
  assertNotIncludes,
  assertTruthy,
  fixedAuditNow,
  makeJob,
  stripHtml,
  type AuditContext
} from "./shared";
import { renderPage, withPublishedJobs } from "./pages";

function renderBoard(jobs: Job[]) {
  const boardFeed = { updatedAt: fixedAuditNow.toISOString(), source: { name: "Audit", url: "" }, jobs };
  return renderPage(<JobBoard initialPage={queryBoardPage(boardFeed, initialFilterState, 1)} />);
}

export async function auditJobCards({ feed, jobCardMarkup, run, sources }: AuditContext) {
  await run("FEAT-001", "Static job board loads from active feed data", async () => {
    assertTruthy(feed.jobs.length > 0, "feed has no jobs");
    // The sample feed is never refreshed, so its jobs are judged on the day it was written.
    assertTruthy(feed.jobs.some((job) => isActiveJob(job, new Date(feed.updatedAt))), "feed has no active jobs");
    assertIncludes(sources.page, "getPublishedJobsFeed()");
    await withPublishedJobs([makeJob({ title: "Published Endpoint Engineer" })], async () => {
      assertIncludes(renderPage(await BoardPage()), "Published Endpoint Engineer");
    });
    assertNotIncludes(sources.page, "<JobBoard");
  });

  await run("FEAT-002", "Topbar brand links home", () => {
    const brand = renderPage(<Topbar />).match(/<a class="brand"[\s\S]*?<\/a>/)?.[0] ?? "";
    assertIncludes(brand, 'href="/"');
    assertIncludes(brand, 'aria-label="Endpoint Jobs home"');
    assertIncludes(brand, "<span>Endpoint Jobs</span>");
  });

  await run("FEAT-003", "Refresh timestamps format valid and invalid feed dates", () => {
    assertNotEqual(formatUpdatedAt(feed.updatedAt), "Pending refresh");
    assertEqual(formatUpdatedAt("not-a-date"), "Pending refresh");
    assertIncludes(renderPage(<Topbar updatedAt={feed.updatedAt} />), formatUpdatedAt(feed.updatedAt));
  });

  await run("FEAT-004", "Hero copy and tracked count describe endpoint scope", async () => {
    assertIncludes(sources.page, "Newest with salary");
    assertNotIncludes(sources.page, "Daily listings for macOS");

    // Two sources list the same role, so the board tracks two roles from three listings.
    const description = "Manage Windows endpoint deployment and automation. ".repeat(40);
    const listing = makeJob({ id: "listing", source: "Workday", description });
    const copy = makeJob({ id: "copy", source: "Audit", description });
    const otherUrl = "https://example.com/other";
    const other = makeJob({ id: "other", title: "Jamf Engineer", sourceUrl: otherUrl, applyUrl: otherUrl });
    await withPublishedJobs([listing, copy, other], async () => {
      const board = renderPage(await BoardPage());
      assertIncludes(board, 'aria-label="2 tracked roles"', "tracked count");
      ["Endpoint, workplace, and client platform roles", "Focused listings for macOS", 'id="sort"'].forEach((text) =>
        assertNotIncludes(board, text)
      );
      const jobPage = renderPage(await JobPage({ params: Promise.resolve({ id: listing.id }) }));
      assertNotIncludes(jobPage, "Role overview");
      assertNotIncludes(jobPage, "Browse all roles");
    });

    const counter = renderPage(<AnimatedNumber className="count" value={12} />);
    assertEqual(counter.replace(/<[^>]+>/g, "|"), "|12|", "counter renders plain text");
    assertNotIncludes(sources.layout, "slot-text/style.css", "layout should not import slot-text CSS");
    assertNotIncludes(sources.packageJson, "\"slot-text\"", "package should not depend on slot-text");
    assertNotIncludes(sources.packageLock, "node_modules/slot-text", "lockfile should not include slot-text");
  });

  await run("FEAT-022", "Results panel exposes count and daily refresh note", () => {
    const markup = renderBoard([makeJob()]);
    assertIncludes(markup, 'id="results-sort"');
    assertNotIncludes(markup, "Daily refresh");
    assertIncludes(stripHtml(markup), "Showing 1–1 of 1");
  });

  await run("FEAT-024", "Empty state offers recovery through reset filters", () => {
    const markup = renderBoard([]);
    assertIncludes(markup, "No matching roles");
    assertTruthy(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*Reset filters/.test(markup), "empty state needs a reset button");
  });

  await run("FEAT-025", "Job card renders core listing details", () => {
    const jobCardText = stripHtml(jobCardMarkup);
    // A card shows the attribution when it differs from the source, never both.
    assertNotIncludes(jobCardText, "Audit Source");
    [
      "Audit Attribution",
      "Intune Endpoint Engineer",
      "Card Company",
      "Hybrid",
      "Seattle, WA",
      "Endpoint Engineering",
      "Senior",
      "Full-time"
    ].forEach((text) => assertIncludes(jobCardText, text));
  });

  await run("FEAT-026", "Salary pill renders accessible salary label", () => {
    assertIncludes(jobCardMarkup, "salary-pill");
    assertIncludes(jobCardMarkup, "Salary $120k-$150k");
    assertIncludes(jobCardMarkup, ">$120k-$150k</span>", "the currency symbol appears once");
    assertNotIncludes(jobCardMarkup, "salary-currency");
  });

  await run("FEAT-028", "Match reasons render on the job page", () => {
    const job = feed.jobs.find((candidate) => candidate.matchReasons.length > 3);
    assertTruthy(job, "feed needs a job with several match reasons");
    if (!job) return;
    const markup = stripHtml(renderToStaticMarkup(createElement(JobContextCards, { job })));
    job.matchReasons.forEach((reason) => assertIncludes(markup, stripHtml(renderToStaticMarkup(createElement("span", null, reason)))));
  });

  await run("FEAT-029", "Tool tags render on job cards", () => {
    assertIncludes(jobCardMarkup, "Tool: Autopilot");
    assertNotIncludes(jobCardMarkup, "Platform: Windows");
    assertNotIncludes(jobCardMarkup, "More description");
    const chipMarkup = renderToStaticMarkup(createElement(ToolChips, { platforms: ["Windows"], tools: ["Autopilot"] }));
    const technologyList = chipMarkup.match(/<ul\b[^>]*aria-label="Matched tools and platforms"[^>]*>([\s\S]*?)<\/ul>/)?.[1];
    assertTruthy(technologyList, "technologies need a named native list");
    assertTruthy(/<li\b[^>]*aria-label="Platform: Windows"/.test(technologyList ?? ""), "platform needs a list item");
    assertTruthy(/<li\b[^>]*aria-label="Tool: Autopilot"/.test(technologyList ?? ""), "tool needs a list item");

    const sourceJob = feed.jobs[0];
    assertTruthy(sourceJob, "feed needs a source-link fixture");
    if (!sourceJob) return;
    const unsafeSourceMarkup = renderToStaticMarkup(
      createElement(JobContextCards, {
        job: { ...sourceJob, sourceUrl: "javascript:alert(1)" }
      })
    );
    assertNotIncludes(unsafeSourceMarkup, "View source listing");
    assertNotIncludes(unsafeSourceMarkup, 'href="javascript:');

    const normalizedSourceMarkup = renderToStaticMarkup(
      createElement(JobContextCards, {
        job: { ...sourceJob, sourceUrl: "https://EXAMPLE.com:443/jobs" }
      })
    );
    assertIncludes(normalizedSourceMarkup, 'href="https://example.com/jobs"');
    assertNotIncludes(normalizedSourceMarkup, "EXAMPLE.com:443");

    const groupedChipsMarkup = renderToStaticMarkup(
      createElement(ToolChips, {
        platforms: ["Windows"],
        tools: ["Intune", "Kandji"],
        variant: "grouped"
      })
    );
    assertIncludes(groupedChipsMarkup, "<h4>Platforms</h4>");
    assertIncludes(groupedChipsMarkup, "<h4>Tools</h4>");
    assertIncludes(groupedChipsMarkup, "Kandji/Iru");
    assertNotIncludes(groupedChipsMarkup, "<h3>");
  });

  await run("QA-022", "Facet counts and technology overflow use grammatical labels", () => {
    const workplaceMarkup = renderToStaticMarkup(
      createElement(WorkplaceFilters, {
        dispatch: () => undefined,
        workplace: "Any",
        workplaceCounts: { Any: 1, Remote: 0, Hybrid: 0, "On-site": 0 }
      })
    );
    assertIncludes(workplaceMarkup, 'aria-label="1 role"');
    assertNotIncludes(workplaceMarkup, 'aria-label="1 roles"');

    const overflowMarkup = renderToStaticMarkup(
      createElement(ToolChips, {
        platforms: ["Windows"],
        tools: ["Intune"],
        limit: 1
      })
    );
    assertIncludes(overflowMarkup, "1 additional technology; open job details to view");
    assertNotIncludes(overflowMarkup, "1 additional technologies");
  });

  await run("FEAT-077", "Technology chips stay compact and disclose overflow", () => {
    const platforms = ["Windows", "macOS"] as const;
    const tools = ["Intune", "Jamf", "Kandji", "Autopilot", "SCCM", "Tanium", "NinjaOne", "Defender"] as const;
    const markup = renderToStaticMarkup(
      createElement(ToolChips, {
        platforms,
        tools
      })
    );
    const hiddenCount = platforms.length + tools.length - 8;
    assertIncludes(markup, `+${hiddenCount} more`);
    assertIncludes(
      markup,
      `${hiddenCount} additional ${hiddenCount === 1 ? "technology" : "technologies"}`
    );
  });

  await run("FEAT-079", "Map fallback exposes one busy loading status", () => {
    const markup = renderToStaticMarkup(createElement(JobMapCanvasLoading));
    assertIncludes(markup, 'aria-busy="true"');
    assertIncludes(markup, 'aria-live="polite"');
    assertIncludes(markup, "Loading map");
    assertIncludes(markup, "beautiful-loading-state--orbit");
    // Native output elements expose status semantics without a redundant role.
    assertEqual((markup.match(/<output\b/g) ?? []).length, 1);
    assertEqual((markup.match(/role="status"/g) ?? []).length, 0);
    assertIncludes(
      renderToStaticMarkup(<JobMap map={{ status: "ready", jobs: [] }} onExpandedChange={() => undefined} />),
      markup,
      "expanded map before its canvas loads"
    );
    assertIncludes(sources.jobBoardPrimitivesCss, "color: var(--white-60)");
    assertIncludes(sources.jobBoardPrimitivesCss, "@supports ((-webkit-background-clip: text) or (background-clip: text))");
    assertIncludes(sources.jobBoardPrimitivesCss, "-webkit-background-clip: text");
  });

  await run("FEAT-035", "Toggle buttons emit explicit pressed state", () => {
    const active = renderToStaticMarkup(
      <ToggleButton activeClassName="active" inactiveClassName="inactive" isActive={true} onClick={() => undefined}>
        Filter
      </ToggleButton>
    );
    const inactive = renderToStaticMarkup(
      <ToggleButton activeClassName="active" inactiveClassName="inactive" isActive={false} onClick={() => undefined}>
        Filter
      </ToggleButton>
    );
    assertIncludes(active, 'aria-pressed="true"');
    assertIncludes(inactive, 'aria-pressed="false"');
    assertIncludes(active, 'type="button"');
  });
}
