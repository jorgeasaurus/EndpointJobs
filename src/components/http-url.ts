/** Listing URLs come from providers. Only web addresses may become links. */
export function parseHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}
