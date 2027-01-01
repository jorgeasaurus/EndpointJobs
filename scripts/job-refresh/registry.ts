import type { ProviderAdapter } from "./provider";
import { aiDevBoardProvider } from "./providers/aidevboard";
import { atsBoardProviders } from "./providers/ats-boards";
import { companyAtsProviders } from "./providers/company-ats";
import { curatedJobProvider } from "./providers/curated-jobs";
import { fourdayweekProvider } from "./providers/fourdayweek";
import { himalayasProvider } from "./providers/himalayas";
import { oracleHcmProvider } from "./providers/oracle-hcm";
import { publicJobBoardProviders } from "./providers/public-job-boards";
import { rapidApiDailyJobsProvider } from "./providers/rapidapi-daily-jobs";
import { rapidApiLinkedInProvider } from "./providers/rapidapi-linkedin";
import { recruiteeProvider } from "./providers/recruitee";
import { schoolJobsProvider } from "./providers/schooljobs";
import { serpApiProvider } from "./providers/serpapi";
import { smartRecruitersProvider } from "./providers/smartrecruiters";
import { techmapRssProvider } from "./providers/techmap-rss";
import { theirStackProvider } from "./providers/theirstack";
import { usaJobsProvider } from "./providers/usajobs";

type Env = Record<string, string | undefined>;

const adapters = [
  ...publicJobBoardProviders,
  ...atsBoardProviders,
  ...companyAtsProviders,
  curatedJobProvider,
  techmapRssProvider,
  theirStackProvider,
  serpApiProvider,
  rapidApiDailyJobsProvider,
  rapidApiLinkedInProvider,
  schoolJobsProvider,
  smartRecruitersProvider,
  recruiteeProvider,
  usaJobsProvider,
  oracleHcmProvider,
  aiDevBoardProvider,
  himalayasProvider,
  fourdayweekProvider
] as const satisfies readonly ProviderAdapter[];

export type ProviderId = (typeof adapters)[number]["id"];
type RegisteredProvider = ProviderAdapter<ProviderId>;

export const providerAdapters: readonly RegisteredProvider[] = adapters;

/** Providers that need no key. The rest run only when JOB_PROVIDERS names them. */
export const defaultProviderIds: readonly ProviderId[] = [
  "remotive",
  "arbeitnow",
  "jobicy",
  "remoteok",
  "greenhouse",
  "lever",
  "muse",
  "ashby",
  "workable",
  "amazon",
  "workday",
  "oraclehcm",
  "jibe",
  "activate",
  "smartrecruiters",
  "recruitee",
  "schooljobs",
  "curated",
  "himalayas",
  "fourdayweek"
];

export function selectProviders(env: Env): RegisteredProvider[] {
  const configured = env.JOB_PROVIDERS ?? env.JOB_PROVIDER;
  const names = configured ? configured.split(",") : defaultProviderIds;
  return [...new Set(names.map(findProvider))];
}

function findProvider(name: string) {
  const id = name.trim().toLowerCase().replace(/[\s_-]/g, "");
  const provider = providerAdapters.find((adapter) => adapter.id === id);
  if (!provider) throw new Error(`Unsupported JOB_PROVIDERS entry: ${name}`);
  return provider;
}

export function providerUrl({ id, defaultUrl }: RegisteredProvider, env: Env, isOnlyProvider: boolean) {
  return (id === "techmaprss" && env.JOB_TECHMAP_RSS_API_URL)
    || env[`JOB_${id.toUpperCase()}_API_URL`]
    // The name this setting had when RemoteOK was the only provider.
    || (id === "remoteok" && isOnlyProvider && env.JOB_API_URL)
    || defaultUrl;
}
