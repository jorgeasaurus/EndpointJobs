import { getCurrencySymbol } from "@/lib/currency";
import { inferLocationCurrency, presentSalary } from "@/lib/job-trust";
import { hasUsLocationContext } from "@/lib/location-context";
import { foldTokens } from "@/lib/text";
import type { Job } from "@/types/job";

type Salary = NonNullable<Job["salary"]>;
type PaidJob = Pick<Job, "location" | "salary">;

/** Pay periods in the order that a label is read, with the schema.org unit of each. */
const salaryPeriods = [
  { unitText: "HOUR", suffix: "/hr", pattern: /(?:\/|\bper\s+)h(?:ou)?r\b|\bhourly\b|\ban hour\b/i },
  { unitText: "MONTH", suffix: "/mo", pattern: /(?:\/|\bper\s+)mo(?:nth)?\b|\bmonthly\b/i },
  { unitText: "WEEK", suffix: "/wk", pattern: /(?:\/|\bper\s+)w(?:ee)?k\b|\bweekly\b/i },
  { unitText: "DAY", suffix: "/day", pattern: /(?:\/|\bper\s+)day\b|\bdaily\b/i },
  { unitText: "YEAR", suffix: "", pattern: /\b(?:per year|a year|annual(?:ly)?|yearly)\b|\/year\b|\/yr\b/i }
] as const;
const annual = { unitText: "YEAR", suffix: "" } as const;

const minimumShownAnnualAmount = 1000;
// Matches the floor that salary extraction uses for annual ranges.
const minimumImpliedAnnualAmount = 20_000;

export function hasShownSalary(job: PaidJob) {
  return formatShownSalary(job) !== undefined;
}

/** A disclosed amount, including a salary whose currency was only assumed. */
export function hasListedSalary({ salary }: Pick<Job, "salary">) {
  // A published listing can hold a null salary, which `!== undefined` would let through.
  return Boolean(salary && salaryRange(salary));
}

export function formatShownSalary(job: PaidJob) {
  const pay = readPay(job);
  // Labels without a digit are placeholders, such as "TBD" or "Competitive".
  if (!pay || pay.isCurrencyAssumed || !/[1-9]/.test(pay.label)) return undefined;
  const period = payPeriod(pay.label, pay.high, minimumShownAnnualAmount);
  if (!period) return undefined;

  const symbol = getCurrencySymbol(pay.currency);
  const amounts = [...new Set([pay.low, pay.high])].map((amount) => `${symbol}${formatSalaryAmount(amount)}`);
  const code = symbolNamesCurrency(symbol, pay.currency) ? "" : ` ${pay.currency}`;
  return `${amounts.join("\u2013")}${period.suffix}${code}`;
}

// "$" is USD on this board, € and £ are unambiguous, and lettered symbols
// (CA$, A$, CHF) already carry their code. Other glyphs keep the ISO code.
function symbolNamesCurrency(symbol: string, currency: string) {
  return currency === "USD" || /[€£A-Z]/.test(symbol);
}

/**
 * `baseSalary` for the salary printed on the job page. Omitted when the currency
 * or pay period would be a guess. A dollar amount on a US job is USD.
 */
export function jobPostingBaseSalary(job: PaidJob, addressCountry: string) {
  const pay = readPay({ location: job.location, salary: presentSalary(job) });
  if (!pay || (pay.isCurrencyAssumed && !(pay.currency === "USD" && addressCountry === "US"))) return undefined;
  const { currency, high, label, low } = pay;
  const period = payPeriod(label, low, minimumImpliedAnnualAmount);
  if (!period) return undefined;

  return {
    "@type": "MonetaryAmount",
    currency,
    value: {
      "@type": "QuantitativeValue",
      ...(low === high ? { value: low } : { minValue: low, maxValue: high }),
      unitText: period.unitText
    }
  };
}

function readPay({ location, salary }: PaidJob) {
  if (!salary) return undefined;
  const currency = currencyForLocation(salary, location);
  const range = salaryRange(salary);
  if (!currency || !range) return undefined;
  return { ...range, currency, label: salary.label, isCurrencyAssumed: salary.currencySource === "default" };
}

/** The salary's currency code, unless the job's location implies another currency. */
function currencyForLocation(salary: Salary, location: string) {
  const currency = salary.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return undefined;
  const expected = hasUsLocationContext(foldTokens(location)) ? "USD" : inferLocationCurrency(location);
  return expected === undefined || expected === currency ? currency : undefined;
}

function salaryRange({ min, max }: Salary) {
  const amounts = [min, max].filter((amount) => amount !== undefined).filter((amount) => amount > 0);
  return amounts.length > 0 ? { low: Math.min(...amounts), high: Math.max(...amounts) } : undefined;
}

/** The period in the label. Without one, an amount from the floor up is annual pay. */
function payPeriod(label: string, amount: number, annualFloor: number) {
  return salaryPeriods.find(({ pattern }) => pattern.test(label)) ?? (amount >= annualFloor ? annual : undefined);
}

function formatSalaryAmount(value: number) {
  return value >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value * 100) / 100);
}
