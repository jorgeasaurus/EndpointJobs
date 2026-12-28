import type { Job, JobsFeed } from "@/types/job";

import {
  formatDescriptionAsHtml,
  inferAddressCountry,
  isRichResultEligible,
  jobPostingAddress,
  normalizeEmploymentType,
  remoteApplicantCountries
} from "@/lib/rich-result-schema";
import { jobPostingBaseSalary } from "@/lib/shown-salary";
import {
  getJobUrl,
  repositoryUrl,
  siteDescription,
  siteKeywords,
  siteName,
  siteUrl
} from "./site-metadata";

export function getLandingJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [websiteNode(), organizationNode(), applicationNode(), breadcrumbNode()]
  };
}

export function getHomeJsonLd(feed: JobsFeed) {
  const topListings = feed.jobs.slice(0, 20).map((job, index) => ({
    "@type": "ListItem",
    position: index + 1,
    url: getJobUrl(job.id),
    name: `${job.title} at ${job.company}`,
    item: {
      "@type": "Thing",
      name: `${job.title} at ${job.company}`,
      description: job.summary,
      url: getJobUrl(job.id),
      sameAs: job.applyUrl ?? job.sourceUrl
    }
  }));

  return {
    "@context": "https://schema.org",
    "@graph": [
      websiteNode(),
      organizationNode(),
      {
        "@type": "CollectionPage",
        "@id": `${siteUrl}/board#listings`,
        name: "Endpoint Engineering job listings",
        url: `${siteUrl}/board`,
        description: siteDescription,
        inLanguage: "en-US",
        dateModified: feed.updatedAt,
        keywords: siteKeywords.join(", "),
        isPartOf: {
          "@id": `${siteUrl}/#website`
        },
        about: [
          "Endpoint Engineering",
          "macOS",
          "Windows",
          "Mobile Device Management",
          "Unified Endpoint Management",
          "Client Platform Engineering"
        ],
        mainEntity: {
          "@type": "ItemList",
          name: "Current endpoint engineering opportunities",
          numberOfItems: feed.jobs.length,
          itemListElement: topListings
        }
      },
      applicationNode(),
      breadcrumbNode()
    ]
  };
}

function websiteNode() {
  return {
    "@type": "WebSite",
    "@id": `${siteUrl}/#website`,
    name: siteName,
    url: siteUrl,
    description: siteDescription,
    inLanguage: "en-US",
    keywords: siteKeywords.join(", "),
    publisher: {
      "@id": `${siteUrl}/#publisher`
    },
    potentialAction: {
      "@type": "SearchAction",
      target: `${siteUrl}/board?q={search_term_string}`,
      "query-input": "required name=search_term_string"
    }
  };
}

function organizationNode() {
  return {
    "@type": "Organization",
    "@id": `${siteUrl}/#publisher`,
    name: siteName,
    url: siteUrl,
    sameAs: [repositoryUrl]
  };
}

function applicationNode() {
  return {
    // A browser job board is a WebApplication. SoftwareApplication is the parent
    // type, and some consumers only match that name, so both are emitted.
    "@type": ["WebApplication", "SoftwareApplication"],
    "@id": `${siteUrl}/#app`,
    name: siteName,
    url: siteUrl,
    description: siteDescription,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript for filtering and map interactions",
    isPartOf: {
      "@id": `${siteUrl}/#website`
    }
  };
}

function breadcrumbNode() {
  return {
    "@type": "BreadcrumbList",
    "@id": `${siteUrl}/#breadcrumbs`,
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: siteName,
        item: siteUrl
      }
    ]
  };
}

export function getJobJsonLd(job: Job) {
  const jobUrl = getJobUrl(job.id);
  const addressCountry = remoteApplicantCountries(job)[0] ?? inferAddressCountry(job);
  const jobPosting = addressCountry && isRichResultEligible(job)
    ? getJobPostingJsonLd(job, jobUrl, addressCountry)
    : undefined;

  return {
    "@context": "https://schema.org",
    "@graph": [
      ...(jobPosting ? [jobPosting] : []),
      {
        "@type": "BreadcrumbList",
        "@id": `${jobUrl}#breadcrumbs`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: siteName,
            item: siteUrl
          },
          {
            "@type": "ListItem",
            position: 2,
            name: `${job.title} at ${job.company}`,
            item: jobUrl
          }
        ]
      }
    ]
  };
}

const countryDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });

function getJobPostingJsonLd(job: Job, jobUrl: string, addressCountry: string) {
  const applicantCountries = remoteApplicantCountries(job);
  // With two countries, "$" could be either one's dollar.
  const baseSalary = applicantCountries.length > 1 ? undefined : jobPostingBaseSalary(job, addressCountry);

  return {
    "@type": "JobPosting",
    "@id": `${jobUrl}#job-posting`,
    url: jobUrl,
    title: job.title,
    description: formatDescriptionAsHtml(job.description ?? job.summary),
    identifier: {
      "@type": "PropertyValue",
      name: job.company,
      value: job.id
    },
    datePosted: job.postedAt,
    ...(job.expiresAt ? { validThrough: job.expiresAt } : {}),
    employmentType: normalizeEmploymentType(job.employmentType),
    directApply: false,
    hiringOrganization: {
      "@type": "Organization",
      name: job.company
    },
    ...(applicantCountries.length > 0
      ? {
          jobLocationType: "TELECOMMUTE",
          applicantLocationRequirements: applicantCountries.map((code) => ({
            "@type": "Country",
            name: countryDisplayNames.of(code) ?? code
          }))
        }
      : {
          jobLocation: {
            "@type": "Place",
            address: jobPostingAddress(job.location, addressCountry, job.mapLocation?.label)
          }
        }),
    ...(baseSalary ? { baseSalary } : {})
  };
}

type JsonLdValue = string | number | boolean | null | undefined | JsonLdValue[] | { [key: string]: JsonLdValue };

export function serializeJsonLd(value: JsonLdValue) {
  // JSON.stringify(undefined) returns undefined (not a string), so coalesce the
  // top-level value to keep this function total for every JsonLdValue input.
  return JSON.stringify(value ?? null).replace(/</g, "\\u003c");
}
