import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

// Run against the managed storefront workflow; every API request is intercepted.
const origin = process.env.STOREFRONT_TEST_ORIGIN || "http://127.0.0.1:20119";
const date = "2026-11-28T10:00:00Z";
const claim = {
  id: "claim-fixture", requestCode: "CK-123", orderRef: "fixture-return-order",
  shopifyOrderName: "#1001", reason: "damaged_in_transit", details: "Under review",
  status: "awaiting_evidence", createdAt: date, deliveryConfirmedAt: date,
  evidenceDueAt: date, evidenceStatus: "awaiting",
  items: [{ shopifyLineItemId: "fixture-line", title: "Handwoven saree", quantity: 1, imageUrl: null, variantTitle: null }],
  shipment: null, refunds: [],
  timeline: [{ action: "claim_submitted", message: "Your damage or defect claim was received and is waiting for the unboxing video to be reviewed.", createdAt: date }],
};
const eligibility = { eligible: true, windowDays: 7, deadline: date, message: "Send the unboxing video and damage claim within 7 days of delivery." };

test("damage claims switch languages, preserve entered data, and fit mobile screens", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox"],
  });
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let rejectSave = true;
      await page.route("**/api/**", async route => {
        const url = new URL(route.request().url());
        let data = {};
        let status = 200;
        if (url.pathname.endsWith("/returns")) {
          if (route.request().method() === "POST") {
            if (rejectSave) { status = 409; data = { error: "That quantity is already included in another active claim." }; }
            else data = { return: { ...claim, id: "new-claim", requestCode: "CK-124" } };
          } else data = { returns: [claim], eligibility };
        } else if (url.pathname.includes("/site-content")) data = { items: [] };
        else if (url.pathname.includes("/products")) data = { products: [], nextCursor: null };
        await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
      });
      await page.goto(`${origin}/tests/browser/shopify-checkout-fixture.html?screen=returns`);
      const language = page.getByTestId("select-language");
      await page.getByTestId("card-return-claim-fixture").waitFor();
      await page.getByTestId("button-open-return-form").click();
      await page.getByTestId("input-return-details").fill("My original note");
      for (const lang of ["te", "hi", "en"]) {
        await language.selectOption(lang);
        await page.waitForFunction(value => document.querySelector(".kq")?.dataset.lang === value, lang);
        const heading = page.locator("#returns-title");
        await page.waitForFunction(({ lang }) => {
          const text = document.querySelector("#returns-title")?.textContent;
          return lang === "en" ? text === "Damage or defect claims" : /[\u0900-\u097f\u0c00-\u0c7f]/.test(text ?? "");
        }, { lang });
        assert.ok(await heading.isVisible());
        assert.equal(await page.getByTestId("input-return-details").inputValue(), "My original note");
        assert.equal(await page.locator(".claim-details [translate=no]").textContent(), "Under review");
        assert.ok((await page.locator(".returns-policy").first().textContent()).includes("7"));
        const code = await page.getByTestId("text-return-code-claim-fixture").textContent();
        assert.equal(code, "CK-123");
        const expectedStatus = lang === "te" ? "మీ వీడియో కోసం వేచి ఉన్నాం" : lang === "hi" ? "आपके वीडियो का इंतज़ार है" : "Awaiting your video";
        assert.equal(await page.getByTestId("status-return-claim-fixture").textContent(), expectedStatus);
        const manualNote = await page.locator(".claim-whatsapp p").textContent();
        assert.match(manualNote, lang === "te" ? /స్వయంగా/ : lang === "hi" ? /खुद जाँचकर/ : /by hand/);
        await page.getByTestId("button-submit-return").click();
        const error = page.getByTestId("text-return-error");
        await error.waitFor();
        assert.match(await error.textContent(), lang === "te" ? /ఎంచుకోండి/ : lang === "hi" ? /चुनें/ : /Choose whether/);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        assert.equal(overflow, false, `${lang} overflow at ${width}`);
      }
      await language.selectOption("hi");
      const whatsapp = page.getByTestId("link-return-whatsapp-claim-fixture");
      await whatsapp.evaluate(anchor => anchor.addEventListener("click", event => event.preventDefault()));
      await whatsapp.click();
      const whatsappMessage = new URL(await whatsapp.getAttribute("href")).searchParams.get("text");
      assert.match(whatsappMessage, /नमस्ते/);
      assert.ok(whatsappMessage.includes("#1001") && whatsappMessage.includes("CK-123"));
      assert.match(await page.getByTestId("text-return-evidence-claim-fixture").textContent(), /अभी नहीं मिले/);
      await page.getByTestId("radio-reason-damaged_in_transit").check();
      await page.getByTestId("select-return-qty-fixture-line").selectOption("1");
      await page.getByTestId("button-submit-return").click();
      await page.waitForFunction(() => document.querySelector('[data-testid="text-return-error"]')?.textContent?.includes("यह मात्रा"));
      assert.match(await page.getByTestId("text-return-error").textContent(), /उसी अनुरोध/);
      rejectSave = false;
      await page.getByTestId("button-submit-return").click();
      await page.getByTestId("status-return-created").waitFor();
      assert.match(await page.getByTestId("status-return-created").textContent(), /CK-124/);
      assert.match(await page.getByTestId("status-return-created").textContent(), /WhatsApp/);
      await language.selectOption("te");
      await page.reload();
      await page.getByTestId("card-return-claim-fixture").waitFor();
      assert.equal(await language.inputValue(), "te");
      await page.waitForFunction(() => document.querySelector("#returns-title")?.textContent?.includes("నష్టం"));
      assert.match(await page.locator("#returns-overview-title").textContent(), /క్లెయిమ్/);
      assert.equal(errors.length, 0, errors.join("\n"));
      await page.close();
    }
  } finally { await browser.close(); }
});
