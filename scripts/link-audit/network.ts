import type { LookupAddress } from "node:dns";
import dns from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";

import ipaddr from "ipaddr.js";
import { Agent } from "undici";

export class UnsafeDestinationError extends Error {
  override name = "UnsafeDestinationError";
}

type PublicRequestOptions = { signal: AbortSignal; headers?: HeadersInit; allowedInternalOrigin?: string };
type Lookup = (hostname: string) => Promise<LookupAddress[]>;
type Dependencies = { lookup?: Lookup; fetch?: typeof globalThis.fetch };

const maxRedirects = 5;

/** Validates and pins each hop. The caller owns the final response body and cleanup. */
export async function requestPublic(
  value: string,
  { signal, headers, allowedInternalOrigin }: PublicRequestOptions,
  { lookup = resolveAll, fetch = globalThis.fetch }: Dependencies = {}
) {
  let current = URL.parse(value);
  if (!current) throw new UnsafeDestinationError("Invalid audit URL");

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    signal.throwIfAborted();
    const addresses = await Promise.race([
      rejectOnAbort(signal),
      resolveUrl(current, lookup, allowedInternalOrigin)
    ]);
    const agent = new Agent({ connect: { lookup: pinnedLookup(addresses) } });
    const cleanup = () => agent.destroy();
    try {
      const init: RequestInit & { dispatcher: Agent } = { signal, headers, redirect: "manual", dispatcher: agent };
      const response: Response = await fetch(current.href, init);
      const location: string | false | null = [301, 302, 303, 307, 308].includes(response.status) && response.headers.get("location");
      if (!location) return { response, cleanup };
      await response.body?.cancel();
      current = new URL(location, current);
    } catch (error) {
      await cleanup();
      throw error;
    }
    await cleanup();
  }
  throw new UnsafeDestinationError("Audit redirect limit exceeded");
}

export function isPublicAddress(address: string) {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === "unicast";
}

/** Pin socket DNS to the answers already checked, including multi-address lookups. */
export function pinnedLookup(addresses: readonly LookupAddress[]): LookupFunction {
  return (_hostname, { all, family }, callback) => {
    const candidates = addresses.filter((entry) => !family || entry.family === family);
    const [first] = candidates;
    if (!first) callback(new Error("No validated address for requested family"), "", 0);
    else if (all) callback(null, candidates);
    else callback(null, first.address, first.family);
  };
}

/** The addresses a URL may be fetched from. Rejects anything that is not a public website. */
async function resolveUrl(url: URL, lookup: Lookup, allowedInternalOrigin?: string) {
  const { origin, protocol, username, password, hostname } = url;
  if (!/^https?:$/.test(protocol) || username || password) {
    throw new UnsafeDestinationError("Audit URLs must use HTTP(S) without credentials");
  }
  const host = hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] : await lookup(host);
  if (addresses.length === 0) throw new UnsafeDestinationError("Audit hostname has no valid addresses");
  if (origin !== allowedInternalOrigin && !addresses.every(({ address }) => isPublicAddress(address))) {
    throw new UnsafeDestinationError("Audit destination resolves to a non-public address");
  }
  return addresses;
}

function resolveAll(hostname: string) {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

function rejectOnAbort(signal: AbortSignal) {
  return new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}
