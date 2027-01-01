/** Collapses whitespace. Case and punctuation stay, for text that is shown or matched literally. */
export function normalizeText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/** Lowercase words without punctuation, for matching on words alone. */
export function normalizeTokens(value: string) {
  return value
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

export function foldDiacritics(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

/** `normalizeTokens` without diacritics, so "São Paulo" and "Sao Paulo" match. */
export function foldTokens(value: string) {
  return normalizeText(foldDiacritics(normalizeTokens(value)));
}
