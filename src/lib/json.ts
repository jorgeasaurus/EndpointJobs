/** The fields of a parsed JSON object, each still to be checked. Undefined for any other JSON value. */
export function fieldsOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : undefined;
}
