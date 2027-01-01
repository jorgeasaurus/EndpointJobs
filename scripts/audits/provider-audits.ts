import {
  getExpandedDescriptionParagraphs
} from "../../src/lib/jobs";
import { defaultProviderIds, providerAdapters, providerUrl, selectProviders, type ProviderId } from "../job-refresh/registry";
import {
  defaultCompanyJobQueries,
  defaultEndpointSearchQueries,
  monitoredCompanyNames,
  powerShellSysadminTitleFilters
} from "../job-refresh/search-config";
import {
  formatProviderError,
  normalizeSearchText
} from "../job-refresh/shared";
import { curatedJobProvider } from "../job-refresh/providers/curated-jobs";
import { limitFeedJobs } from "../job-refresh/job-selection";
import { aiDevBoardProvider } from "../job-refresh/providers/aidevboard";
import { atsBoardProviders } from "../job-refresh/providers/ats-boards";
import { companyAtsProviders } from "../job-refresh/providers/company-ats";
import { publicJobBoardProviders } from "../job-refresh/providers/public-job-boards";
import { rapidApiDailyJobsProvider } from "../job-refresh/providers/rapidapi-daily-jobs";
import { rapidApiLinkedInProvider } from "../job-refresh/providers/rapidapi-linkedin";
import { serpApiProvider } from "../job-refresh/providers/serpapi";
import { techmapRssProvider } from "../job-refresh/providers/techmap-rss";
import { theirStackProvider } from "../job-refresh/providers/theirstack";
import { getWorkdaySites } from "../job-refresh/providers/workday-sites";
import { oracleHcmProvider } from "../job-refresh/providers/oracle-hcm";

import {
  assertArrayIncludes,
  assertEqual,
  assertIncludes,
  assertNotIncludes,
  assertTruthy,
  assertIds,
  daysAgo,
  fixedAuditNow,
  makeJob,
  type AuditContext
} from "./shared";
import { greenhousePosting, runProvider, runRefresh } from "./refresh-run";
import { publishSerpApiJob } from "./serpapi-job";

const registeredIds = providerAdapters.map(({ id }) => id);

/** The URLs a provider requests when every request fails. */
async function requestedUrls(id: ProviderId, env: Record<string, string | undefined> = {}) {
  const provider = providerAdapters.find((adapter) => adapter.id === id);
  if (!provider) throw new Error(`${id} is not registered`);
  const { requests } = await runProvider(provider, { env, respond: () => undefined });
  return requests.map(({ url }) => url).join("\n");
}

/** What RapidAPI Daily asks for when only `env` is configured and every search comes back empty. */
async function dailyRequests(env: Record<string, string>) {
  const settings = Object.keys(process.env).filter((name) => name.startsWith("JOB_RAPIDAPI_"));
  const { requests } = await runProvider(rapidApiDailyJobsProvider, {
    env: {
      ...Object.fromEntries(settings.map((name) => [name, undefined])),
      RAPIDAPI_DAILY_JOBS_KEY: "audit",
      JOB_RAPIDAPI_REQUEST_DELAY_MS: "0",
      ...env
    },
    respond: () => ({ result: [] })
  });
  return requests.map(({ url }) => new URL(url).searchParams);
}

function errorOf(action: () => unknown) {
  try {
    action();
    return undefined;
  } catch (error) {
    return formatProviderError(error);
  }
}

