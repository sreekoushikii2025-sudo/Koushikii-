import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { translatePhrase } from "../src/storefront/_locale.ts";
import { returnPhrases } from "../src/storefront/_returnTranslations.ts";

test("every claim phrase has Telugu and Hindi and keeps English unchanged", () => {
  for (const source of Object.keys(returnPhrases)) {
    assert.equal(translatePhrase("en", source), source);
    for (const language of ["te", "hi"]) {
      assert.notEqual(translatePhrase(language, source), source, `${language}: ${source}`);
      const placeholders = source.match(/\{\w+\}/g) ?? [];
      for (const placeholder of placeholders) assert.ok(translatePhrase(language, source).includes(placeholder));
    }
  }
});

test("all status labels and explanatory notes in the storefront are translated", () => {
  const component = readFileSync(new URL("../src/storefront/OrderReturns.tsx", import.meta.url), "utf8");
  const statuses = [...component.matchAll(/label: "([^"]+)", tone: "[^"]+", note: "([^"]+)"/g)];
  assert.equal(statuses.length, 14);
  for (const [, label, note] of statuses) {
    for (const language of ["te", "hi"]) {
      assert.notEqual(translatePhrase(language, label), label);
      assert.notEqual(translatePhrase(language, note), note);
    }
  }
});

test("dynamic policy windows, references, deadlines and safe retry errors retain their values", () => {
  for (const language of ["te", "hi"]) {
    for (const source of [
      "Send the unboxing video and damage claim within 7 days of delivery.",
      "Claim CK-123 recorded.",
      "Next, send your unboxing video and photos on WhatsApp quoting order #1001 and claim CK-123.",
      "Evidence deadline: 28 Nov 2026, 4:30 pm.",
      "Not yet received · due 28 Nov 2026, 4:30 pm",
      "2 of 3",
      "Chenetha declined the damage claim: Merchant's original explanation",
      "Hello Chenetha by Koushikii, I am sending the unboxing video and photos for order #1001, claim CK-123.",
    ]) {
      const localized = translatePhrase(language, source);
      assert.notEqual(localized, source);
      for (const value of ["7", "CK-123", "#1001", "28 Nov 2026, 4:30 pm", "Merchant's original explanation"]) {
        if (source.includes(value)) assert.ok(localized.includes(value), `${language} lost ${value}`);
      }
    }
    const error = "That quantity is already included in another active claim.";
    const retry = "Your claim was not confirmed. Submitting again safely reuses the same request.";
    assert.equal(translatePhrase(language, `${error} ${retry}`), `${translatePhrase(language, error)} ${translatePhrase(language, retry)}`);
    assert.equal(translatePhrase(language, "Provider diagnostic ABC-123"), "Provider diagnostic ABC-123");
    assert.equal(translatePhrase(language, "The purity of the thread"), "The purity of the thread");
  }
});
