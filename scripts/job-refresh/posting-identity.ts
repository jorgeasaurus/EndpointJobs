import { createHash } from "node:crypto";

import { cleanText, normalizeSearchText } from "./posting-text";

export function buildStableJobId(source: string, account: string, title: string, sourceUrl: string) {
  return `${slug(source, account, title)}-${shortHash(sourceUrl)}`;
}

/** A numeric native ID hashes as a number, so 4711 and "4711" are different listings. */
export function buildProviderJobId(
  source: string,
  account: string,
  nativeId: string | number | undefined,
  sourceUrl: string
) {
  const identity = cleanText(nativeId);
  // Preserve lossless IDs only where separators cannot blur account/native-ID boundaries.
  const isLossless = nativeId === identity
    && /^[a-z0-9]+$/.test(source)
    && /^[a-z0-9]{1,96}$/.test(account)
    && /^(?=.{1,96}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(identity);
  if (isLossless) return `${source}-${account}-${identity}`;

  const fullIdentity = JSON.stringify([source, account, identity ? ["native", nativeId] : ["url", sourceUrl]]);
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
