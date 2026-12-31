import {
  getExpandedDescriptionParagraphs
} from "../../src/lib/jobs";
import {
  defaultCompanyJobQueries,
  defaultEndpointSearchQueries,
  monitoredCompanyNames,
  powerShellSysadminSearchQueries,
  powerShellSysadminTitleFilters
} from "../job-refresh/search-config";
import {
  formatProviderError,
  normalizeSearchText
} from "../job-refresh/shared";
import {
  classifyCuratedHttpStatus,
  evaluateCuratedAvailability
} from "../job-refresh/providers/curated-jobs";
import { normalizeSerpApiGoogleJob } from "../job-refresh/providers/serpapi";
import { defaultWorkdaySites } from "../job-refresh/providers/workday-sites";
import { oracleHcmProvider } from "../job-refresh/providers/oracle-hcm";

import {
  assertArrayIncludes,
  assertEqual,
  assertIncludes,
  assertNotIncludes,
  assertTruthy,
  fixedAuditNow,
  type AuditContext
} from "./shared";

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
    assertIncludes(sources.refresh, "process.env.JOB_PROVIDERS");
    assertIncludes(sources.refresh, "process.env.JOB_PROVIDER");
    assertIncludes(sources.refresh, "JOB_${provider.toUpperCase()}_API_URL");
    assertIncludes(sources.refresh, 'provider === "remoteok"', "legacy JOB_API_URL fallback must be Remote OK-only");
    assertIncludes(sources.readme, "JOB_PROVIDERS=");
    assertIncludes(sources.readme, "Override individual URLs");
  });

  await run("FEAT-039", "Public job-board providers are wired", () => {
    ["remoteok", "remotive", "arbeitnow", "jobicy", "muse", "adzuna"].forEach((id) =>
      assertIncludes(sources.providersPublic, `id: "${id}"`)
    );
  });

  await run("FEAT-040", "Direct ATS board providers are wired", () => {
    ["greenhouse", "lever", "ashby", "workable"].forEach((id) =>
      assertIncludes(sources.atsBoards, `id: "${id}"`)
    );
  });

  await run("FEAT-041", "Targeted company ATS providers are wired", () => {
    ["amazon", "jibe", "activate"].forEach((id) =>
      assertIncludes(sources.companyAts, `id: "${id}"`)
    );
    assertIncludes(sources.workday, 'id: "workday"');
    assertIncludes(sources.companyAts, "workdayProvider");
    assertIncludes(sources.oracleHcm, 'id: "oraclehcm"');
    const adapters = sources.refresh.match(/const providerAdapters = \[([\s\S]*?)\]/)?.[1] ?? "";
    const defaults = sources.refresh.match(/const defaultProviders: SupportedProvider\[\] = \[([\s\S]*?)\]/)?.[1] ?? "";
    assertIncludes(adapters, "oracleHcmProvider");
    assertIncludes(defaults, '"oraclehcm"');
    assertIncludes(sources.workflow, ",oraclehcm,");
  });

  await run("FEAT-042", "Optional API providers are key-gated and non-fatal", () => {
    [
      sources.techmapRss,
      sources.theirStack,
      sources.serpApi,
      sources.rapidApiDaily,
      sources.rapidApiLinkedIn,
      sources.aiDevBoard
    ].forEach((source) => assertIncludes(source, "fetchJobs"));
    assertIncludes(sources.refresh, "Skipping ${provider}");
    assertEqual(formatProviderError(new Error("provider failed")), "provider failed");
    assertEqual(formatProviderError(Object.assign(new Error("  "), { name: "ProviderQuotaError" })), "ProviderQuotaError");
    assertEqual(formatProviderError({ message: "quota exceeded", code: 429 }), "quota exceeded");
    assertEqual(formatProviderError({ code: 429, title: "Too Many Requests" }), "{\"code\":429,\"title\":\"Too Many Requests\"}");

    const florenceOnsiteJob = normalizeSerpApiGoogleJob(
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

    const serpApiJob = normalizeSerpApiGoogleJob(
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
    const flattenedSerpApiJob = normalizeSerpApiGoogleJob(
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
    const ambiguousSerpApiJob = normalizeSerpApiGoogleJob(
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
      const malformedHighlightJob = normalizeSerpApiGoogleJob(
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

  await run("FEAT-043", "Curated jobs reserve slots and normalize reviewed listings", () => {
    assertIncludes(sources.curated, "curatedJobProvider");
    assertIncludes(sources.curated, "reserveFeedSlots");
    assertIncludes(sources.refresh, "reservedJobIds");
    const availability = { requiredText: ["Endpoint Engineer", "Example Company"] } as const;
    assertEqual(
      evaluateCuratedAvailability(availability, "<h1>Endpoint Engineer</h1><p>Example Company</p>").status,
      "available"
    );
    assertEqual(
      evaluateCuratedAvailability(availability, "Endpoint Engineer — this job is no longer available").status,
      "unavailable"
    );
    assertEqual(
      evaluateCuratedAvailability(availability, "Endpoint Engineer at another employer").status,
      "unavailable"
    );
    assertEqual(classifyCuratedHttpStatus(404, false)?.status, "unavailable");
    assertEqual(classifyCuratedHttpStatus(410, false)?.status, "unavailable");
    assertEqual(classifyCuratedHttpStatus(503, false)?.status, "unknown");
    assertEqual(classifyCuratedHttpStatus(200, true), undefined);
  });

  await run("FEAT-058", "Expanded direct ATS sources are configured", () => {
    const greenhouseDefaults = sources.atsBoards.match(/const defaultGreenhouseBoards = \[([\s\S]*?)\]/)?.[1] ?? "";
    const ashbyDefaults = sources.atsBoards.match(/const defaultAshbyBoards = \[([\s\S]*?)\]/)?.[1] ?? "";
    for (const board of ["archer56", "drweng", "obsidiansecurity", "later", "snorkelai", "rocketlab", "astranis", "riotgames", "thetradedesk", "smartsheet", "gusto", "carta", "pagerduty", "point72", "hellofresh", "sumup"]) {
      assertIncludes(greenhouseDefaults, `"${board}"`, `discovered Greenhouse board ${board}`);
    }
    for (const board of ["applied", "radiant-industries", "langchain", "lambda", "cognition", "cylake-inc", "ent-security", "protege", "temporal"]) {
      assertIncludes(ashbyDefaults, `"${board}"`, `discovered Ashby board ${board}`);
    }
    for (const [company, hostname, tenant, site, queries] of [
      ["SC Johnson", "scj.wd5.myworkdayjobs.com", "scj", "External_Career_Site", ["Endpoint"]],
      ["U.S. Bank", "usbank.wd1.myworkdayjobs.com", "usbank", "US_Bank_Careers", ["Intune"]],
      ["IFF", "iff.wd5.myworkdayjobs.com", "iff", "iff_careers", ["Endpoint"]],
      ["Greenberg Traurig", "gtlaw.wd1.myworkdayjobs.com", "gtlaw", "GTLAW", ["Endpoint"]],
      ["Morgan Stanley", "ms.wd5.myworkdayjobs.com", "ms", "External", ["Windows Infrastructure", "Endpoint"]],
      ["Tempus AI", "tempus.wd5.myworkdayjobs.com", "tempus", "Tempus_Careers", ["Endpoint"]]
    ] as const) {
      const configured = defaultWorkdaySites.find((entry) => entry.name === company);
      assertEqual(configured?.url, `https://${hostname}/wday/cxs/${tenant}/${site}/jobs`, `discovered Workday site ${company}`);
      assertEqual(configured && "fetchDetails" in configured && configured.fetchDetails, true, `${company} requires employer details`);
      assertArrayIncludes(configured?.queries ?? [], queries);
    }
    assertEqual(oracleHcmProvider.defaultUrl, "https://fa-etum-saasfaprod1.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest");
    assertIncludes(sources.oracleHcm, 'number: "floridablue", company: "Florida Blue"', "discovered Oracle HCM employer");
    ["spacex", "gitlab", "coinbase", "canonical", "pinterest", "block", "roblox"].forEach(
      (board) => {
        assertIncludes(sources.atsBoards, `"${board}"`, `default Greenhouse board ${board}`);
      }
    );
    assertIncludes(sources.atsBoards, '"1password"', "monitored Ashby board 1password");
    ["Booz Allen", "HP", "NVIDIA", "Adobe", "F5", "Allstate", "Gartner", "Nordic Consulting", "SHI", "Circle", "Jabil"].forEach(
      (company) => {
        assertIncludes(sources.workdaySites, company, `default Workday site ${company}`);
      }
    );
    ["Chatham Financial", "Austal USA", "MBDA Italy", "Velera", "Pacific Life", "General Motors", "GEICO"].forEach(
      (company) => assertIncludes(sources.workdaySites, company, `verified Workday site ${company}`)
    );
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
    assertIncludes(sources.theirStack, "partitionJobCountryCodes", "TheirStack splits US/EU from LATAM");
    assertIncludes(sources.rapidApiDaily, "isHighVolumeJobCountry", "RapidAPI Daily uses the shared US/EU country set");
    assertIncludes(sources.rapidApiDaily, "JOB_RAPIDAPI_LATAM_HAS_SALARY", "RapidAPI Daily does not require LATAM salary");
    assertIncludes(sources.rapidApiDaily, "JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET", "RapidAPI Daily has a monthly request budget");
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
    assertIncludes(sources.rapidApiDaily, 'DEFAULT_QUERY_PARAM = "title"', "RapidAPI Daily defaults to the title search field");
    assertIncludes(sources.rapidApiDaily, "getRapidApiDailyJobsSearchQueries", "RapidAPI Daily joins title terms into one request");
    assertIncludes(sources.rapidApiDaily, "dateCreatedMin", "RapidAPI Daily sets an explicit lookback window");
    assertIncludes(sources.readme, "3,000 requests / month", "README documents RapidAPI Daily Pro quota");
    assertIncludes(sources.readme, "title=intune,jamf,mdm,uem,endpoint", "README documents the RapidAPI Daily title OR");
    assertIncludes(sources.readme, "do not multiply the request budget", "README says title terms stay one request");
    assertIncludes(sources.rapidApiLinkedIn, "getRapidApiLinkedInLocationFilters", "LinkedIn location filters are batched");
    assertIncludes(sources.rapidApiLinkedIn, "JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER", "LinkedIn Spain filter is read from env");
    assertIncludes(sources.rapidApiLinkedIn, "JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER", "LinkedIn Singapore filter is read from env");
    assertIncludes(sources.rapidApiLinkedIn, "JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER", "LinkedIn India filter is read from env");
    assertIncludes(sources.rapidApiLinkedIn, "JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER", "LinkedIn growth filter is read from env");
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
    ["ProviderAdapter", "ProviderFetchContext", "displayName", "defaultUrl", "fetchJobs"].forEach(
      (text) => assertIncludes(sources.providerContract, text)
    );
    assertIncludes(sources.providerContract, "reserveFeedSlots");
    assertIncludes(sources.refresh, "ProviderAdapter");
    assertIncludes(sources.refresh, "providerAdapters");
    assertIncludes(sources.refresh, "smartRecruitersProvider");
    assertIncludes(sources.refresh, "recruiteeProvider");
    assertIncludes(sources.refresh, "usaJobsProvider");
    assertIncludes(sources.refresh, "himalayasProvider");
    assertIncludes(sources.refresh, "fourdayweekProvider");
    assertIncludes(sources.smartRecruiters, 'id: "smartrecruiters"');
    assertIncludes(sources.recruitee, 'id: "recruitee"');
    assertIncludes(sources.usaJobs, 'id: "usajobs"');
    assertIncludes(sources.himalayas, 'id: "himalayas"');
    assertIncludes(sources.fourdayweek, 'id: "fourdayweek"');
  });

  await run("FEAT-068", "Endpoint search defaults include role and company expansion", () => {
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
    assertArrayIncludes(powerShellSysadminSearchQueries, [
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
    assertIncludes(sources.searchConfig, "defaultEndpointSearchQueries");
    assertIncludes(sources.rapidApiLinkedIn, "powerShellSysadminTitleFilters");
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
