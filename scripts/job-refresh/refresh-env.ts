export function getCsvConfig(envKey: string, fallback: string[]) {
  const configured = process.env[envKey];
  const values = configured ? configured.split(",") : fallback;
  return values.map((value) => value.trim()).filter(Boolean);
}

export function getJobStaleDays() {
  return getPositiveInteger(process.env.JOB_STALE_DAYS, 45);
}

export function getNonNegativeInteger(value: string | undefined, fallback: number) {
  return parseDigits(value) ?? fallback;
}

export function getOptionalPositiveInteger(value: string | undefined) {
  return parseDigits(value) || undefined;
}

export function getPositiveInteger(value: string | undefined, fallback: number) {
  return parseDigits(value) || fallback;
}

export function getBoundedInteger(value: string | undefined, fallback: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, getNonNegativeInteger(value, fallback)));
}

function parseDigits(value = "") {
  const parsed = /^\s*\d+\s*$/.test(value) ? Number(value) : Number.NaN;
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}
