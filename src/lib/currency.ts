const currencySymbols = new Map<string, string>();

export function getCurrencySymbol(currency: string) {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return currency;

  const symbol = currencySymbols.get(code) ?? readCurrencySymbol(code);
  currencySymbols.set(code, symbol);
  return symbol;
}

function readCurrencySymbol(code: string) {
  const parts = new Intl.NumberFormat("en-US", { style: "currency", currency: code }).formatToParts(0);
  return parts.find(({ type }) => type === "currency")?.value ?? code;
}

/** A salary label, with its currency symbol added when the source left it out. */
export function salaryLabelWithCurrency({ currency, label }: { currency: string; label: string }) {
  if (/\p{Sc}/u.test(label) || label.toUpperCase().includes(currency.trim().toUpperCase())) return label;
  return label.replace(/\d/, (digit) => `${getCurrencySymbol(currency)}${digit}`);
}
