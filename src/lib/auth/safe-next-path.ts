const REDIRECT_BASE = "http://127.0.0.1";
const MAX_NEXT_LENGTH = 2048;
const MAX_DECODE_ROUNDS = 5;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F\u2028\u2029]/;

/**
 * Accept only a same-origin relative path. Anything else, including
 * protocol-relative URLs, backslashes, schemes, and encoded forms of those,
 * becomes "/".
 *
 * The returned value is the original escaped path and query. A decoded copy
 * is used only to reject open redirects, so filters such as C%2B%2B, R%26D,
 * and 100%25 are not rewritten.
 */
export function safeNextPath(input: string | null | undefined): string {
  const next = input?.trim() ?? "";
  if (next.length > MAX_NEXT_LENGTH) return "/";
  const decoded = fullyDecoded(next);
  return decoded !== null && isSafeRelative(decoded) && isSafeRelative(next) ? next : "/";
}

export function safeRedirectUrl(origin: string, next: string | null | undefined): URL {
  const base = new URL(origin);
  const destination = new URL(safeNextPath(next), base);
  return destination.origin === base.origin ? destination : new URL("/", base);
}

export function buildOAuthRedirectTo(origin: string, pathAndQuery: string): string {
  const url = new URL("/auth/callback", origin);
  url.searchParams.set("next", safeNextPath(pathAndQuery));
  return url.toString();
}

/** Decodes until nothing changes. Null when the input is malformed or still changes after the last round. */
function fullyDecoded(value: string): string | null {
  let decoded = value;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) return decoded;
      decoded = next;
    } catch {
      return round === 0 ? null : decoded;
    }
  }
  return null;
}

/** The path must stay on the origin, also after the URL parser has rewritten it once. */
function isSafeRelative(value: string): boolean {
  const resolved = resolveLocalPath(value.normalize("NFKC"));
  return resolved !== null && resolveLocalPath(resolved) !== null;
}

function resolveLocalPath(value: string): string | null {
  if (!isPlainPath(value) || !URL.canParse(value, REDIRECT_BASE)) return null;
  const { origin, pathname, search, hash } = new URL(value, REDIRECT_BASE);
  const path = `${pathname}${search}${hash}`;
  return origin === REDIRECT_BASE && isPlainPath(path) ? path : null;
}

function isPlainPath(value: string): boolean {
  return /^\/(?!\/)/.test(value) && !value.includes("\\") && !CONTROL_CHARACTERS.test(value);
}