export async function auditProviders({ run, sources }: AuditContext) {
  await run("FEAT-037", "Refresh workflow runs on schedule and manual dispatch", () => {
    assertIncludes(sources.workflow, 'cron: "17 11 * * *"');
    assertIncludes(sources.workflow, "workflow_dispatch");
    assertIncludes(sources.workflow, "npm run jobs:refresh");
    assertIncludes(sources.workflow, "TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_AI_APIKEY }}");
    assertIncludes(sources.workflow, "JOB_JEV_MODEL: jev-latest");
    assertIncludes(sources.workflow, 'JOB_JEV_MIN_CONFIDENCE: "0.8"');
    assertIncludes(sources.workflow, 'JOB_JEV_MAX_REQUESTS: "50"');
    assertIncludes(sources.workflow, 'JOB_JEV_MAX_RETRIES: "0"');
    assertIncludes(sources.workflow, "npm run build");
    assertIncludes(sources.workflow, "git rebase FETCH_HEAD");
  });

  await run("FEAT-038", "Provider list and URL overrides are configurable", () => {
    const selectedIds = (env: Record<string, string>) => selectProviders(env).map(({ id }) => id).join(",");
    assertEqual(selectedIds({}), defaultProviderIds.join(","));
    assertEqual(selectedIds({ JOB_PROVIDERS: "Remote-OK, lever,remote_ok", JOB_PROVIDER: "muse" }), "remoteok,lever");
    assertEqual(selectedIds({ JOB_PROVIDER: "muse" }), "muse");
    assertEqual(errorOf(() => selectProviders({ JOB_PROVIDERS: "nope" })), "Unsupported JOB_PROVIDERS entry: nope");

    for (const provider of providerAdapters) {
      const env = { [`JOB_${provider.id.toUpperCase()}_API_URL`]: "https://override.test" };
      assertEqual(providerUrl(provider, env, false), "https://override.test", `${provider.id} URL override`);
      assertEqual(providerUrl(provider, {}, true), provider.defaultUrl, `${provider.id} default URL`);

      const legacyUrl = providerUrl(provider, { JOB_API_URL: "https://legacy.test" }, true);
      const usesLegacyUrl = legacyUrl === "https://legacy.test";
      assertEqual(usesLegacyUrl, provider.id === "remoteok", "legacy JOB_API_URL fallback must be Remote OK-only");
    }
    const [remoteOk] = selectProviders({ JOB_PROVIDERS: "remoteok" });
    assertEqual(
      remoteOk && providerUrl(remoteOk, { JOB_API_URL: "https://legacy.test" }, false),
      remoteOk?.defaultUrl,
      "JOB_API_URL applies only when Remote OK runs alone"
    );
    assertIncludes(sources.readme, "JOB_PROVIDERS=");
    assertIncludes(sources.readme, "Override individual URLs");
  });

  await run("FEAT-039", "Public job-board providers are wired", () => {
    const publicBoards = ["remoteok", "remotive", "arbeitnow", "jobicy", "muse", "adzuna"] as const;
    assertArrayIncludes(publicJobBoardProviders.map(({ id }) => id), publicBoards);
    assertArrayIncludes(registeredIds, publicBoards);
  });

  await run("FEAT-040", "Direct ATS board providers are wired", () => {
    const atsBoards = ["greenhouse", "lever", "ashby", "workable"] as const;
    assertArrayIncludes(atsBoardProviders.map(({ id }) => id), atsBoards);
    assertArrayIncludes(defaultProviderIds, atsBoards);
  });

  await run("FEAT-041", "Targeted company ATS providers are wired", () => {
    assertArrayIncludes(companyAtsProviders.map(({ id }) => id), ["amazon", "jibe", "activate", "workday"]);
    assertArrayIncludes(defaultProviderIds, ["amazon", "jibe", "activate", "workday", "oraclehcm"]);
    assertIncludes(sources.workflow, ",oraclehcm,");
  });

  await run("FEAT-042", "Optional API providers are key-gated and non-fatal", async () => {
    const optionalProviders = [
      [techmapRssProvider, "JOB_TECHMAP_RSS_FEEDS"],
      [theirStackProvider, "THEIRSTACK_API_KEY"],
      [serpApiProvider, "SERPAPI_API_KEY"],
      [rapidApiDailyJobsProvider, "RAPIDAPI_DAILY_JOBS_KEY"],
      [rapidApiLinkedInProvider, "RAPIDAPI_LINKEDIN_JOBS_KEY"]
    ] as const;
    for (const [provider, key] of optionalProviders) {
      const { error, requests } = await runProvider(provider, { env: { [key]: undefined }, respond: () => ({}) });
      assertIncludes(error ?? "", key, `${provider.id} without its key`);
      assertEqual(requests.length, 0, `${provider.id} must not send a request without its key`);
    }
    const optionalIds = [...optionalProviders.map(([provider]) => provider.id), aiDevBoardProvider.id];
    assertArrayIncludes(registeredIds, optionalIds);
    assertEqual(defaultProviderIds.filter((id) => optionalIds.some((optional) => optional === id)).length, 0);

    const partialRefresh = await runRefresh({
      env: {
        JOB_PROVIDERS: "theirstack,greenhouse",
        JOB_GREENHOUSE_BOARDS: "audit",
        JOB_GREENHOUSE_API_URL: "https://boards.test"
      },
      responses: { "https://boards.test": { jobs: [greenhousePosting(1, "Endpoint Engineer", 1)] } }
    });
    assertIncludes(partialRefresh.log, "Skipping theirstack: THEIRSTACK_API_KEY is required");
    assertEqual(partialRefresh.feed.jobs.length, 1, "one failed provider must not empty the feed");
    assertEqual(formatProviderError(new Error("provider failed")), "provider failed");
    assertEqual(formatProviderError(Object.assign(new Error("  "), { name: "ProviderQuotaError" })), "ProviderQuotaError");
    assertEqual(formatProviderError({ message: "quota exceeded", code: 429 }), "quota exceeded");
    assertEqual(formatProviderError({ code: 429, title: "Too Many Requests" }), "{\"code\":429,\"title\":\"Too Many Requests\"}");

    const florenceOnsiteJob = await publishSerpApiJob(
      {
        job_id: "gohpt-florence-ky-senior-windows-endpoint-engineer",
        title: "Senior Windows Endpoint Engineer – MECM/SCCM & Test Lab",
        company_name: "GoHPT",
        location: "Florence, KY",
        description: [
          "We are seeking an experienced Senior Windows Endpoint Engineer to support enterprise Windows endpoint testing, validation, and MECM/SCCM test lab operations.",
          "This position requires full-time onsite support in Florence, KY. This is not a remote or hybrid position.",
          "Ability to Commute: Florence, KY 41042 (Required)",
          "Work Location: In person"
        ].join("\n\n"),
        extensions: ["Work from home", "Full-time"],
        detected_extensions: {
          work_from_home: true,
          schedule_type: "Full-time"
        },
        apply_options: [{ link: "https://www.indeed.com/viewjob?jk=27de25e3f30f2c6f" }]
      },
      "endpoint engineer",
      fixedAuditNow
    );
    assertEqual(florenceOnsiteJob?.workplace, "On-site", "SerpAPI work_from_home must not beat explicit onsite text");

    const serpApiJob = await publishSerpApiJob(
      {
        job_id: "serpapi-line-break-audit",
        title: "Endpoint Engineer",
        company_name: "Audit Company",
        location: "Remote",
        description: `${"Endpoint engineering overview for a global Windows environment. ".repeat(8)}\\n\\nResponsibilities\\n\\n${"Manage Intune and Windows endpoints across the enterprise. ".repeat(10)}\\n\\nQualifications\\n\\n${"Deep endpoint engineering and PowerShell automation experience. ".repeat(10)}`,
        apply_options: [{ link: "https://example.com/jobs/serpapi-line-break-audit" }]
      },
      "endpoint engineer",
      fixedAuditNow
    );
    assertIncludes(serpApiJob?.description ?? "", "\n\n", "SerpAPI literal line breaks were flattened");
    assertNotIncludes(serpApiJob?.description ?? "", "\\n", "SerpAPI literal line-break markers remained visible");
    assertTruthy(
      serpApiJob && getExpandedDescriptionParagraphs(serpApiJob).length > 1,
      "SerpAPI description did not render as multiple paragraphs"
    );

    const flattenedDescription = [
      "Endpoint engineering overview for a global environment. ".repeat(8),
      "Manage Intune and Windows endpoints across the enterprise.",
      " Coordinate endpoint delivery with infrastructure and security teams. ".repeat(6),
      "Automate endpoint operations with PowerShell.",
      " Equal opportunity employer."
    ].join("");
    const flattenedSerpApiJob = await publishSerpApiJob(
      {
        job_id: "serpapi-highlight-audit",
        title: "Endpoint Engineer",
        company_name: "Audit Company",
        location: "Remote",
        description: flattenedDescription,
        job_highlights: [{
          title: "Responsibilities",
          items: [
            "Manage Intune and Windows endpoints across the enterprise.",
            "Automate endpoint operations with PowerShell."
          ]
        }],
        apply_options: [{ link: "https://example.com/jobs/serpapi-highlight-audit" }]
      },
      "endpoint engineer",
      fixedAuditNow
    );
    assertTruthy(
      flattenedSerpApiJob && getExpandedDescriptionParagraphs(flattenedSerpApiJob).length > 1,
      "SerpAPI job highlights did not restore flattened description structure"
    );
    assertEqual(
      normalizeSearchText(flattenedSerpApiJob?.description ?? ""),
      normalizeSearchText(flattenedDescription),
      "SerpAPI highlight formatting changed description content"
    );

    const repeatedHighlightText = "Manage Intune endpoints. ".repeat(25);
    const ambiguousSerpApiJob = await publishSerpApiJob(
      {
        job_id: "serpapi-ambiguous-highlight-audit",
        title: "Endpoint Engineer",
        company_name: "Audit Company",
        location: "Remote",
        description: repeatedHighlightText,
        job_highlights: [{ title: "Responsibilities", items: ["Manage Intune endpoints."] }],
        apply_options: [{ link: "https://example.com/jobs/serpapi-ambiguous-highlight-audit" }]
      },
      "endpoint engineer",
      fixedAuditNow
    );
    assertNotIncludes(
      ambiguousSerpApiJob?.description ?? "",
      "\n",
      "ambiguous SerpAPI highlights should not rewrite description structure"
    );

    for (const [jobHighlights, label] of [
      [{}, "non-array highlights"],
      [[null], "null highlight section"],
      [{ items: [null] }, "non-string highlight item"],
      [{ items: "Manage Intune endpoints." }, "non-array highlight items"]
    ] as const) {
      const malformedHighlightJob = await publishSerpApiJob(
        {
          job_id: `serpapi-malformed-highlight-${label}`,
          title: "Endpoint Engineer",
          company_name: "Audit Company",
          location: "Remote",
          description: repeatedHighlightText,
          job_highlights: jobHighlights,
          apply_options: [{ link: "https://example.com/jobs/serpapi-malformed-highlight-audit" }]
        },
        "endpoint engineer",
        fixedAuditNow
      );
      assertEqual(
        malformedHighlightJob?.description,
        ambiguousSerpApiJob?.description,
        `${label} should preserve the original SerpAPI description`
      );
    }
  });

  await run("FEAT-043", "Curated jobs reserve slots and normalize reviewed listings", async () => {
    assertEqual(curatedJobProvider.reserveFeedSlots, true);
    const olderCuratedJob = makeJob({ id: "curated", postedAt: daysAgo(30) });
    const newerJobs = [1, 2, 3].map((age) => makeJob({ id: `newer-${age}`, postedAt: daysAgo(age) }));
    assertIds(limitFeedJobs([...newerJobs, olderCuratedJob], 2, new Set(["curated"])), ["newer-1", "curated"]);
    const reviewed = "Software Packaging Engineer";
    const live = "Director, IT";
    const published = async (respond: () => Response) =>
      (await runProvider(curatedJobProvider, { fetchedAt: fixedAuditNow, respond })).jobs.map(({ title }) => title);
    const page = `<h1>${reviewed}</h1><p>NinjaOne</p><h1>${live}</h1><p>Life360, endpoint management</p>`;
    assertEqual((await published(() => new Response(page))).toSorted().join("; "), `${live}; ${reviewed}`);
    assertEqual((await published(() => new Response(`${page} This job is no longer available`))).length, 0);
    assertEqual((await published(() => new Response(`${reviewed} at another employer`))).length, 0);
    assertEqual((await published(() => new Response(page, { status: 404 }))).length, 0);
    assertEqual((await published(() => new Response(page, { status: 410 }))).length, 0);
    const unconfirmed = await published(() => new Response(page, { status: 503 }));
    assertTruthy(unconfirmed.includes(reviewed), "a reviewed listing survives an unanswered check");
    assertEqual(unconfirmed.includes(live), false, "a live listing needs its source to confirm it");
  });

  await run("FEAT-058", "Expanded direct ATS sources are configured", async () => {
    const greenhouse = await requestedUrls("greenhouse", { JOB_GREENHOUSE_BOARDS: undefined });
    for (const board of [
      "archer56", "drweng", "obsidiansecurity", "later", "snorkelai", "rocketlab", "astranis", "riotgames",
      "thetradedesk", "smartsheet", "gusto", "carta", "pagerduty", "point72", "hellofresh", "sumup",
      "spacex", "gitlab", "coinbase", "canonical", "pinterest", "block", "roblox"
    ]) {
      assertIncludes(greenhouse, `/${board}/`, `default Greenhouse board ${board}`);
    }
    const ashby = await requestedUrls("ashby", { JOB_ASHBY_BOARDS: undefined });
    for (const board of [
      "applied", "radiant-industries", "langchain", "lambda", "cognition", "cylake-inc", "ent-security",
      "protege", "temporal", "1password"
    ]) {
      assertTruthy(ashby.split(/[/?\s]/).includes(board), `default Ashby board ${board}`);
    }
    const workdaySites = getWorkdaySites();
    for (const [company, hostname, tenant, site, queries] of [
      ["SC Johnson", "scj.wd5.myworkdayjobs.com", "scj", "External_Career_Site", ["Endpoint"]],
      ["U.S. Bank", "usbank.wd1.myworkdayjobs.com", "usbank", "US_Bank_Careers", ["Intune"]],
      ["IFF", "iff.wd5.myworkdayjobs.com", "iff", "iff_careers", ["Endpoint"]],
      ["Greenberg Traurig", "gtlaw.wd1.myworkdayjobs.com", "gtlaw", "GTLAW", ["Endpoint"]],
      ["Morgan Stanley", "ms.wd5.myworkdayjobs.com", "ms", "External", ["Windows Infrastructure", "Endpoint"]],
      ["Tempus AI", "tempus.wd5.myworkdayjobs.com", "tempus", "Tempus_Careers", ["Endpoint"]]
    ] as const) {
      const configured = workdaySites.find((entry) => entry.name === company);
      assertEqual(configured?.url, `https://${hostname}/wday/cxs/${tenant}/${site}/jobs`, `discovered Workday site ${company}`);
      assertEqual(configured?.details, "required", `${company} requires employer details`);
      assertArrayIncludes(configured?.queries ?? [], queries);
    }
    assertEqual(oracleHcmProvider.defaultUrl, "https://fa-etum-saasfaprod1.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest");
    assertIncludes(await requestedUrls("oraclehcm"), "floridablue", "discovered Oracle HCM employer");
    assertArrayIncludes(workdaySites.map(({ name }) => name), [
      "Booz Allen", "HP", "NVIDIA", "Adobe", "F5", "Allstate", "Gartner", "Nordic Consulting", "SHI", "Circle", "Jabil",
      "Chatham Financial", "Austal USA", "MBDA Italy", "Velera", "Pacific Life", "General Motors", "GEICO"
    ]);
    assertIncludes(sources.readme, "SpaceX", "README source documentation");
    assertIncludes(sources.readme, "GitLab", "README expanded source documentation");
    assertIncludes(
      sources.workflow,
      "us,ch,it,es,fr,de,br,mx,gb,ca,nl,au,pl,be,at,nz,za,sg,in",
      "scheduled Adzuna expanded international coverage"
    );
    assertIncludes(sources.workflow, "JOB_ADZUNA_CA_QUERIES:", "scheduled Adzuna Canada queries");
    assertIncludes(sources.workflow, "JOB_ADZUNA_NL_QUERIES:", "scheduled Adzuna Netherlands queries");
    assertIncludes(sources.workflow, "JOB_ADZUNA_AU_QUERIES:", "scheduled Adzuna Australia queries");
    assertIncludes(sources.workflow, "JOB_ADZUNA_PL_QUERIES:", "scheduled Adzuna Poland queries");
    assertIncludes(sources.workflow, "JOB_ADZUNA_SG_QUERIES:", "scheduled Adzuna Singapore queries");
    assertIncludes(sources.workflow, "JOB_ADZUNA_IN_QUERIES:", "scheduled Adzuna India queries");
    assertNotIncludes(sources.workflow, "JOB_ADZUNA_GB_WHERE:", "Adzuna UK searches cover the full UK");
    assertIncludes(
      sources.workflow,
      "US,CH,IT,ES,FR,DE,GB,CA,NL,AU,PL,DK,SE,FI,NO,BE,IE,AT,PT,NZ,ZA,BR,AR,CL,CO,PE,MX,GT,BZ,SV,HN,NI,CR,PA,EC,UY,PY,BO,DO,JM,PR,SG,IN",
      "scheduled TheirStack expanded global coverage"
    );
    assertIncludes(
      sources.workflow,
      "us,ch,it,es,fr,de,gb,ca,nl,au,pl,dk,se,fi,no,be,ie,at,pt,nz,za,br,ar,cl,co,pe,mx,cr,sg,in",
      "scheduled RapidAPI Daily expanded coverage"
    );
    assertIncludes(sources.workflow, '"Mexico" OR "Guatemala"', "scheduled LinkedIn Mexico coverage");
    assertIncludes(sources.workflow, '"Central America" OR "Caribbean"', "scheduled LinkedIn Caribbean coverage");
    assertIncludes(sources.workflow, '"Germany" OR "Remote"', "scheduled LinkedIn US/EU batch keeps Remote");
    const linkedInPrimaryLocationFilter = sources.workflow.match(
      /^[ \t]*JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER:\s*(.+)$/m
    )?.[1];
    assertTruthy(linkedInPrimaryLocationFilter, "scheduled LinkedIn primary location filter is set");
    assertNotIncludes(
      linkedInPrimaryLocationFilter ?? "",
      '"Spain"',
      "Spain is not in the primary LinkedIn US/EU OR"
    );
    assertNotIncludes(
      linkedInPrimaryLocationFilter ?? "",
      '"España"',
      "España is not in the primary LinkedIn US/EU OR"
    );
    assertNotIncludes(
      linkedInPrimaryLocationFilter ?? "",
      '"Singapore"',
      "Singapore is not in the primary LinkedIn US/EU OR"
    );
    assertNotIncludes(
      linkedInPrimaryLocationFilter ?? "",
      '"India"',
      "India is not in the primary LinkedIn US/EU OR"
    );
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER", "LinkedIn Spain batch is separate");
    assertIncludes(sources.workflow, '"Spain" OR "España"', "scheduled LinkedIn Spain batch covers Spain");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER", "LinkedIn LATAM batch is separate");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER", "LinkedIn Singapore batch is separate");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER", "LinkedIn India batch is separate");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER", "LinkedIn growth batch is separate");
    const theirStack = await runProvider(theirStackProvider, {
      env: { THEIRSTACK_API_KEY: "audit", JOB_THEIRSTACK_COUNTRY_CODES: "US,BR", JOB_THEIRSTACK_COMPANY_NAMES: " " },
      respond: () => ({ data: [] })
    });
    const mixesMarkets = theirStack.requests.some(({ body }) => body.includes('"US"') && body.includes('"BR"'));
    assertEqual(mixesMarkets, false, "TheirStack splits US/EU from LATAM");
    const daily = await dailyRequests({ JOB_RAPIDAPI_COUNTRY_CODES: "us,br" });
    const [usRequests, brRequests] = ["us", "br"].map((country) =>
      daily.filter((params) => params.get("countryCode") === country));
    assertEqual(usRequests?.[0]?.get("hasSalary"), "true", "RapidAPI Daily uses the shared US/EU country set");
    assertEqual(brRequests?.[0]?.get("hasSalary"), "false", "RapidAPI Daily does not require LATAM salary");
    assertEqual(
      (await dailyRequests({ JOB_RAPIDAPI_COUNTRY_CODES: "us,br,mx", JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET: "62" })).length,
      2,
      "RapidAPI Daily spreads its monthly request budget over daily runs"
    );
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_MAX_PAGES: "1"', "US/EU RapidAPI Daily salary feeds stay on one page");
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_LATAM_MAX_PAGES: "2"', "Secondary RapidAPI Daily markets paginate within the 80-request cap");
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_SPAIN_MAX_PAGES: "5"', "Spain RapidAPI Daily paginates further under Pro");
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET: "2700"', "RapidAPI Daily leaves Pro headroom");
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN: "80"', "RapidAPI Daily caps each refresh");
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_REQUEST_DELAY_MS: "650"', "RapidAPI Daily stays under 2 req/sec");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_LATAM_QUERIES: intune,jamf,mdm,uem,endpoint", "LATAM RapidAPI Daily uses a title OR");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_SPAIN_QUERIES: intune,jamf,mdm,uem,endpoint", "Spain RapidAPI Daily uses a title OR");
    assertIncludes(sources.workflow, "JOB_RAPIDAPI_QUERY_PARAM: title", "RapidAPI Daily searches the documented title field");
    assertIncludes(sources.workflow, 'JOB_RAPIDAPI_LOOKBACK_DAYS: "30"', "RapidAPI Daily searches a 30-day window");
    assertEqual(
      brRequests?.[0]?.get("title"),
      "intune,jamf,mdm,uem,endpoint",
      "RapidAPI Daily defaults to the title search field"
    );
    assertEqual(brRequests?.length, 1, "RapidAPI Daily joins title terms into one request");
    assertEqual(
      daily.every((params) => params.has("dateCreatedMin")),
      true,
      "RapidAPI Daily sets an explicit lookback window"
    );
    assertIncludes(sources.readme, "3,000 requests / month", "README documents RapidAPI Daily Pro quota");
    assertIncludes(sources.readme, "title=intune,jamf,mdm,uem,endpoint", "README documents the RapidAPI Daily title OR");
    assertIncludes(sources.readme, "do not multiply the request budget", "README says title terms stay one request");
    const linkedInMarkets = ["", "SPAIN_", "LATAM_", "SINGAPORE_", "INDIA_", "GROWTH_"];
    const linkedIn = await runProvider(rapidApiLinkedInProvider, {
      env: {
        RAPIDAPI_LINKEDIN_JOBS_KEY: "audit",
        ...Object.fromEntries(
          linkedInMarkets.map((market) => [`JOB_RAPIDAPI_LINKEDIN_${market}LOCATION_FILTER`, `market-${market}`])
        )
      },
      respond: () => []
    });
    for (const market of linkedInMarkets) {
      const batches = linkedIn.requests.filter(({ url }) =>
        [...new URL(url).searchParams.values()].includes(`market-${market}`));
      assertTruthy(batches.length > 0, `LinkedIn ${market || "primary"} locations are searched as their own batch`);
    }
    assertIncludes(sources.readme, "dedicated Spain (`es`) batch");
    assertIncludes(sources.readme, "dedicated Singapore (`sg`) batch");
    assertIncludes(sources.readme, "dedicated India (`in`) batch");
    assertIncludes(sources.readme, "Spain is no longer in the primary LinkedIn US/EU/Remote OR");
    assertIncludes(sources.readme, "Spain and LATAM/Caribbean omit the salary requirement");
    assertIncludes(sources.readme, "Spain, South America, Mexico, Central America, and the Caribbean are not added to SerpAPI");
    assertIncludes(sources.readme, "Adzuna still only has Brazil (`br`) and Mexico (`mx`)");
    assertIncludes(sources.readme, "Caribbean countries are now queried");
    assertIncludes(sources.workflow, "JOB_SERPAPI_COUNTRIES: us,gb,ca", "SerpAPI quota covers US, UK, and Canada");
    assertNotIncludes(sources.workflow, "JOB_SERPAPI_AU_", "SerpAPI rejects gl=au, so no Australia searches are scheduled");
  });

  await run("FEAT-067", "Provider adapter contract is shared by refresh orchestration", () => {
    assertEqual(new Set(registeredIds).size, registeredIds.length, "provider ids are unique");
    assertArrayIncludes(registeredIds, defaultProviderIds);
    assertArrayIncludes(registeredIds, [
      "smartrecruiters",
      "recruitee",
      "usajobs",
      "himalayas",
      "fourdayweek",
      "oraclehcm",
      "curated"
    ]);
    for (const { displayName, defaultUrl } of providerAdapters) {
      assertTruthy(displayName);
      assertEqual(new URL(defaultUrl).protocol, "https:");
    }
  });

  await run("FEAT-068", "Endpoint search defaults include role and company expansion", async () => {
    assertArrayIncludes(defaultEndpointSearchQueries, [
      "endpoint engineer",
      "client platform engineer",
      "powershell systems administrator",
      "powershell sysadmin",
      "intune engineer",
      "jamf engineer",
      "endpoint spezialist",
      "intune spezialist",
      "it arbeitsplatz",
      "ingeniero intune",
      "ingeniero mdm",
      "ingeniero endpoint",
      "tecnico intune",
      "especialista intune"
    ]);
    assertArrayIncludes(defaultEndpointSearchQueries, [
      "powershell systems administrator",
      "powershell sysadmin"
    ]);
    assertArrayIncludes(powerShellSysadminTitleFilters, [
      "PowerShell Systems Administrator",
      "PowerShell Sysadmin"
    ]);
    assertArrayIncludes(monitoredCompanyNames, ["Kandji", "CrowdStrike", "Microsoft"]);
    assertArrayIncludes(defaultCompanyJobQueries, [
      "Kandji endpoint engineer",
      "CrowdStrike endpoint engineer"
    ]);
    const linkedIn = await runProvider(rapidApiLinkedInProvider, {
      env: { RAPIDAPI_LINKEDIN_JOBS_KEY: "audit" },
      respond: () => []
    });
    const linkedInSearches = linkedIn.requests.map(({ url }) => decodeURIComponent(url).replaceAll("+", " ")).join("\n");
    powerShellSysadminTitleFilters.forEach((title) => assertIncludes(linkedInSearches, title, "LinkedIn title filters"));
    assertIncludes(sources.workflow, "JOB_SERPAPI_COUNTRIES: us,gb,ca");
    const serpApiGbQueries = sources.workflow.match(/JOB_SERPAPI_GB_QUERIES:\s*([^\n]+)/)?.[1];
    const serpApiGbLocations = sources.workflow.match(/JOB_SERPAPI_GB_LOCATIONS:\s*([^\n]+)/)?.[1];
    const serpApiCaQueries = sources.workflow.match(/JOB_SERPAPI_CA_QUERIES:\s*([^\n]+)/)?.[1];
    const serpApiCaLocations = sources.workflow.match(/JOB_SERPAPI_CA_LOCATIONS:\s*([^\n]+)/)?.[1];
    assertEqual(new Set([...defaultEndpointSearchQueries, ...defaultCompanyJobQueries]).size, 71);
    assertEqual(serpApiGbQueries, "endpoint engineer,intune engineer");
    assertEqual(serpApiGbLocations, "United Kingdom");
    assertEqual(serpApiCaQueries, "endpoint engineer,intune engineer");
    assertEqual(serpApiCaLocations, "Canada");
    assertIncludes(sources.workflow, 'JOB_SERPAPI_US_QUERY_LIMIT: "24"');
    assertIncludes(sources.workflow, "JOB_SERPAPI_ROTATION_INDEX: ${{ github.run_number }}");
    assertIncludes(sources.workflow, 'JOB_SERPAPI_MAX_SEARCHES_PER_RUN: "28"');
    assertIncludes(sources.workflow, 'JOB_SERPAPI_MONTHLY_RESERVE: "100"');
    assertIncludes(sources.workflow, 'JOB_SERPAPI_QUOTA_PREFLIGHT: "true"');
  });
}
