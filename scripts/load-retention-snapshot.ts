import { loadPublishedRetentionSnapshot } from "./job-refresh/retention-snapshot";

const { status, detail } = await loadPublishedRetentionSnapshot();
if (status === "failed") console.error(detail);
else console.log(detail);
