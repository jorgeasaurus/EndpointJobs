import { getCurrencySymbol } from "../../src/lib/currency";
import type { Job } from "../../src/types/job";
import { cleanText, stripHtml } from "./posting-text";

const amount = String.raw`\$?\s*([0-9]{2,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]{5,6}(?:\.[0-9]{1,2})?`
  + String.raw`|[0-9]{2,3}(?:\.[0-9]{1,2})?)(\s*[kK])?`;
const range = String.raw`${amount}\s*(?:-|\u2013|\u2014|\bto\b|\band\b)\s*${amount}`;
const context = String.raw`(?:annual(?:ly)?|salary|compensation|base pay|pay range|pay transparency|hiring range`
  + String.raw`|estimated annual pay range|targeted base salary range)`;
const currency = String.raw`\s*(?:usd|us dollars)`;
const period = String.raw`\s*(?:annually|annual|per year|/year|a year|yearly)`;
const annualRangePatterns = [
  new RegExp(String.raw`${context}[^\n]{0,420}?${range}(?:${currency})?(?:${period})?`, "gi"),
  new RegExp(`${range}(?:${currency})?${period}`, "gi")
];

export function normalizeSalary(
  min?: number,
  max?: number,
  currency = "USD",
  currencySource: "source" | "default" = "default"
) {
  const code = /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD";
  const symbol = getCurrencySymbol(code);
  return labelRange(min, max, (value) => `${symbol}${abbreviate(value)}`, { currency: code, currencySource });
}

/** An annual range in any currency, labelled with full amounts ("CHF 120,000-CHF 140,000"). */
export function fullAmountSalary(min: number | undefined, max: number | undefined, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return undefined;
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 });
  return labelRange(min, max, (value) => format.format(value), { currency });
}

export function extractSalaryFromText(value: string | undefined): Job["salary"] | undefined {
  // Some ATS salary ranges use Hangul filler as an invisible separator.
  const text = cleanText(stripHtml(value ?? "").replace(/\u3164/g, " "));
  for (const pattern of annualRangePatterns) {
    for (const match of text.matchAll(pattern)) {
      const salary = salaryFromRangeMatch(text, match);
      if (salary) return salary;
    }
  }
  return undefined;
}

function salaryFromRangeMatch(text: string, match: RegExpExecArray) {
  const surroundings = text.slice(Math.max(0, match.index - 80), match.index + match[0].length + 80);
  const namesUsd = /\busd\b/i.test(surroundings);
  if (!namesUsd && /\b(?:cad|aud|gbp|eur|inr|sgd|nzd)\b|[\u00a3\u20ac]/i.test(surroundings)) return undefined;

  const [, first, firstSuffix, second, secondSuffix] = match;
  // "$90-120k" abbreviates both ends.
  const isAbbreviated = Boolean(firstSuffix || secondSuffix);
  const bounds = [
    parseAmount(first, firstSuffix, isAbbreviated),
    parseAmount(second, secondSuffix, isAbbreviated)
  ];
  const min = Math.min(...bounds);
  const max = Math.max(...bounds);
  if (min < 20_000 || max > 1_000_000 || max / min > 6) return undefined;
  return normalizeSalary(min, max, "USD", namesUsd || /US\$/i.test(surroundings) ? "source" : "default");
}

function parseAmount(digits = "", suffix = "", isAbbreviated: boolean) {
  const value = Number(digits.replace(/,/g, ""));
  return Math.round(suffix || (isAbbreviated && value < 1000) ? value * 1000 : value);
}

function labelRange<Currency extends object>(
  min: number | undefined,
  max: number | undefined,
  format: (value: number) => string,
  currency: Currency
) {
  const bounds = {
    ...(min && min > 0 ? { min } : {}),
    ...(max && max > 0 ? { max } : {})
  };
  const amounts = Object.values(bounds);
  return amounts.length === 0 ? undefined : { ...bounds, ...currency, label: amounts.map(format).join("-") };
}

function abbreviate(value: number) {
  return value >= 1000 ? `${Math.round(value / 1000)}k` : String(value);
}
