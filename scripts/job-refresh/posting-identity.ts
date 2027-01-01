import { createHash } from "node:crypto";

import { normalizeSearchText } from "./posting-text";

export function buildStableJobId(source: string, account: string, title: string, sourceUrl: string) {
  return `${slug(source, account, title)}-${shortHash(sourceUrl)}`;
}

export function buildProviderJobId(source: string, account: string, nativeId: string) {
  // Preserve lossless IDs only where separators cannot blur account/native-ID boundaries.
  const isLossless = /^[a-z0-9]+$/.test(source)
    && /^[a-z0-9]{1,96}$/.test(account)
    && /^(?=.{1,96}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(nativeId);
  if (isLossless) return `${source}-${account}-${nativeId}`;

  const fullIdentity = JSON.stringify([source, account, ["native", nativeId]]);
  // `--` cannot appear in the readable native-ID form, which forbids empty segments.
  return `${slug(source, account)}--${shortHash(fullIdentity)}`;
}

function slug(...parts: string[]) {
  return parts
    .map((part) => normalizeSearchText(part).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96))
    .filter(Boolean)
    .join("-");
}

function shortHash(value: string) {
  return createHash("sha1").update(value).digest("hex").slice(0, 10);
}
