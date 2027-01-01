import assert from "node:assert/strict";

/** Fails the test when an entry it relies on is missing, and gives the entry its type back. */
export function defined<Value>(value: Value | null | undefined, name = "entry"): Value {
  assert.ok(value !== null && value !== undefined, `${name} is missing`);
  return value;
}
