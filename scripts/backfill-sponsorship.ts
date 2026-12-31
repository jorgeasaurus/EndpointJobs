import { readFile, writeFile } from "node:fs/promises";

import { parsePublishedJobsFeed } from "../src/lib/published-jobs-feed";
import { sponsorshipStatuses } from "../src/lib/visa-sponsorship";
import { enrichVisaSponsorshipWithJev } from "./job-refresh/jev-sponsorship";

const path = new URL("../src/data/jobs.json", import.meta.url);
const feed = parsePublishedJobsFeed(await readFile(path, "utf8"));
if (!feed) throw new Error("src/data/jobs.json is not a jobs feed");
const { jobs, ...jev } = await enrichVisaSponsorshipWithJev(feed.jobs);
await writeFile(path, `${JSON.stringify({ ...feed, jobs }, null, 2)}\n`);

const statuses = jobs.map((job) => job.visaSponsorship?.status ?? "not-stated");
const counts = sponsorshipStatuses.map((status) => [status, statuses.filter((value) => value === status).length]);
console.log(JSON.stringify({ ...Object.fromEntries(counts), jev }, null, 2));
