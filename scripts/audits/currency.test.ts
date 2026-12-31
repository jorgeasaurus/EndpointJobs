import assert from "node:assert/strict";
import test from "node:test";
import { getCurrencySymbol, salaryLabelWithCurrency } from "../../src/lib/currency";

test("salary currency symbols preserve country qualifiers", () => {
  for (const [currency, symbol] of [
    ["USD", "$"], ["EUR", "€"], ["GBP", "£"],
    ["CAD", "CA$"], ["AUD", "A$"], ["JPY", "¥"]
  ] as const) {
    assert.equal(getCurrencySymbol(currency), symbol);
    assert.equal(getCurrencySymbol(currency), symbol);
  }
});

test("currency codes normalize and unsupported input remains readable", () => {
  assert.equal(getCurrencySymbol(" eur "), "€");
  assert.equal(getCurrencySymbol("ZZZ"), "ZZZ");
  assert.equal(getCurrencySymbol("unknown"), "unknown");
  assert.equal(getCurrencySymbol(""), "");
});

test("repeated normalized currencies reuse the cached symbol", (t) => {
  const formatter = t.mock.method(Intl, "NumberFormat");
  getCurrencySymbol("CHF");
  getCurrencySymbol(" chf ");
  getCurrencySymbol("CHF");
  assert.equal(formatter.mock.callCount(), 1);
});

test("salary labels show one currency marker", () => {
  assert.equal(salaryLabelWithCurrency({ currency: "USD", label: "$120k-$150k" }), "$120k-$150k");
  assert.equal(salaryLabelWithCurrency({ currency: "USD", label: "120k-150k" }), "$120k-150k");
  assert.equal(salaryLabelWithCurrency({ currency: "EUR", label: "Up to 90k" }), "Up to \u20ac90k");
  assert.equal(salaryLabelWithCurrency({ currency: "CHF", label: "100k CHF" }), "100k CHF");
  assert.equal(salaryLabelWithCurrency({ currency: "USD", label: "120kusd" }), "120kusd");
  assert.equal(salaryLabelWithCurrency({ currency: "USD", label: "120k OTE" }), "$120k OTE");
});
