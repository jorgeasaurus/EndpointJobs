import {
  getExpandedDescriptionParagraphs,
  isActiveJob,
  toolOptions
} from "../../src/lib/jobs";
import {
  endpointToolDefinitions,
  getEndpointToolLabel,
  roleFamilyInferenceRules
} from "../../src/lib/job-taxonomy";
import { hasExplicitOnsiteWorkplace } from "../../src/lib/workplace";
import { selectFeedJobs } from "../job-refresh/job-selection";
import {
  buildStableJobId,
  deriveMatchReasons,
  derivePlatforms,
  deriveTools,
  extractSalaryFromText,
  inferEmploymentType,
  inferRoleFamily,
  inferSeniority,
  inferWorkplace,
  isEndpointRelevant,
  normalizeDescription,
  normalizeSearchText,
  summarize,
  toEndpointJob
} from "../job-refresh/shared";

import {
  assertArrayIncludes,
  assertEqual,
  assertIncludes,
  assertNotEqual,
  assertNotIncludes,
  assertTruthy,
  daysAgo,
  fixedAuditNow,
  makeJob,
  type AuditContext
} from "./shared";
import { greenhousePosting, runRefresh } from "./refresh-run";

export async function auditNormalizers({ run, sources }: AuditContext) {
  await run("FEAT-044", "Normalizer accepts endpoint roles and rejects generic software roles", () => {
    const endpointHaystack = normalizeSearchText("Endpoint engineer Intune device management");
    const powershellSysadminHaystack = normalizeSearchText(
      "Systems Administrator PowerShell automation Active Directory Windows Server"
    );
    const genericHaystack = normalizeSearchText("Backend software engineer developer platform");
    const germanEndpointHaystack = normalizeSearchText(
      "Microsoft Intune Spezialist fuer Endpoint Management und Windows Clients"
    );
    const spanishIntuneHaystack = normalizeSearchText(
      "Ingeniero Intune gestion de dispositivos Windows y endpoints"
    );
    const spanishTecnicoHaystack = normalizeSearchText(
      "Técnico Intune administracion de dispositivos y MDM"
    );
    const spanishEspecialistaHaystack = normalizeSearchText(
      "Especialista Intune en digital workplace y endpoint"
    );
    const sapDataHaystack = normalizeSearchText(
      "Functional Specialist SAP MDM MDG master data governance"
    );
    const corporateTaxHaystack = normalizeSearchText(
      "Business Systems Engineer Tax Technology Corporate Engineering & IT Oracle ERP tax compliance"
    );
    const corporateEndpointHaystack = normalizeSearchText(
      "Senior Client Platform Engineer Corporate Engineering Intune Windows device management"
    );
    const corporateWorkdayHaystack = normalizeSearchText(
      "Senior Platform Engineer Corporate Engineering & IT Workday payroll finance integrations"
    );
    const corporateFinanceDataHaystack = normalizeSearchText(
      "Staff Data Engineer Corporate Engineering financial systems ERP treasury accounting tax warehouse"
    );
    const itAutomationHaystack = normalizeSearchText(
      "Senior IT Automation Engineer IT tooling onboarding offboarding access reviews Okta Google Workspace"
    );
    const serviceDeskHaystack = normalizeSearchText(
      "IT Service Desk Engineer tier 2 device support Jamf Okta Google Workspace"
    );
    const genericAutomationHaystack = normalizeSearchText(
      "Senior Automation Engineer builds business workflow automation with Google Workspace APIs"
    );
    assertEqual(isEndpointRelevant(endpointHaystack, "Endpoint Engineer", deriveTools(endpointHaystack)), true);
    assertEqual(
      isEndpointRelevant(
        powershellSysadminHaystack,
        "Systems Administrator",
        deriveTools(powershellSysadminHaystack)
      ),
      true
    );
    assertEqual(isEndpointRelevant(genericHaystack, "Software Engineer", deriveTools(genericHaystack)), false);
    assertEqual(
      isEndpointRelevant(
        germanEndpointHaystack,
        "Microsoft Intune Spezialist",
        deriveTools(germanEndpointHaystack)
      ),
      true
    );
    assertEqual(
      isEndpointRelevant(
        spanishIntuneHaystack,
        "Ingeniero Intune",
        deriveTools(spanishIntuneHaystack)
      ),
      true
    );
    assertEqual(
      isEndpointRelevant(
        spanishTecnicoHaystack,
        "Técnico Intune",
        deriveTools(spanishTecnicoHaystack)
      ),
      true
    );
    assertEqual(
      isEndpointRelevant(
        spanishEspecialistaHaystack,
        "Especialista Intune",
        deriveTools(spanishEspecialistaHaystack)
      ),
      true
    );
    assertEqual(
      isEndpointRelevant(
        sapDataHaystack,
        "Functional Specialist SAP MDM MDG",
        deriveTools(sapDataHaystack)
      ),
      false
    );
    assertEqual(
      isEndpointRelevant(
        corporateTaxHaystack,
        "Business Systems Engineer, Tax Technology",
        deriveTools(corporateTaxHaystack)
      ),
      false
    );
    assertEqual(
      isEndpointRelevant(
        corporateEndpointHaystack,
        "Senior Client Platform Engineer, Windows",
        deriveTools(corporateEndpointHaystack)
      ),
      true
    );
    assertEqual(
      isEndpointRelevant(
        corporateWorkdayHaystack,
        "Senior Platform Engineer, Workday Extend & Integrations",
        deriveTools(corporateWorkdayHaystack)
      ),
      false
    );
    assertEqual(
      isEndpointRelevant(
        corporateFinanceDataHaystack,
        "Staff Data Engineer, Corporate Engineering",
        deriveTools(corporateFinanceDataHaystack)
      ),
      false
    );
    assertEqual(
      isEndpointRelevant(
        itAutomationHaystack,
        "Senior IT Automation Engineer",
        deriveTools(itAutomationHaystack)
      ),
      true
    );
    assertEqual(
      isEndpointRelevant(serviceDeskHaystack, "IT Service Desk Engineer", deriveTools(serviceDeskHaystack)),
      false
    );
    assertEqual(
      isEndpointRelevant(
        genericAutomationHaystack,
        "Senior Automation Engineer",
        deriveTools(genericAutomationHaystack)
      ),
      false
    );
  });

  await run("FEAT-045", "Normalizer derives tools, platforms, tags, and match reasons", () => {
    const haystack = normalizeSearchText("Jamf macOS Intune Autopilot PowerShell endpoint security");
    const iruTools = deriveTools(normalizeSearchText("Iru device management"));
    const collaborationTools = deriveTools(normalizeSearchText("Google Workspace and G Suite administration"));
    const tools = deriveTools(haystack);
    const platforms = derivePlatforms(haystack);
    const reasons = deriveMatchReasons(haystack, tools, platforms);
    const canonicalTools = endpointToolDefinitions.map(({ tool }) => tool);
    const systemsAdministrationRule = roleFamilyInferenceRules.find(
      (rule) => rule.family === "Systems Administration"
    );
    assertEqual(toolOptions.join(","), canonicalTools.join(","));
    assertArrayIncludes(tools, ["Jamf", "Intune", "Autopilot", "PowerShell"]);
    assertArrayIncludes(iruTools, ["Kandji"]);
    assertArrayIncludes(collaborationTools, ["Google Workspace"]);
    assertEqual(getEndpointToolLabel("Kandji"), "Kandji/Iru");
    assertArrayIncludes(toolOptions, ["PowerShell"]);
    assertArrayIncludes(toolOptions, ["Google Workspace"]);
    assertArrayIncludes(platforms, ["macOS"]);
    assertArrayIncludes(reasons, ["Jamf + macOS", "PowerShell automation"]);
    for (const { tool, aliases } of endpointToolDefinitions) {
      for (const alias of aliases) assertArrayIncludes(deriveTools(`Uses ${alias} daily`), [tool]);
    }
    assertEqual(inferRoleFamily("compliance", [], []), "Device Compliance");
    assertEqual(inferRoleFamily("", ["Jamf"], []), "macOS Platform");
    assertEqual(systemsAdministrationRule?.match, "all");
  });

  await run("FEAT-046", "Normalizer infers workplace, role family, seniority, and employment type", () => {
    const securityText = normalizeSearchText("senior endpoint security engineer contract remote");
    const sysadminText = normalizeSearchText(
      "senior systems administrator powershell automation active directory windows server security hardening"
    );
    assertEqual(inferWorkplace("Remote", securityText), "Remote");
    assertEqual(
      inferWorkplace(
        "LATAM, Remote",
        normalizeSearchText("Remote Intune engineer open to Brazil, LATAM, and South America.")
      ),
      "Remote",
      "explicit remote-to-LATAM listings must stay Remote"
    );
    assertEqual(
      inferWorkplace(
        "Austin, TX",
        normalizeSearchText(
          "On-site endpoint engineer in Austin, TX. Occasional travel to support LATAM customers. This is not a remote or hybrid position."
        )
      ),
      "On-site",
      "US onsite roles that mention LATAM must not infer Remote"
    );
    assertEqual(
      inferWorkplace(
        "Mexico, Remote",
        normalizeSearchText("Remote Intune engineer open to Mexico, Central America, and LATAM.")
      ),
      "Remote",
      "explicit remote-to-Mexico listings must stay Remote"
    );
    assertEqual(
      inferWorkplace(
        "Central America, Remote",
        normalizeSearchText("Remote UEM engineer hiring across Central America.")
      ),
      "Remote",
      "explicit remote-to-Central America listings must stay Remote"
    );
    assertEqual(
      inferWorkplace(
        "Austin, TX",
        normalizeSearchText(
          "On-site endpoint engineer in Austin, TX. Occasional travel to support Mexico and LATAM customers. This is not a remote or hybrid position."
        )
      ),
      "On-site",
      "US onsite roles that mention Mexico/LATAM must not infer Remote"
    );
    assertEqual(
      inferWorkplace(
        "Caribbean, Remote",
        normalizeSearchText("Remote Intune engineer open to Puerto Rico, the Caribbean, and LATAM.")
      ),
      "Remote",
      "explicit remote-to-Caribbean listings must stay Remote"
    );
    assertEqual(
      inferWorkplace(
        "Ecuador, Remote",
        normalizeSearchText("Remote UEM engineer hiring across Ecuador and the Andean region.")
      ),
      "Remote",
      "explicit remote-to-Ecuador listings must stay Remote"
    );
    assertEqual(
      inferWorkplace(
        "Austin, TX",
        normalizeSearchText(
          "On-site endpoint engineer in Austin, TX. Occasional travel to support Ecuador, Caribbean, and LATAM customers. This is not a remote or hybrid position."
        )
      ),
      "On-site",
      "US onsite roles that mention Ecuador/Caribbean must not infer Remote"
    );
    const florenceOnsiteText = normalizeSearchText(
      "This position requires full-time onsite support in Florence, KY. This is not a remote or hybrid position. Ability to Commute: Florence, KY 41042 (Required). Work Location: In person."
    );
    assertEqual(
      inferWorkplace("Florence, KY", florenceOnsiteText),
      "On-site",
      "explicit not-remote onsite listings must not infer Remote"
    );
    assertEqual(
      inferWorkplace(
        "Remote",
        normalizeSearchText("Coinbase is a remote-first, but not remote-only company.")
      ),
      "Remote",
      "remote-only negation must not force On-site"
    );
    assertEqual(
      hasExplicitOnsiteWorkplace(
        "This position requires full-time onsite support in Florence, KY.\nThis is not a remote\nor hybrid position.\nWork Location:\nIn person"
      ),
      true,
      "newline-separated Florence KY onsite copy must still match"
    );
    assertEqual(
      hasExplicitOnsiteWorkplace("This is not a remote-only company."),
      false,
      "remote-only company copy must not force On-site"
    );
    assertEqual(
      hasExplicitOnsiteWorkplace("This is not a remote-first workplace."),
      false,
      "remote-first company copy must not force On-site"
    );
    assertEqual(inferRoleFamily(securityText, ["Defender"], ["Windows"]), "Endpoint Security");
    assertEqual(inferRoleFamily(securityText, [], ["Windows"]), "Endpoint Security");
    assertEqual(inferRoleFamily(sysadminText, ["PowerShell"], ["Windows"]), "Systems Administration");
    assertEqual(inferSeniority(securityText), "Senior");
    assertEqual(inferSeniority("senior manager of it", "Senior IT Engineer"), "Senior");
    assertEqual(inferSeniority("senior manager role", "Senior IT Manager"), "Manager");
    assertEqual(inferEmploymentType(securityText), "Contract");
    const mislabelledJob = toEndpointJob({
      id: "mislabelled",
      title: "Endpoint Engineer",
      company: "Audit Company",
      workplace: "Remote",
      fetchedAt: fixedAuditNow,
      source: "Audit",
      sourceUrl: "https://example.com/mislabelled",
      attributionLabel: "Audit",
      termsProfile: "public-api",
      description: "This is not a remote or hybrid position."
    });
    assertEqual(mislabelledJob?.workplace, "On-site", "explicit onsite text must beat the source's label");
  });

  await run("FEAT-047", "Salary ranges are preserved or extracted from descriptions", () => {
    const salary = extractSalaryFromText("The annual base salary range is $120,000 to $150,000 per year.");
    assertEqual(salary?.label, "$120k-$150k");
  });

  await run("FEAT-048", "Descriptions are cleaned, capped, and not duplicated as summaries", () => {
    const htmlDescription = `<p>Endpoint summary.</p><p>${"Detailed endpoint management work. ".repeat(80)}</p>`;
    const description = normalizeDescription(htmlDescription);
    assertTruthy(description, "long description was dropped");
    assertNotIncludes(description ?? "", "<p>");
    assertTruthy((description ?? "").length <= 12000, "description exceeds cap");
    assertTruthy(summarize(htmlDescription).length <= 260, "summary exceeds snippet cap");
    const paragraphs = getExpandedDescriptionParagraphs(
      makeJob({
        summary: "Endpoint summary.",
        description
      })
    );
    assertTruthy(paragraphs.length > 0, "expanded paragraphs missing");

    // The page no longer repeats the summary above the description, so the
    // description keeps its opening.
    const opening = "Endpoint Summary With Capitals.";
    const openingParagraphs = getExpandedDescriptionParagraphs(
      makeJob({
        summary: opening,
        description: `${opening} Additional detail about endpoint management work.`
      })
    );
    assertTruthy(openingParagraphs[0]?.startsWith(opening), "description opening was dropped");
  });

  await run("FEAT-049", "Dedupe and stable IDs use source URLs and React job IDs", () => {
    const firstId = buildStableJobId("greenhouse", "spacex", "Endpoint Engineer", "https://example.com/a");
    const secondId = buildStableJobId("greenhouse", "spacex", "Endpoint Engineer", "https://example.com/b");
    assertNotEqual(firstId, secondId);
    const selectedJobs = selectFeedJobs([
      makeJob({
        id: "aggregated",
        source: "SerpAPI Google Jobs",
        sourceUrl: "https://aggregator.example/endpoint",
        postedAt: fixedAuditNow.toISOString(),
        fetchedAt: fixedAuditNow.toISOString()
      }),
      makeJob({
        id: "direct",
        source: "Greenhouse",
        sourceUrl: "https://boards.greenhouse.io/example/jobs/123",
        postedAt: daysAgo(3),
        fetchedAt: fixedAuditNow.toISOString()
      })
    ]);
    assertEqual(selectedJobs.length, 1);
    assertEqual(selectedJobs[0]?.id, "direct");
  });

  await run("FEAT-050", "Stale filtering and result cap are enforced", async () => {
    assertEqual(
      isActiveJob(
        makeJob({
          staleAfter: daysAgo(1)
        }),
        fixedAuditNow
      ),
      false
    );
    assertIncludes(sources.workflow, 'JOB_MAX_RESULTS: "1500"');

    const refreshTitles = async (postings: ReturnType<typeof greenhousePosting>[], env: Record<string, string>) => {
      const { feed } = await runRefresh({
        env: {
          JOB_PROVIDERS: "greenhouse",
          JOB_GREENHOUSE_BOARDS: "audit",
          JOB_GREENHOUSE_API_URL: "https://boards.test",
          ...env
        },
        responses: { "https://boards.test": { jobs: postings } }
      });
      return feed.jobs.map((job) => job.title);
    };
    const capped = await refreshTitles(
      [
        greenhousePosting(1, "Oldest Endpoint Engineer", 3),
        greenhousePosting(2, "Newest Endpoint Engineer", 1),
        greenhousePosting(3, "Stale Endpoint Engineer", 46),
        greenhousePosting(4, "Newer Endpoint Engineer", 2),
        // Two copies of one role, as an aggregator would list it.
        greenhousePosting(5, "Newest Endpoint Engineer", 1.5)
      ],
      { JOB_MAX_RESULTS: "2", JOB_STALE_DAYS: "45" }
    );
    assertEqual(capped.join(","), "Newest Endpoint Engineer,Newer Endpoint Engineer");
    const uncapped = await refreshTitles(
      [greenhousePosting(1, "Fresh Endpoint Engineer", 44), greenhousePosting(2, "Stale Endpoint Engineer", 46)],
      { JOB_STALE_DAYS: "45" }
    );
    assertEqual(uncapped.join(","), "Fresh Endpoint Engineer", "stale jobs are dropped below the cap too");
    const many = Array.from({ length: 1001 }, (_, index) => greenhousePosting(index + 1, `Endpoint Engineer ${index}`, 1));
    assertEqual((await refreshTitles(many, {})).length, 1000, "default result cap");
  });
}
