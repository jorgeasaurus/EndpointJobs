import { Analytics } from "@vercel/analytics/next";
import { existsSync } from "node:fs";
import { isValidElement, type ComponentProps } from "react";

import * as jobPage from "../../src/app/jobs/[id]/page";
import JobsDirectory from "../../src/app/jobs/page";
import * as toolPage from "../../src/app/[tool]/page";
import { DescriptionContent } from "../../src/components/job-board/description-content";
import { getJobDescriptionBlocks } from "../../src/lib/jobs";

import robots from "../../src/app/robots";
import sitemap from "../../src/app/sitemap";
import * as siteMetadata from "../../src/app/site-metadata";
import { SiteAnalytics } from "../../src/components/site-analytics";
import {
  getHomeJsonLd,
  getJobJsonLd,
  serializeJsonLd
} from "../../src/app/structured-data";
import { getCanonicalSeoIndex, getCanonicalSeoJobs, getEndpointToolSeo, inferAddressCountry } from "../../src/lib/job-seo";
import {
  endpointToolOptions,
  getEndpointToolBySlug,
  getEndpointToolLabel,
  getEndpointToolSlug
} from "../../src/lib/job-taxonomy";
import type { Job } from "../../src/types/job";

import {
  assertEqual,
  assertIds,
  assertIncludes,
  assertNotEqual,
  assertNotIncludes,
  assertTruthy,
  makeJob,
  type AuditContext
} from "./shared";
import { navigationError, renderPage, withPublishedJobs } from "./pages";

const { getEndpointToolUrl, siteTitle } = siteMetadata;

