import assert from "node:assert/strict";

/** The item at `index`. A missing or null one fails the test and names the position. */
export function itemAt<Item>(items: ArrayLike<Item>, index: number): NonNullable<Item> {
  const item = items[index];
  assert.ok(item !== undefined && item !== null, `nothing at index ${index} of ${items.length}`);
  return item;
}