export async function auditSeo({ feed, jobCardMarkup, run, sources }: AuditContext) {
  await run("FEAT-051", "Metadata, Open Graph, and Twitter cards are configured", async () => {
    ["metadataBase", "openGraph", "twitter", "siteKeywords", "creator", "publisher", "canonical"].forEach((text) =>
      assertIncludes(sources.layout, text)
    );
    assertIncludes(siteTitle, "Endpoint Engineering Jobs", "search-focused title");
    assertEqual("specialtySearchLinks" in siteMetadata, false, "removed specialty links");
    assertIncludes(jobCardMarkup, 'id="job-card-job"', "stable job anchors");
    assertIncludes(jobCardMarkup, 'href="/jobs/card-job"', "crawlable job detail links");

    const jobs = Array.from({ length: 51 }, (_, index) =>
      makeJob({ id: `seo-${index}`, title: `Endpoint Engineer ${index}`, company: `Company ${index}` })
    );
    await withPublishedJobs(jobs, async () => {
      const [first, second] = await Promise.all(
        ["seo-0", "seo-1"].map((id) => jobPage.generateMetadata({ params: Promise.resolve({ id }) }))
      );
      assertEqual(first?.title, "Endpoint Engineer 0 at Company 0", "unique job metadata");
      assertNotEqual(first?.title, second?.title);
      assertEqual(first?.alternates?.canonical, "https://endpointjobs.dev/jobs/seo-0", "job self-canonical");
      const directory = renderPage(await JobsDirectory({ searchParams: Promise.resolve({}) }));
      assertIncludes(directory, 'href="/jobs?page=2"', "crawlable directory pages");
    });
    await withPublishedJobs([], async () => {
      const openPage = (page: string) => navigationError(JobsDirectory({ searchParams: Promise.resolve({ page }) }));
      assertEqual(await openPage("1"), "rendered", "empty feed keeps page 1 valid");
      assertIncludes(await openPage("2"), "404", "empty feed has no page 2");
    });
    assertTruthy(existsSync("public/og-image.png"), "missing public/og-image.png");
  });

  await run("REG-UI-PARAGRAPHS", "Repeated job description paragraphs keep unique sibling identities", async () => {
    const paragraph = "Maintain endpoint platforms and automate device management. ".repeat(4).trim();
    const job = makeJob({
      id: "audit-repeated-description-paragraphs",
      description: `${paragraph}\n\n${paragraph}`
    });

    await withPublishedJobs([job], async () => {
      const markup = renderPage(await jobPage.default({ params: Promise.resolve({ id: job.id }) }));
      assertEqual(markup.split(`<p>${paragraph}</p>`).length - 1, 2, "both duplicate paragraphs render");
      const keys = DescriptionContent({ blocks: getJobDescriptionBlocks(job) })
        .filter((element) => element.type === "p")
        .map((element) => element.key);
      assertEqual(keys.length, 2, "both paragraph elements are present");
      assertEqual(new Set(keys).size, 2, "duplicate content has distinct keys");
    });
  });

  await run("FEAT-052", "Home JSON-LD emits escaped collection data", () => {
    const jsonLd = getHomeJsonLd({
      ...feed,
      jobs: Array.from({ length: 25 }, (_, index) =>
        makeJob({
          id: `schema-${index}`,
          title: index === 0 ? "Endpoint <Engineer>" : `Endpoint Engineer ${index}`,
          company: "Schema Co",
          applyUrl: index === 0 ? undefined : `https://example.com/apply/${index}`,
          sourceUrl: `https://example.com/source/${index}`
        })
      )
    });
    const serialized = serializeJsonLd(jsonLd);
    assertEqual(serializeJsonLd(undefined), "null", "serializeJsonLd is total for undefined");
    assertEqual(jsonLd["@graph"].length, 5, "structured-data graph node count");
    assertIncludes(serialized, "CollectionPage");
    assertIncludes(serialized, "ItemList");
    assertIncludes(serialized, "SearchAction");
    assertIncludes(serialized, "WebApplication");
    assertIncludes(serialized, "SoftwareApplication");
    assertIncludes(serialized, "BreadcrumbList");
    assertIncludes(serialized, '"numberOfItems":25');
    assertIncludes(serialized, "/jobs/schema-19");
    assertNotIncludes(serialized, "/jobs/schema-20", "structured listing cap");
    assertIncludes(serialized, "https://example.com/source/0", "source URL sameAs fallback");
    assertNotIncludes(serialized, "#popular-searches");
    assertIncludes(serialized, "\\u003cEngineer>");

    const detailedJob = makeJob({
      id: "seo-detail",
      title: "Endpoint <Engineer>",
      company: "Schema Co",
      location: "Austin, TX",
      workplace: "Hybrid",
      employmentType: "Full-time",
      description: `Endpoint <Engineer> role. ${"Own endpoint platforms and automation. ".repeat(35)}\nBuild secure workflows.`,
      applyUrl: "https://example.com/apply/seo-detail"
    });
    const jobSerialized = serializeJsonLd(getJobJsonLd(detailedJob));
    assertIncludes(jobSerialized, '"@type":"JobPosting"');
    assertIncludes(jobSerialized, '"employmentType":"FULL_TIME"');
    assertIncludes(jobSerialized, '"addressCountry":"US"');
    assertEqual(inferAddressCountry(makeJob({ location: "Brazil, IN" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Spain, IN" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Peru, IN" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Lima, OH" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Santiago, CA" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Chile, NY" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Chile" })), "CL");
    assertEqual(inferAddressCountry(makeJob({ location: "Mexico, NY" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "New Mexico" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Albuquerque, New Mexico" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Albuquerque, NM" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Santa Fe, New Mexico" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Santa Fe, NM" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Las Cruces, NM" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Silver City, NM" })), "US");
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "Albuquerque, NM",
          mapLocation: { label: "Mexico", latitude: 23.6345, longitude: -102.5528 }
        })
      ),
      "US",
      "New Mexico state suffix stays US even if a Mexico map pin is present"
    );
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "Santa Fe, New Mexico",
          mapLocation: { label: "Mexico City, Mexico", latitude: 19.4326, longitude: -99.1332 }
        })
      ),
      "US",
      "New Mexico stays US even if a Mexico City map pin is present"
    );
    assertEqual(inferAddressCountry(makeJob({ location: "Panama City, FL" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Panama City" })), undefined);
    assertEqual(inferAddressCountry(makeJob({ location: "Panama City, Panama" })), "PA");
    assertEqual(inferAddressCountry(makeJob({ location: "Ciudad de Panamá" })), "PA");
    assertEqual(inferAddressCountry(makeJob({ location: "San Jose, CA" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Mexico" })), "MX");
    assertEqual(inferAddressCountry(makeJob({ location: "Mexico City" })), "MX");
    assertEqual(inferAddressCountry(makeJob({ location: "CDMX, Mexico" })), "MX");
    assertEqual(inferAddressCountry(makeJob({ location: "Valencia, Spain" })), "ES");
    assertEqual(inferAddressCountry(makeJob({ location: "Málaga, España" })), "ES");
    assertEqual(inferAddressCountry(makeJob({ location: "Valencia, CA" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Guadalajara, Mexico" })), "MX");
    assertEqual(inferAddressCountry(makeJob({ location: "Monterrey, Mexico" })), "MX");
    assertEqual(inferAddressCountry(makeJob({ location: "Panama" })), "PA");
    assertEqual(inferAddressCountry(makeJob({ location: "Rio Rancho, NM" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Costa Rica" })), "CR");
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "São Paulo, Brasil",
          mapLocation: { label: "São Paulo, Brazil", latitude: -23.5505, longitude: -46.6333 }
        })
      ),
      "BR"
    );
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "Lima, Perú",
          mapLocation: { label: "Lima, Peru", latitude: -12.0464, longitude: -77.0428 }
        })
      ),
      "PE"
    );
    assertEqual(
      inferAddressCountry(makeJob({ location: "Santiago, Chile" })),
      "CL"
    );
    assertEqual(
      inferAddressCountry(makeJob({ location: "Perú", mapLocation: undefined })),
      "PE"
    );
    assertEqual(
      inferAddressCountry(makeJob({ location: "Lima, Perú", mapLocation: undefined })),
      "PE"
    );
    assertEqual(
      inferAddressCountry(makeJob({ location: "Brasil", mapLocation: undefined })),
      "BR"
    );
    const brazilInSerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "Brazil, IN",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(brazilInSerialized, '"addressCountry":"US"', "Brazil, IN stays US in JobPosting");
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "Ciudad de México, México",
          mapLocation: { label: "Mexico City, Mexico", latitude: 19.4326, longitude: -99.1332 }
        })
      ),
      "MX"
    );
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "San José, Costa Rica",
          mapLocation: { label: "San José, Costa Rica", latitude: 9.9281, longitude: -84.0907 }
        })
      ),
      "CR"
    );
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "Panama City, Panama",
          mapLocation: { label: "Panama City, Panama", latitude: 8.9824, longitude: -79.5199 }
        })
      ),
      "PA"
    );
    assertEqual(inferAddressCountry(makeJob({ location: "Guatemala", mapLocation: undefined })), "GT");
    assertEqual(inferAddressCountry(makeJob({ location: "Belize", mapLocation: undefined })), "BZ");
    assertEqual(inferAddressCountry(makeJob({ location: "El Salvador", mapLocation: undefined })), "SV");
    assertEqual(inferAddressCountry(makeJob({ location: "Honduras", mapLocation: undefined })), "HN");
    assertEqual(inferAddressCountry(makeJob({ location: "Nicaragua", mapLocation: undefined })), "NI");
    assertEqual(inferAddressCountry(makeJob({ location: "Quito, Ecuador" })), "EC");
    assertEqual(inferAddressCountry(makeJob({ location: "Ecuador", mapLocation: undefined })), "EC");
    assertEqual(inferAddressCountry(makeJob({ location: "Montevideo, Uruguay" })), "UY");
    assertEqual(inferAddressCountry(makeJob({ location: "Asunción, Paraguay" })), "PY");
    assertEqual(inferAddressCountry(makeJob({ location: "La Paz, Bolivia" })), "BO");
    assertEqual(inferAddressCountry(makeJob({ location: "Santa Cruz, Bolivia" })), "BO");
    assertEqual(inferAddressCountry(makeJob({ location: "Santa Cruz, CA" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Santa Cruz, California" })), undefined);
    assertEqual(inferAddressCountry(makeJob({ location: "Santo Domingo, Dominican Republic" })), "DO");
    assertEqual(inferAddressCountry(makeJob({ location: "República Dominicana", mapLocation: undefined })), "DO");
    assertEqual(inferAddressCountry(makeJob({ location: "Kingston, Jamaica" })), "JM");
    assertEqual(inferAddressCountry(makeJob({ location: "Jamaica", mapLocation: undefined })), "JM");
    assertEqual(inferAddressCountry(makeJob({ location: "Jamaica, NY" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Jamaica, Queens" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Kingston, NY" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "San Juan, Puerto Rico" })), "PR");
    assertEqual(inferAddressCountry(makeJob({ location: "San Juan, PR" })), "PR");
    assertEqual(inferAddressCountry(makeJob({ location: "Puerto Rico", mapLocation: undefined })), "PR");
    assertEqual(inferAddressCountry(makeJob({ location: "San Juan Capistrano, CA" })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Berlin, Germany", mapLocation: undefined })), "DE");
    assertEqual(inferAddressCountry(makeJob({ location: "Berlin, DE", mapLocation: undefined })), "DE");
    assertEqual(inferAddressCountry(makeJob({ location: "Dresden, DE", mapLocation: undefined })), "DE");
    assertEqual(inferAddressCountry(makeJob({ location: "Leipzig, DE", mapLocation: undefined })), "DE");
    assertEqual(inferAddressCountry(makeJob({ location: "Bremen, DE", mapLocation: undefined })), "DE");
    assertEqual(inferAddressCountry(makeJob({ location: "Wilmington, DE", mapLocation: undefined })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Dover, DE", mapLocation: undefined })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Newark, DE", mapLocation: undefined })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "New Castle, DE", mapLocation: undefined })), "US");
    assertEqual(inferAddressCountry(makeJob({ location: "Rue de la Paix, Paris", mapLocation: undefined })), undefined);
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "Santa Cruz, CA",
          mapLocation: { label: "Santa Cruz, Bolivia", latitude: -17.8146, longitude: -63.1561 }
        })
      ),
      "US",
      "Santa Cruz, CA stays US even if a Bolivia map pin is present"
    );
    assertEqual(
      inferAddressCountry(
        makeJob({
          location: "San Juan Capistrano, CA",
          mapLocation: { label: "San Juan, Puerto Rico", latitude: 18.4655, longitude: -66.1057 }
        })
      ),
      "US",
      "San Juan Capistrano stays US even if a Puerto Rico map pin is present"
    );
    const mexicoNySerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "Mexico, NY",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(mexicoNySerialized, '"addressCountry":"US"', "Mexico, NY stays US in JobPosting");
    const albuquerqueNmSerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "Albuquerque, NM",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(albuquerqueNmSerialized, '"addressCountry":"US"', "Albuquerque, NM stays US in JobPosting");
    const santaFeSerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "Santa Fe, New Mexico",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(santaFeSerialized, '"addressCountry":"US"', "Santa Fe, New Mexico stays US in JobPosting");
    const panamaCityFlSerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "Panama City, FL",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(panamaCityFlSerialized, '"addressCountry":"US"', "Panama City, FL stays US in JobPosting");
    const jamaicaQueensSerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "Jamaica, Queens",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(jamaicaQueensSerialized, '"addressCountry":"US"', "Jamaica, Queens stays US in JobPosting");
    const sanJuanPrSerialized = serializeJsonLd(
      getJobJsonLd(
        makeJob({
          location: "San Juan, Puerto Rico",
          workplace: "On-site",
          description: "Complete role details. ".repeat(60)
        })
      )
    );
    assertIncludes(sanJuanPrSerialized, '"addressCountry":"PR"', "San Juan, Puerto Rico infers PR in JobPosting");
    assertIncludes(jobSerialized, "Endpoint &lt;Engineer&gt;", "escaped job description");
    assertIncludes(jobSerialized, '"@type":"BreadcrumbList"');

    const snippetOnly = serializeJsonLd(getJobJsonLd(makeJob({ description: undefined })));
    assertNotIncludes(snippetOnly, '"@type":"JobPosting"', "snippet-only rich result");
    assertIncludes(snippetOnly, '"@type":"BreadcrumbList"');

    const unsupportedLocation = serializeJsonLd(
      getJobJsonLd(makeJob({
        description: "Complete role details. ".repeat(60),
        location: "Unspecified",
        mapLocation: undefined,
        workplace: "Unknown"
      }))
    );
    assertNotIncludes(
      unsupportedLocation,
      '"@type":"JobPosting"',
      "job without a supported structured location"
    );

    const remoteJob = serializeJsonLd(
      getJobJsonLd(makeJob({
        description: "Complete role details. ".repeat(60),
        location: "Remote",
        workplace: "Remote"
      }))
    );
    assertNotIncludes(
      remoteJob,
      '"@type":"JobPosting"',
      "remote job without verified geographic eligibility"
    );

    const truncatedJob = serializeJsonLd(
      getJobJsonLd(makeJob({
        description: `${"Complete role details. ".repeat(60)}...`,
        location: "Austin, TX",
        workplace: "Hybrid"
      }))
    );
    assertNotIncludes(
      truncatedJob,
      '"@type":"JobPosting"',
      "truncated description rich result"
    );

    const partnerSnippet = serializeJsonLd(
      getJobJsonLd(makeJob({
        description: "Complete role details. ".repeat(60),
        location: "Austin, TX",
        termsProfile: "partner-terms",
        workplace: "Hybrid"
      }))
    );
    assertNotIncludes(
      partnerSnippet,
      '"@type":"JobPosting"',
      "non-provider description rich result"
    );

    const multipleLocations = serializeJsonLd(
      getJobJsonLd(makeJob({
        description: "Complete role details. ".repeat(60),
        location: "Austin, TX; New York, NY",
        workplace: "Hybrid"
      }))
    );
    assertNotIncludes(
      multipleLocations,
      '"@type":"JobPosting"',
      "collapsed multi-location rich result"
    );
  });

  await run("FEAT-053", "Sitemap and robots point at the canonical site", async () => {
    const active = makeJob({ id: "sitemap-active", fetchedAt: "2026-06-01T00:00:00.000Z" });
    const expired = makeJob({ id: "sitemap-expired", title: "Expired Engineer", staleAfter: "2026-06-02T00:00:00.000Z" });
    const description = "Direct provider role details. ".repeat(50);
    const direct = makeJob({ id: "sitemap-direct", company: "Twin", source: "Greenhouse", description });
    const copy = makeJob({ id: "sitemap-copy", company: "Twin", source: "The Muse", description });
    await withPublishedJobs([active, expired, direct, copy], async () => {
      const entries = await sitemap();
      const jobEntries = entries.filter(({ url }) => url.includes("/jobs/"));
      assertEqual(
        jobEntries.map(({ url }) => url).join(","),
        "https://endpointjobs.dev/jobs/sitemap-active,https://endpointjobs.dev/jobs/sitemap-direct",
        "sitemap lists active canonical jobs only"
      );
      assertTruthy(jobEntries.every((entry) => !entry.lastModified), "fetch time must not pose as last-modified");
      const [home] = entries;
      assertEqual(home?.url, "https://endpointjobs.dev");
      assertEqual(new Date(home?.lastModified ?? 0).toISOString(), feed.updatedAt, "home follows the feed's date");
      assertIncludes(home?.images?.join() ?? "", "/og-image.png");
      assertTruthy(entries.some(({ url }) => url.endsWith("/api-docs")), "API docs URL");
    });

    const sitemapUrls = (await sitemap()).map((entry) => entry.url);
    assertTruthy(sitemapUrls.includes("https://endpointjobs.dev/remote"), "sitemap missing remote page");
    for (const tool of endpointToolOptions) {
      assertTruthy(
        sitemapUrls.includes(getEndpointToolUrl(tool)),
        `sitemap missing ${getEndpointToolSlug(tool)} page`
      );
    }
    const { host, rules, sitemap: sitemapUrl } = robots();
    assertEqual(sitemapUrl, "https://endpointjobs.dev/sitemap.xml");
    assertEqual(host, "https://endpointjobs.dev");
    assertTruthy([rules].flat().some(({ userAgent }) => userAgent === "Googlebot"), "Googlebot rule");

    const fullDescription = "Direct provider role details. ".repeat(50);
    const canonicalJobs = getCanonicalSeoJobs([
      makeJob({
        id: "aggregated-copy",
        company: "Example Company",
        description: fullDescription,
        source: "The Muse"
      }),
      makeJob({
        id: "direct-copy",
        company: "example company",
        description: fullDescription,
        source: "Greenhouse"
      })
    ]);
    assertIds(canonicalJobs, ["direct-copy"]);

    // Direct jobs are always their own canonical, so every direct twin stays
    // crawlable; aggregated copies defer to the deterministic representative
    // (lexicographically smallest direct id), regardless of feed order.
    const assertAggregatedDefersTo = (jobs: Job[], expectedId: string) => {
      const index = getCanonicalSeoIndex(jobs);
      assertEqual(index.get("aggregated-copy"), expectedId, "aggregated canonical target");
    };

    assertAggregatedDefersTo(
      [
        makeJob({
          id: "direct-zeta",
          company: "example company",
          description: fullDescription,
          source: "Greenhouse"
        }),
        makeJob({
          id: "direct-alpha",
          company: "example company",
          description: fullDescription,
          source: "Lever"
        }),
        makeJob({
          id: "aggregated-copy",
          company: "Example Company",
          description: fullDescription,
          source: "The Muse"
        })
      ],
      "direct-alpha"
    );

    assertAggregatedDefersTo(
      [
        makeJob({
          id: "direct-alpha",
          company: "example company",
          description: fullDescription,
          source: "Lever"
        }),
        makeJob({
          id: "direct-zeta",
          company: "example company",
          description: fullDescription,
          source: "Greenhouse"
        }),
        makeJob({
          id: "aggregated-copy",
          company: "Example Company",
          description: fullDescription,
          source: "The Muse"
        })
      ],
      "direct-alpha"
    );
  });

  await run("FEAT-054", "Vercel Analytics is installed globally", () => {
    assertIncludes(sources.layout, "<SiteAnalytics />");
    // JSX elements have untyped props.
    const analytics: unknown = SiteAnalytics();
    if (!isValidElement<ComponentProps<typeof Analytics>>(analytics)) throw new Error("SiteAnalytics renders nothing");
    assertEqual<unknown>(analytics.type, Analytics);
    const event = { type: "pageview", url: "https://endpointjobs.dev" } as const;
    const { beforeSend } = analytics.props;
    const sentAs = (userAgent: string) => {
      const { userAgent: original } = navigator;
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: userAgent });
      try {
        return beforeSend?.(event);
      } finally {
        Object.defineProperty(navigator, "userAgent", { configurable: true, value: original });
      }
    };
    assertEqual(sentAs("Mozilla/5.0 (compatible; Googlebot/2.1)"), null, "crawler visits are not counted");
    assertEqual(sentAs("Mozilla/5.0 (Macintosh)"), event, "other visits are counted");
    assertIncludes(sources.packageJson, "\"@vercel/analytics\"");
  });

  await run("FEAT-055", "React Doctor CI is configured for PRs and main", () => {
    assertIncludes(sources.reactDoctorWorkflow, "pull_request");
    assertIncludes(sources.reactDoctorWorkflow, "push");
    assertIncludes(sources.reactDoctorWorkflow, "branches: [\"main\"]");
    assertTruthy(
      /millionco\/react-doctor@[0-9a-f]{40}\b/.test(sources.reactDoctorWorkflow),
      "react-doctor workflow pins millionco/react-doctor to a full commit SHA"
    );
    assertIncludes(sources.reactDoctorWorkflow, "cancel-in-progress: true");
  });

  await run("FEAT-056", "GitHub issue template captures support and feature reports", () => {
    ["Request type", "Summary", "Details", "Steps to reproduce", "Device and browser"].forEach(
      (text) => assertIncludes(sources.issueTemplate, text)
    );
    assertIncludes(sources.issueConfig, "blank_issues_enabled");
  });

  await run("FEAT-078", "Crawlable job detail pages prerender with canonical redirects and JSON-LD", async () => {
    const twin = { company: "Twin", description: "Direct provider role details. ".repeat(50) };
    const direct = makeJob({ ...twin, id: "twin-direct", source: "Greenhouse" });
    const copy = makeJob({ ...twin, id: "twin-copy", source: "The Muse" });
    await withPublishedJobs([direct, copy], async () => {
      const open = (id: string) => jobPage.default({ params: Promise.resolve({ id }) });
      assertEqual((await jobPage.generateStaticParams()).length > 0, true, "static prerendering per job");
      const redirect = await navigationError(open(copy.id));
      assertIncludes(redirect, "NEXT_REDIRECT");
      assertIncludes(redirect, "/jobs/twin-direct;308", "duplicates redirect to canonical id");
      assertIncludes(await navigationError(open("unknown")), "404", "unknown ids 404");
      assertIncludes(renderPage(await open(direct.id)), serializeJsonLd(getJobJsonLd(direct)), "JobPosting JSON-LD");
    });

    const job = makeJob({
      id: "seo-detail-job",
      title: "Intune Endpoint Engineer",
      company: "Detail Co",
      location: "London, UK",
      workplace: "Hybrid",
      description: `Manage Intune endpoint policy across the estate. ${"Deep endpoint operations detail. ".repeat(40)}`
    });
    const jsonLd = getJobJsonLd(job);
    assertEqual(jsonLd["@context"], "https://schema.org");
    const graph = jsonLd["@graph"] as Array<Record<string, unknown>>;
    const jobPosting = graph.find((node) => node["@type"] === "JobPosting");
    if (!jobPosting) throw new Error("JSON-LD @graph missing JobPosting node");
    assertTruthy(jobPosting.datePosted, "JobPosting missing datePosted");
    assertTruthy(jobPosting.hiringOrganization, "JobPosting missing hiringOrganization");
    assertTruthy(
      graph.some((node) => node["@type"] === "BreadcrumbList"),
      "JSON-LD @graph missing BreadcrumbList node"
    );
    assertIncludes(serializeJsonLd(jsonLd), "JobPosting", "serialized JSON-LD renders");

    const canonicalIndex = getCanonicalSeoIndex([job]);
    assertEqual(canonicalIndex.get(job.id), job.id, "unique job is its own canonical id");
  });

  await run("FEAT-080", "Shareable endpoint tool pages prerender with unique SEO", async () => {
    assertEqual(
      toolPage.generateStaticParams().map(({ tool }) => tool).join(","),
      endpointToolOptions.map(getEndpointToolSlug).join(","),
      "static prerendering per tool"
    );
    assertEqual(toolPage.dynamicParams, false, "unknown slugs 404");
    const toolProps = (tool: string) => ({ params: Promise.resolve({ tool }) });
    assertIncludes(await navigationError(toolPage.default(toolProps("not-a-tool"))), "404", "unknown slugs 404");
    const intuneMetadata = await toolPage.generateMetadata(toolProps("intune"));
    assertNotEqual(intuneMetadata.title, (await toolPage.generateMetadata(toolProps("jamf"))).title);
    assertEqual(intuneMetadata.alternates?.canonical, "https://endpointjobs.dev/intune", "tool self-canonical");

    const intuneJob = makeJob({ title: "Intune Role", tools: ["Intune"] });
    const jamfJob = makeJob({ id: "jamf", title: "Jamf Role", tools: ["Jamf"] });
    await withPublishedJobs([intuneJob, jamfJob], async () => {
      const markup = renderPage(await toolPage.default(toolProps("intune")));
      assertIncludes(markup, "Intune Role", "reuses JobBoard with tool preselected");
      assertNotIncludes(markup, "Jamf Role", "reuses JobBoard with tool preselected");
      assertTruthy(/<a aria-current="page"[^>]*href="\/intune"/.test(markup), "tool chips link to shareable URLs");
    });
    assertIncludes(
      sources.urlSyncedFilters,
      "router.replace",
      "crossing / and /intune uses App Router replace so metadata stays in sync"
    );
    assertIncludes(
      sources.urlSyncedFilters,
      "history.replaceState",
      "same-path query updates still use replaceState"
    );
    assertNotIncludes(
      sources.urlSyncedFilters,
      "window.location.replace",
      "tool-chip toggles must not full-reload via location.replace"
    );

    const expectedSlugs = {
      Jamf: "jamf",
      Intune: "intune",
      SCCM: "sccm",
      "Fleet MDM": "fleet-mdm",
      Kandji: "kandji",
      NinjaOne: "ninjaone",
      "Workspace ONE": "workspace-one",
      Tanium: "tanium",
      Okta: "okta",
      "Google Workspace": "google-workspace",
      "Entra ID": "entra-id",
      Autopilot: "autopilot",
      PowerShell: "powershell",
      Defender: "defender"
    } as const;

    for (const tool of endpointToolOptions) {
      assertEqual(getEndpointToolSlug(tool), expectedSlugs[tool], `${tool} slug`);
      assertEqual(getEndpointToolBySlug(expectedSlugs[tool]), tool, `${tool} slug lookup`);
    }

    assertEqual(getEndpointToolBySlug("not-a-tool"), undefined, "unknown slug is empty");
    assertEqual(getEndpointToolBySlug("Intune"), "Intune", "case-insensitive slug lookup");
    assertEqual(
      getEndpointToolBySlug("  fleet  mdm "),
      "Fleet MDM",
      "whitespace-normalized slug lookup"
    );
    assertEqual(getEndpointToolLabel("Kandji"), "Kandji/Iru");
    assertEqual(getEndpointToolSeo("Intune").title, "Intune Jobs: Engineer & Admin Roles");
    assertEqual(getEndpointToolSeo("Kandji").title, "Kandji/Iru Jobs: Engineer & Admin Roles");
    assertIncludes(getEndpointToolSeo("Intune").description, "Intune jobs");

    const reservedSegments = ["remote", "jobs", "api", "api-docs"];
    for (const segment of reservedSegments) {
      assertEqual(
        getEndpointToolBySlug(segment),
        undefined,
        `${segment} remains a reserved App Router segment`
      );
    }
  });
}
