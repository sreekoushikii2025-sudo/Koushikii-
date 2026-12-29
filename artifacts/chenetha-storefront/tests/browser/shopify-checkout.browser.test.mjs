import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const packageDir = new URL("../../", import.meta.url).pathname;
const fixtureUrl = "/tests/browser/shopify-checkout-fixture.html";
const variantId = "gid://shopify/ProductVariant/123";
const productResponse = {
  products: [{
    id: "gid://shopify/Product/456",
    handle: "fixture-saree",
    title: "Kanchipuram silk saree",
    description: "Handwoven silk",
    productType: "Saree",
    customProductId: null,
    tags: ["kanchipooram", "new arrival", "Silk"],
    attributes: { fabric: "Silk", regionalHandloom: null, craftTechnique: "Kanchipuram", region: "Tamil Nadu", colour: "Maroon" },
    collections: [],
    images: [],
    variants: [{
      id: variantId,
      title: "Default Title",
      availableForSale: true,
      quantityAvailable: 5,
      price: "1250.00",
      currencyCode: "INR",
      selectedOptions: [{ name: "Title", value: "Default Title" }],
    }],
  }],
};
const liveCollectionProducts = [
  {
    ...productResponse.products[0],
    id: "gid://shopify/Product/cotton",
    handle: "cotton-fixture",
    title: "Cotton handloom saree",
    tags: ["cotton"],
    attributes: { fabric: "Cotton", regionalHandloom: null, craftTechnique: null, region: "Telangana", colour: "Maroon" },
    collections: [{ id: "gid://shopify/Collection/cotton", handle: "cotton-collection", title: "Cotton Collection" }],
    variants: [{ ...productResponse.products[0].variants[0], id: "gid://shopify/ProductVariant/cotton" }],
  },
  {
    ...productResponse.products[0],
    id: "gid://shopify/Product/silk",
    handle: "silk-fixture",
    title: "Silk handloom saree",
    tags: ["silk"],
    attributes: { fabric: "Silk", regionalHandloom: null, craftTechnique: null, region: "Tamil Nadu", colour: "Gold" },
    collections: [{ id: "gid://shopify/Collection/silk", handle: "silk-collection", title: "Silk Collection" }],
    variants: [{ ...productResponse.products[0].variants[0], id: "gid://shopify/ProductVariant/silk" }],
  },
  {
    ...productResponse.products[0],
    id: "gid://shopify/Product/narayanpet",
    handle: "narayanpet-fixture",
    title: "Narayanpet cotton saree",
    tags: ["cotton", "narayanpet"],
    attributes: { fabric: "Cotton", regionalHandloom: "Narayanpet", craftTechnique: null, region: "Telangana", colour: "Maroon" },
    collections: [],
    variants: [{ ...productResponse.products[0].variants[0], id: "gid://shopify/ProductVariant/narayanpet" }],
  },
  {
    ...productResponse.products[0],
    id: "gid://shopify/Product/ikkat",
    handle: "ikkat-fixture",
    title: "Ikkat cotton saree",
    tags: ["cotton", "ikkat"],
    attributes: { fabric: "Cotton", regionalHandloom: null, craftTechnique: "Ikkat", region: "Telangana", colour: "Indigo" },
    collections: [],
    variants: [{ ...productResponse.products[0].variants[0], id: "gid://shopify/ProductVariant/ikkat" }],
  },
];
const cartResponse = {
  id: "gid://shopify/Cart/browser-cart-123",
  checkoutUrl: null,
  totalQuantity: 1,
  subtotalAmount: "1250.00",
  discountAmount: "0.00",
  totalAmount: "1250.00",
  currencyCode: "INR",
  discountCodes: [],
  lines: [{
    id: "gid://shopify/CartLine/browser-line-123",
    merchandiseId: variantId,
    productId: productResponse.products[0].id,
    productHandle: "fixture-saree",
    productTitle: "Kanchipuram silk saree",
    variantTitle: "Default Title",
    quantity: 1,
    quantityAvailable: null,
    unitPrice: "1250.00",
    currencyCode: "INR",
    availableForSale: true,
    isDemo: false,
    image: null,
  }],
};
let server;
let browser;
let origin;

async function assertNoProviderBrandInPublicCopy(page) {
  const copy = await page.locator("body").evaluate((root) => [
    root.innerText,
    ...Array.from(root.querySelectorAll("[aria-label], [title], [alt], [placeholder]"))
      .flatMap((element) => ["aria-label", "title", "alt", "placeholder"].map((attribute) => element.getAttribute(attribute) ?? "")),
  ].join("\n"));
  assert.doesNotMatch(copy, /Shopify|Cashfree|Shiprocket|Delhivery|Xpressbees|Blue Dart/i);
}

async function findPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startVite() {
  const port = await findPort();
  origin = `http://127.0.0.1:${port}`;
  server = spawn("pnpm", ["exec", "vite", "--config", "vite.config.ts", "--host", "127.0.0.1", "--strictPort"], {
    cwd: packageDir,
    env: { ...process.env, PORT: String(port), BASE_PATH: "/", NODE_ENV: "test", VITE_META_PIXEL_ID: "123456789012345" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Vite stopped before starting:\n${output}`);
    try {
      if ((await fetch(`${origin}${fixtureUrl}`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 125));
  }
  server.kill("SIGTERM");
  throw new Error(`Vite did not become ready:\n${output}`);
}

before(async () => {
  await startVite();
  const executablePath = process.env.CHROMIUM_PATH || "/repl/tools/bin/chromium";
  await access(executablePath);
  browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
});

after(async () => {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise((resolve) => {
      const timeout = setTimeout(() => { server.kill("SIGKILL"); resolve(); }, 3000);
      server.once("exit", () => { clearTimeout(timeout); resolve(); });
    });
  }
});

async function openProduct({
  savedCart,
  cart,
  marketingConsent = false,
  catalog = productResponse,
  returnSettings = { returnWindowDays: 4 },
  viewport = { width: 1280, height: 900 },
  mockShopifyImages = false,
} = {}) {
  const context = await browser.newContext({ viewport });
  if (savedCart) {
    await context.addInitScript((cart) => localStorage.setItem("kq-shopify-cart", JSON.stringify(cart)), savedCart);
  }
  if (marketingConsent) {
    await context.addInitScript(() => localStorage.setItem("kq-marketing-consent-v1", "accepted"));
  }
  const page = await context.newPage();
  let documentNavigations = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest()) documentNavigations += 1;
  });
  page.on("pageerror", (error) => console.error("[shopify-browser-page-error]", error.stack ?? error.message));
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(catalog),
  }));
  await page.route("**/api/storefront-settings", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(returnSettings),
  }));
  if (mockShopifyImages) {
    await page.route("https://cdn.shopify.com/**", (route) => route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="960" viewBox="0 0 720 960">
        <defs>
          <linearGradient id="cloth" x2="1" y2="1"><stop stop-color="#342a56"/><stop offset=".55" stop-color="#5b3e73"/><stop offset="1" stop-color="#24213f"/></linearGradient>
          <pattern id="weave" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M0 4h24M0 16h24M4 0v24M16 0v24" stroke="#d6bc82" stroke-opacity=".18" stroke-width="2"/>
            <circle cx="12" cy="10" r="2.8" fill="#e4bd70" fill-opacity=".85"/>
          </pattern>
        </defs>
        <rect width="720" height="960" fill="#eee7dc"/>
        <ellipse cx="390" cy="870" rx="260" ry="42" fill="#1c1720" opacity=".18"/>
        <path d="M118 92c132 44 266 10 490 103l-48 622c-116 72-270 104-424-2 58-177 28-447-18-723z" fill="url(#cloth)"/>
        <path d="M118 92c132 44 266 10 490 103l-48 622c-116 72-270 104-424-2 58-177 28-447-18-723z" fill="url(#weave)"/>
        <path d="M140 747c132 86 274 96 433 33l-13 37c-143 76-296 67-434-30z" fill="#d5b36a"/>
        <path d="M137 779c136 88 280 98 422 34M132 797c134 84 278 94 423 33M126 816c132 81 276 91 424 32" fill="none" stroke="#9c3150" stroke-width="8"/>
      </svg>`,
    }));
  }
  if (cart) {
    await page.route("**/api/shopify/cart**", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cart),
    }));
  }
  await page.goto(`${origin}${fixtureUrl}?screen=product`);
  await page.getByTestId("button-add-shopify-to-cart").waitFor({ timeout: 5000 });
  return { context, page, getDocumentNavigationCount: () => documentNavigations };
}

async function openReturnSettingsForm(initialDays = 4) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 800 } });
  const page = await context.newPage();
  let storedDays = initialDays;
  await page.route("**/api/storefront-settings", async (route) => {
    if (route.request().method() === "PUT") storedDays = route.request().postDataJSON().returnWindowDays;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ returnWindowDays: storedDays }),
    });
  });
  await page.goto(`${origin}${fixtureUrl}?screen=return-settings`);
  await page.getByTestId("panel-store-return-settings").waitFor();
  return { context, page, getStoredDays: () => storedDays };
}

async function openCustomerCare(returnWindowDays) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 800 } });
  const page = await context.newPage();
  await page.route("**/api/storefront-settings", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ returnWindowDays }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=customer-care`);
  return { context, page };
}

async function openSareeCare(items) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 800 } });
  const page = await context.newPage();
  await page.route("**/api/site-content", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ items }),
  }));
  await page.route("https://cdn.example.test/care-cotton.webp", (route) => route.fulfill({
    status: 200,
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="90"><rect width="72" height="90" fill="#b22222"/></svg>',
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=saree-care`);
  return { context, page };
}

test("product trust banner uses the configured return window", async () => {
  const { context, page } = await openProduct({ returnSettings: { returnWindowDays: 7 } });
  const banner = page.getByTestId("banner-product-trust");
  await banner.getByText("7-day returns").waitFor();
  await banner.getByText("Quality checked").waitFor();
  await banner.getByText("Secure payments").waitFor();
  assert.equal(await banner.locator(".shopify-trust-item").count(), 3);
  await context.close();

  const noReturns = await openProduct({ returnSettings: { returnWindowDays: 0 } });
  await noReturns.page.getByTestId("text-trust-return-window").getByText("No returns").waitFor();
  await noReturns.context.close();
});

test("admin can save a return window while customer care shows the requested policy", async () => {
  const admin = await openReturnSettingsForm();
  const input = admin.page.getByTestId("input-return-window-days");
  await input.waitFor();
  assert.equal(await input.inputValue(), "4");
  await input.fill("45");
  await admin.page.getByTestId("text-return-banner-preview").getByText("45-day returns").waitFor();
  await admin.page.getByTestId("button-save-return-window").click();
  await admin.page.getByTestId("text-return-settings-saved").waitFor();
  assert.equal(admin.getStoredDays(), 45);
  await input.fill("0");
  await admin.page.getByTestId("text-return-banner-preview").getByText("No returns").waitFor();
  await admin.page.getByTestId("button-save-return-window").click();
  await admin.page.getByTestId("text-return-settings-saved").waitFor();
  assert.equal(admin.getStoredDays(), 0);
  await admin.context.close();

  const returnAnswer = "We do not accept returns or exchanges at the moment. Every saree is quality-checked before packing. Please review the product details, including the fabric, length, blouse piece and colour, before placing your order. If you’d like to confirm any details before buying, message us on WhatsApp at 7981614119.";
  const care = await openCustomerCare(7);
  await care.page.getByText("CAN I RETURN OR EXCHANGE A SAREE?", { exact: true }).click();
  await care.page.getByText(returnAnswer, { exact: true }).waitFor();
  await care.context.close();
  const noReturnCare = await openCustomerCare(0);
  await noReturnCare.page.getByText("CAN I RETURN OR EXCHANGE A SAREE?", { exact: true }).click();
  await noReturnCare.page.getByText(returnAnswer, { exact: true }).waitFor();
  await noReturnCare.context.close();
});

test("customer care explains the damaged-saree claim process", async () => {
  const { context, page } = await openCustomerCare(4);
  await page.getByText("WHAT IF MY SAREE ARRIVES DAMAGED?", { exact: true }).click();
  await page.getByText("We thoroughly quality-check every saree before shipping. If your saree arrives damaged or you notice a defect, please submit your claim on WhatsApp at 7981614119 within 4 days of delivery.", { exact: true }).waitFor();
  const bullets = page.locator("details:has(summary:text-is('WHAT IF MY SAREE ARRIVES DAMAGED?')) ul li");
  assert.equal(await bullets.count(), 3);
  await page.getByText("Send the full, unedited video to our WhatsApp number within 1 or 2 days of delivery. We require the video to review your claim.", { exact: true }).waitFor();
  await page.getByText("We’ll review the video and check the saree’s original condition and folds before getting in touch about any applicable remedy.", { exact: true }).waitFor();
  await page.getByTestId("select-language").selectOption("te");
  await page.getByText("నా చీర దెబ్బతిన్న స్థితిలో వస్తే ఏమి చేయాలి?", { exact: true }).waitFor();
  await page.getByText("ప్రతి చీరను పంపే ముందు నాణ్యతను జాగ్రత్తగా తనిఖీ చేస్తాము. మీ చీర దెబ్బతిన్న స్థితిలో వస్తే లేదా లోపం కనిపిస్తే, డెలివరీ అయిన 4 రోజుల్లోపు WhatsAppలో 7981614119కు మీ క్లెయిమ్‌ను పంపండి.", { exact: true }).waitFor();
  await page.getByText("డెలివరీ అయిన 1 లేదా 2 రోజుల్లోపు పూర్తి, ఎడిట్ చేయని వీడియోను మా WhatsApp నంబర్‌కు పంపండి. మీ క్లెయిమ్‌ను పరిశీలించడానికి ఈ వీడియో అవసరం.", { exact: true }).waitFor();
  await page.getByTestId("select-language").selectOption("hi");
  await page.getByText("अगर मेरी साड़ी क्षतिग्रस्त पहुँचे तो क्या करें?", { exact: true }).waitFor();
  await page.getByText("हम हर साड़ी को भेजने से पहले अच्छी तरह गुणवत्ता जाँचते हैं। अगर आपकी साड़ी क्षतिग्रस्त पहुँचे या आपको कोई दोष दिखे, तो डिलीवरी के 4 दिनों के भीतर WhatsApp पर 7981614119 पर अपना दावा भेजें।", { exact: true }).waitFor();
  await page.getByText("डिलीवरी के 1 या 2 दिनों के भीतर पूरा, बिना एडिट किया हुआ वीडियो हमारे WhatsApp नंबर पर भेजें। आपके दावे की समीक्षा के लिए यह वीडियो ज़रूरी है।", { exact: true }).waitFor();
  await context.close();
});

test("Saree Care uses published Admin images and keeps its fabric fallback", async () => {
  const imageAlt = "Close-up of the cotton weave";
  const { context, page } = await openSareeCare([{
    id: "00000000-0000-4000-8000-000000000901",
    kind: "care_image",
    placement: null,
    title: "Cotton",
    eyebrow: null,
    body: null,
    imageUrl: "https://cdn.example.test/care-cotton.webp",
    mobileImageUrl: null,
    imageFit: "cover",
    desktopImageAspectRatio: "4:3",
    mobileImageAspectRatio: "5:4",
    mediaUrl: null,
    altText: imageAlt,
    focalPointX: null,
    focalPointY: null,
    ctaLabel: null,
    ctaUrl: null,
    linkedProductId: null,
    sortOrder: 0,
    published: true,
    approved: false,
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  }]);
  const cottonImage = page.getByRole("img", { name: imageAlt });
  await cottonImage.waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector(".care-panel-heading img.care-swatch-image");
    return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
  });
  assert.equal(await cottonImage.getAttribute("src"), "https://cdn.example.test/care-cotton.webp");

  await page.getByRole("tab", { name: "Silk", exact: true }).click();
  await page.locator("#care-panel-1 span.care-swatch.silk").waitFor();
  assert.equal(await page.locator("#care-panel-1 img.care-swatch-image").count(), 0);
  await context.close();
});

test("customer care answers blouse-stitching enquiries", async () => {
  const { context, page } = await openCustomerCare(4);
  await page.getByText("DO YOU OFFER BLOUSE STITCHING?", { exact: true }).click();
  await page.getByText("Yes, we can customise your blouse to your requirements. Message us on WhatsApp at 7981614119 to get started.", { exact: true }).waitFor();
  await context.close();
});

test("customer care shows the complete Returns & Support copy", async () => {
  const { context, page } = await openCustomerCare(4);
  await page.getByRole("heading", { name: "Returns & Support", exact: true }).waitFor();

  await page.getByText("WILL THE COLOUR LOOK EXACTLY LIKE THE PHOTO?", { exact: true }).click();
  await page.getByText("The saree’s colour may look slightly different from the photos due to lighting and screen settings. Slight colour variations from these factors are expected. If you’re unsure about the colour, you can watch our saree videos on Instagram or request a video call before buying.", { exact: true }).waitFor();

  await page.getByText("HOW DO I CONTACT KOUSHIKII?", { exact: true }).click();
  await page.getByText("Message us on WhatsApp at 7981614119 or use the Contact page. We’re happy to help with questions about a saree, an order or a delivery.", { exact: true }).waitFor();
  await context.close();
});

test("shows live blouse details and ranked, purchasable related products", async () => {
  const current = {
    ...productResponse.products[0],
    description: "A Narayanpet cotton saree. A longer second sentence should not appear in the summary.",
    attributes: {
      ...productResponse.products[0].attributes,
      fabric: "Cotton",
      regionalHandloom: "Narayanpet",
      craftTechnique: "Ikkat",
      blouseAvailability: "included",
    },
  };
  const makeRelated = (handle, overrides = {}) => ({
    ...current,
    id: `gid://shopify/Product/${handle}`,
    handle,
    title: `Related ${handle}`,
    images: [{ url: `https://images.example/${handle}.jpg`, altText: handle }],
    ...overrides,
  });
  const tradition = makeRelated("narayanpet-related", {
    attributes: { ...current.attributes, regionalHandloom: "Narayanpet" },
  });
  const weave = makeRelated("ikkat-related", {
    productType: "Dupatta",
    attributes: { ...current.attributes, regionalHandloom: null, craftTechnique: "Ikkat" },
  });
  const fabric = makeRelated("cotton-related", {
    productType: "Runner",
    attributes: { ...current.attributes, regionalHandloom: null, craftTechnique: null, fabric: "Cotton" },
  });
  const sameType = makeRelated("saree-related", {
    attributes: { ...current.attributes, regionalHandloom: null, craftTechnique: null, fabric: null },
  });
  const unavailable = makeRelated("unavailable-related", {
    attributes: { ...current.attributes, regionalHandloom: "Narayanpet" },
    variants: [{ ...current.variants[0], id: "gid://shopify/ProductVariant/unavailable", availableForSale: false }],
  });
  const catalog = { products: [current, sameType, fabric, unavailable, weave, tradition] };
  const { context, page, getDocumentNavigationCount } = await openProduct({ catalog });

  await page.locator(".shopify-product-summary").getByRole("heading", { name: "About the product" }).waitFor();
  await page.getByTestId("text-blouse-availability").getByText("Blouse Piece Included").waitFor();
  await page.getByTestId("text-checkout-note").getByText(
    "Price and availability are confirmed before payment; delivery is quoted at checkout.",
  ).waitFor();
  assert.equal(await page.locator(".shopify-product-information").count(), 0);
  assert.equal(await page.getByText("Current product details", { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => {
    const summary = document.querySelector('[data-testid="text-product-summary"]');
    const blouse = document.querySelector('[data-testid="text-blouse-availability"]');
    const buyButton = document.querySelector('[data-testid="button-add-shopify-to-cart"]');
    return Boolean(
      summary && blouse && buyButton &&
      (summary.compareDocumentPosition(buyButton) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      (blouse.compareDocumentPosition(buyButton) & Node.DOCUMENT_POSITION_FOLLOWING),
    );
  }), true, "about-product and blouse details should come before the add-to-bag button");
  await page.getByTestId("section-related-products").getByRole("heading", { name: "You May Also Like" }).waitFor();
  assert.match(await page.getByTestId("text-product-summary").innerText(), /A Narayanpet cotton saree\./);
  assert.doesNotMatch(await page.getByTestId("text-product-summary").innerText(), /longer second sentence/i);
  assert.deepEqual(
    await page.locator(".shopify-related-section .shopify-product-title h3").allTextContents(),
    ["Related narayanpet-related", "Related ikkat-related", "Related cotton-related", "Related saree-related"],
  );
  assert.equal(
    await page.locator(".shopify-related-section .shopify-product-img>img").first().evaluate((image) => getComputedStyle(image).objectFit),
    "contain",
  );
  assert.equal(
    await page.locator(".shopify-related-heading h2").evaluate((heading) => getComputedStyle(heading).textAlign),
    "left",
  );
  assert.equal(await page.getByTestId("card-shopify-unavailable-related").count(), 0);
  assert.match(
    await page.getByTestId("card-shopify-narayanpet-related").locator("a.shopify-card-link").getAttribute("href"),
    /Product\/narayanpet-related$/,
  );
  const beforeCardClickNavigations = getDocumentNavigationCount();
  await page.getByTestId("card-shopify-narayanpet-related").locator("a.shopify-card-link").click();
  await page.waitForURL(/\/Product\/narayanpet-related$/);
  await page.getByRole("heading", { name: "Related narayanpet-related", exact: true }).waitFor();
  assert.equal(getDocumentNavigationCount(), beforeCardClickNavigations, "recommended products should load without a document reload");
  await context.close();

  const mobile = await openProduct({ catalog, viewport: { width: 390, height: 844 } });
  await mobile.page.getByTestId("section-related-products").waitFor();
  assert.equal(await mobile.page.locator(".shopify-related-section .shopify-product-card").count(), 4);
  const mobileLayout = await mobile.page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(mobileLayout.scrollWidth <= mobileLayout.clientWidth + 1, "product page should fit the mobile viewport");
  await mobile.context.close();
});

test("product breadcrumb opens its Shopify collection", async () => {
  const silkProduct = {
    ...productResponse.products[0],
    collections: [{ id: "gid://shopify/Collection/silk", handle: "silk", title: "Silk" }],
  };
  const cottonProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/cotton-fixture",
    handle: "cotton-fixture",
    title: "Cotton handloom saree",
    attributes: { ...productResponse.products[0].attributes, fabric: "Cotton" },
    collections: [{ id: "gid://shopify/Collection/cotton", handle: "cotton", title: "Cotton" }],
    variants: [{
      ...productResponse.products[0].variants[0],
      id: "gid://shopify/ProductVariant/cotton-fixture",
    }],
  };
  const { context, page } = await openProduct({
    catalog: { products: [silkProduct, cottonProduct] },
  });
  const silkBreadcrumb = page.getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Silk", exact: true });

  assert.equal(await silkBreadcrumb.getAttribute("href"), "/Collections?collection=silk");
  await silkBreadcrumb.click();
  await page.waitForURL(/\/Collections\?collection=silk$/);
  await page.getByTestId("card-shopify-fixture-saree").waitFor();
  assert.equal(
    await page.locator("[data-testid^='card-shopify-']").count(),
    1,
    "the Silk breadcrumb should open a Silk-only collection page",
  );
  await context.close();
});

test("shows the merchant custom ID as Product code beside Colour", async () => {
  const product = {
    ...productResponse.products[0],
    customProductId: "KOU-2026-01",
  };
  const { context, page } = await openProduct({ catalog: { products: [product] } });
  const productCodeRow = page.getByTestId("product-code-row");
  await productCodeRow.waitFor();

  assert.equal(await productCodeRow.locator("dt").textContent(), "Product code");
  assert.equal(await productCodeRow.locator("dd").textContent(), "KOU-2026-01");
  const rowLayout = await page.locator(".shopify-attribute-strip").evaluate((list) => {
    const items = Array.from(list.querySelectorAll(".shopify-attribute-row > div"));
    const colour = items.find((item) => item.querySelector("dt")?.textContent === "Colour");
    const code = items.find((item) => item.querySelector("dt")?.textContent === "Product code");
    if (!colour || !code) return null;
    const colourRect = colour.getBoundingClientRect();
    const codeRect = code.getBoundingClientRect();
    return { colourTop: colourRect.top, codeTop: codeRect.top, colourLeft: colourRect.left, codeLeft: codeRect.left };
  });
  assert.ok(rowLayout, "colour and product code should both be shown");
  assert.ok(Math.abs(rowLayout.colourTop - rowLayout.codeTop) < 2, "product code should be beside Colour");
  assert.ok(rowLayout.codeLeft > rowLayout.colourLeft, "product code should occupy the right-side slot");
  await context.close();
});

test("shows blouse details only for sarees with configured availability", async () => {
  const dupatta = {
    ...productResponse.products[0],
    productType: "Dupatta",
    attributes: { ...productResponse.products[0].attributes, blouseAvailability: "included" },
  };
  const nonSaree = await openProduct({ catalog: { products: [dupatta] } });
  assert.equal(await nonSaree.page.getByTestId("text-blouse-availability").count(), 0);
  await nonSaree.context.close();

  const saree = {
    ...productResponse.products[0],
    attributes: { ...productResponse.products[0].attributes, blouseAvailability: null },
  };
  const unspecified = await openProduct({ catalog: { products: [saree] } });
  assert.equal(await unspecified.page.getByTestId("text-blouse-availability").count(), 0);
  await unspecified.context.close();
});

test("renders only known piece details, supports gallery selection, wishlist, and an available variant", async () => {
  const image = (label) => ({
    url: `https://cdn.shopify.com/s/files/1/999999999/products/fixture-${label.slice(1)}.jpg?v=1`,
    altText: label,
  });
  const product = {
    ...productResponse.products[0],
    title: "Narayanpet handloom saree",
    images: [image("#8b2d36"), image("#c2a36d")],
    collections: [{
      id: "gid://shopify/Collection/narayanpet",
      handle: "narayanpet",
      title: "Narayanpet",
      description: "Checks and bold borders woven by artisans in Telangana.",
    }],
    attributes: {
      fabric: "Cotton",
      regionalHandloom: "Narayanpet",
      craftTechnique: null,
      region: "Telangana",
      colour: null,
      blouseAvailability: "included",
    },
    productDetails: {
      fabricComposition: "100% pure cotton, no zari concept saree",
      sareeLength: "6.2 metres",
      blousePieceLength: "70 cm",
      borderDetails: "Traditional gap border",
      designPattern: "Small geometric motifs",
      washCareInstructions: "Gentle hand wash separately.",
      additionalInformation: "Slight colour variation may occur due to screen settings.",
    },
    variants: [
      { ...productResponse.products[0].variants[0], id: "gid://shopify/ProductVariant/unavailable", title: "Unavailable", availableForSale: false, quantityAvailable: 0 },
      { ...productResponse.products[0].variants[0], id: variantId, title: "Ready to wear", sku: "NK-01", availableForSale: true, quantityAvailable: 1 },
    ],
  };
  const { context, page } = await openProduct({ catalog: { products: [product] }, mockShopifyImages: true });
  const productAttribute = page.locator(".shopify-attribute-strip .shopify-attribute-row > div").first();
  await productAttribute.getByText("Product", { exact: true }).waitFor();
  assert.equal(await productAttribute.locator("dd").textContent(), "Cotton");
  assert.equal(
    await page.locator(".shopify-product-detail .shopify-gallery-main img.shopify-zoom-backdrop").count(),
    0,
    "the product gallery should not render a blurred duplicate behind the main photo",
  );
  assert.equal(
    await page.locator(".shopify-product-detail .shopify-zoom-image").evaluate((img) => getComputedStyle(img).objectFit),
    "contain",
    "the main product photo should remain fully visible with plain space around it",
  );
  assert.equal(
    await page.locator(".shopify-product-detail .shopify-zoom-image").evaluate((img) => getComputedStyle(img).objectPosition),
    "50% 0%",
    "the main product photo should align to the top of the desktop gallery frame",
  );
  assert.equal(
    await page.locator(".shopify-product-detail .shopify-gallery-main").evaluate((element) => getComputedStyle(element).backgroundColor),
    "rgba(0, 0, 0, 0)",
    "the gallery should not add a colored background behind the photo",
  );
  assert.equal(
    await page.locator(".shopify-product-detail .shopify-zoom-trigger").evaluate((element) => getComputedStyle(element).backgroundColor),
    "rgba(0, 0, 0, 0)",
    "the clickable photo surface should remain transparent",
  );
  const galleryGeometry = await page.locator(".shopify-product-detail .shopify-gallery-main").evaluate((frame) => {
    const image = frame.querySelector(".shopify-zoom-image");
    const hint = frame.querySelector(".shopify-zoom-hint");
    const previous = frame.querySelector(".shopify-gallery-arrow.is-prev");
    const frameRect = frame.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    const hintRect = hint.getBoundingClientRect();
    const hintStyle = getComputedStyle(hint);
    const previousRect = previous.getBoundingClientRect();
    const previousStyle = getComputedStyle(previous);
    return {
      frameHeight: frameRect.height,
      imageHeight: imageRect.height,
      frameX: frameRect.x,
      imageX: imageRect.x,
      hintBottom: hintStyle.bottom,
      hintRight: hintStyle.right,
      hintBottomGap: imageRect.bottom - hintRect.bottom,
      hintRightGap: imageRect.right - hintRect.right,
      hintZIndex: Number(hintStyle.zIndex),
      imageZIndex: Number(getComputedStyle(image).zIndex),
      previousCenterOffset: previousRect.top + previousRect.height / 2 - (imageRect.top + imageRect.height / 2),
    };
  });
  assert.ok(
    galleryGeometry.frameHeight <= galleryGeometry.imageHeight + 2,
    "the desktop gallery should fit the photo instead of stretching down beside product details",
  );
  assert.equal(galleryGeometry.hintBottom, "12px", "the view-detail control should sit near the bottom of the photo");
  assert.equal(galleryGeometry.hintRight, "12px", "the view-detail control should sit near the right edge of the photo");
  assert.ok(
    Math.abs(galleryGeometry.hintBottomGap - 12) <= 1 && Math.abs(galleryGeometry.hintRightGap - 12) <= 1,
    `the view-detail control should overlay the image at its bottom-right corner (bottom gap ${galleryGeometry.hintBottomGap}, right gap ${galleryGeometry.hintRightGap})`,
  );
  assert.ok(galleryGeometry.hintZIndex > galleryGeometry.imageZIndex, "the view-detail control should render above the image");
  assert.ok(
    Math.abs(galleryGeometry.previousCenterOffset) <= 1,
    `the previous-image control should align with the photo's vertical center (offset ${galleryGeometry.previousCenterOffset})`,
  );
  const footerLayout = await page.evaluate(() => {
    const grid = document.querySelector(".home-footer-grid");
    const logo = document.querySelector(".home-footer-logo");
    const company = document.querySelector('[aria-label="Our company"]');
    const quickLinks = document.querySelector('[aria-label="Quick links"]');
    const newsletter = document.querySelector(".home-footer-newsletter");
    const columns = [grid, logo, company, quickLinks, newsletter].map((element) => {
      const rect = element?.getBoundingClientRect();
      return rect ? { x: rect.x, width: rect.width } : null;
    });
    return {
      templateColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0,
      footerBackground: document.querySelector(".footer")
        ? getComputedStyle(document.querySelector(".footer")).backgroundColor
        : "",
      ...Object.fromEntries(["grid", "logo", "company", "quickLinks", "newsletter"].map((name, index) => [name, columns[index]])),
    };
  });
  assert.equal(footerLayout.templateColumns, 4, "the shared footer should keep its four-column desktop layout on the product page");
  assert.equal(footerLayout.footerBackground, "rgb(178, 34, 34)", "the shared footer should use the brand-red surface");
  assert.ok(footerLayout.logo?.width && footerLayout.logo.width <= 211, "the footer logo should stay at its intended size on product pages");
  assert.ok(
    footerLayout.company?.x > (footerLayout.logo?.x ?? Infinity) &&
      footerLayout.quickLinks?.x > footerLayout.company.x &&
      footerLayout.newsletter?.x > footerLayout.quickLinks.x,
    "footer links and newsletter should occupy separate desktop columns",
  );
  assert.equal(await page.getByTestId("text-quantity").innerText(), "1");
  assert.equal(await page.getByTestId("button-increase-quantity").isDisabled(), true);
  assert.match(await page.getByTestId("text-available-quantity").innerText(), /1 piece in stock/);
  assert.equal(await page.getByTestId("button-open-product-details").count(), 1);
  const stitchingContact = page.getByTestId("text-blouse-stitching-contact").getByRole("link", {
    name: "for blouse stitching reach us at 7981614119",
  });
  assert.equal(await stitchingContact.getAttribute("href"), "https://wa.me/917981614119");
  await page.getByTestId("button-open-product-details").click();
  const detailsDrawer = page.getByTestId("dialog-product-details");
  await detailsDrawer.waitFor();
  await detailsDrawer.getByRole("link", { name: /View the collection/ }).waitFor();
  await detailsDrawer.getByText("SKU · NK-01", { exact: true }).waitFor();
  await detailsDrawer.getByText("Checks and bold borders woven by artisans in Telangana.").waitFor();
  assert.equal(await page.getByTestId("text-fabric-composition").innerText(), "100% pure cotton, no zari concept saree");
  assert.equal(await page.locator(".shopify-attribute-strip").getByText("Telangana", { exact: true }).count(), 0);
  assert.match(
    await detailsDrawer.getByRole("link", { name: /View the collection/ }).getAttribute("href"),
    /Collections\?collection=narayanpet$/,
  );
  assert.equal(await page.getByText("70 cm").count(), 1);
  assert.equal(await page.getByText("Gentle hand wash separately.").count(), 1);
  const detailCopy = await detailsDrawer.innerText();
  assert.deepEqual(await detailsDrawer.locator(".shopify-details-list li").allTextContents(), [
    "Material: Cotton",
    "Blouse: Blouse Piece Included",
    "Length of saree: 6.2 metres · blouse piece: 70 cm",
    "Border details: Traditional gap border",
    "Design & pattern: Small geometric motifs",
    "Wash & Care: Gentle hand wash separately.",
    "Note: Slight colour variation may occur due to screen settings.",
    "Region: Telangana",
  ]);
  const languageSelect = page.getByTestId("select-language");
  await languageSelect.selectOption("te");
  assert.equal(await page.locator(".shopify-attribute-strip dt").filter({ hasText: "నూలు కూర్పు" }).count(), 1);
  assert.equal(
    await detailsDrawer.locator(".shopify-details-list li").nth(3).innerText(),
    "అంచు వివరాలు: Traditional gap border",
  );
  assert.equal(
    await detailsDrawer.locator(".shopify-details-list li").nth(4).innerText(),
    "డిజైన్ మరియు నమూనా: Small geometric motifs",
  );
  await languageSelect.selectOption("hi");
  assert.equal(await page.locator(".shopify-attribute-strip dt").filter({ hasText: "कपड़े की संरचना" }).count(), 1);
  assert.equal(
    await detailsDrawer.locator(".shopify-details-list li").nth(3).innerText(),
    "बॉर्डर का विवरण: Traditional gap border",
  );
  assert.equal(
    await detailsDrawer.locator(".shopify-details-list li").nth(4).innerText(),
    "डिज़ाइन और पैटर्न: Small geometric motifs",
  );
  await languageSelect.selectOption("en");
  assert.doesNotMatch(detailCopy, /100% cotton|Regional handloom|Narayanpet:|Colour:/);
  assert.equal(await page.getByText("Pure", { exact: true }).count(), 0);
  assert.equal(await page.locator(".shopify-attribute-strip dd").allTextContents().then((items) => items.includes("")), false);
  await page.keyboard.press("Escape");
  assert.equal(await page.getByTestId("dialog-product-details").count(), 0);

  const mobile = await openProduct({
    catalog: { products: [product] },
    viewport: { width: 390, height: 844 },
    mockShopifyImages: true,
  });
  await mobile.page.getByTestId("button-open-product-details").click();
  const mobileDrawer = mobile.page.getByTestId("dialog-product-details");
  await mobileDrawer.waitFor();
  const mobileDrawerLayout = await mobile.page.evaluate(() => ({
    drawerWidth: document.querySelector("[data-testid='dialog-product-details']")?.getBoundingClientRect().width ?? 0,
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
  }));
  assert.ok(mobileDrawerLayout.drawerWidth <= mobileDrawerLayout.viewportWidth + 1, "details drawer should fit the mobile viewport");
  assert.ok(mobileDrawerLayout.documentWidth <= mobileDrawerLayout.viewportWidth + 1, "details drawer should not cause horizontal page overflow");
  await mobile.page.getByRole("button", { name: "Close product details" }).click();
  assert.equal(
    new URL(await mobile.page.locator(".shopify-zoom-image").getAttribute("src")).searchParams.get("width"),
    "1200",
    "the product page should use a responsive preview image",
  );
  await mobile.page.getByRole("button", { name: "Show product photo 1 of 2" }).click();
  const mobileZoomDialog = mobile.page.getByRole("dialog", { name: "Product photo enlarged" });
  await mobileZoomDialog.waitFor();
  await mobile.page.waitForFunction(() => {
    const image = document.querySelector(".shopify-zoom-viewport img");
    return Boolean(image && image.getBoundingClientRect().width > 0);
  });
  assert.equal(
    new URL(await mobileZoomDialog.locator(".shopify-zoom-viewport img").getAttribute("src")).searchParams.get("width"),
    null,
    "the full viewer should request the original image URL",
  );
  const mobileImageDimensions = await mobileZoomDialog.locator(".shopify-zoom-viewport img").evaluate(async (img) => {
    await img.decode();
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      objectFit: getComputedStyle(img).objectFit,
      displayAspect: img.getBoundingClientRect().width / img.getBoundingClientRect().height,
    };
  });
  assert.deepEqual(
    { width: mobileImageDimensions.width, height: mobileImageDimensions.height, objectFit: mobileImageDimensions.objectFit },
    { width: 720, height: 960, objectFit: "contain" },
  );
  assert.ok(Math.abs(mobileImageDimensions.displayAspect - 0.75) < 0.01, "mobile viewer should preserve the original photo aspect ratio");
  await mobileZoomDialog.getByTestId("product-image-zoom-count").waitFor();
  const mobileZoomLayout = await mobile.page.evaluate(() => {
    const zoomButton = document.querySelector(".shopify-zoom-buttons button");
    const slider = document.querySelector(".shopify-zoom-slider");
    const buttonBounds = zoomButton?.getBoundingClientRect();
    return {
      buttonWidth: buttonBounds?.width ?? 0,
      buttonHeight: buttonBounds?.height ?? 0,
      sliderWidth: slider?.getBoundingClientRect().width ?? 0,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
    };
  });
  assert.ok(mobileZoomLayout.buttonWidth >= 44 && mobileZoomLayout.buttonHeight >= 44, "zoom buttons should be comfortable touch targets");
  assert.ok(mobileZoomLayout.sliderWidth > 0, "the mobile zoom slider should remain visible");
  assert.ok(mobileZoomLayout.documentWidth <= mobileZoomLayout.viewportWidth + 1, "zoom controls should not cause horizontal page overflow");
  if (process.env.PRODUCT_VIEWER_SCREENSHOT_DIR) {
    await mkdir(process.env.PRODUCT_VIEWER_SCREENSHOT_DIR, { recursive: true });
    await mobile.page.screenshot({
      path: join(process.env.PRODUCT_VIEWER_SCREENSHOT_DIR, "product-viewer-mobile.png"),
      animations: "disabled",
    });
  }
  const mobileZoomLevel = mobile.page.getByTestId("product-image-zoom-level");
  const mobileZoomViewport = mobile.page.locator(".shopify-zoom-viewport");
  await mobileZoomViewport.evaluate((viewport) => {
    Object.defineProperty(viewport, "setPointerCapture", { value: () => {}, configurable: true });
    const rect = viewport.getBoundingClientRect();
    const send = (type, pointerId, clientX, clientY = rect.top + rect.height / 2) => viewport.dispatchEvent(new PointerEvent(type, {
      pointerId,
      pointerType: "touch",
      clientX,
      clientY,
      button: 0,
      bubbles: true,
      cancelable: true,
    }));
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    send("pointerdown", 31, x, y); send("pointerup", 31, x, y);
    send("pointerdown", 32, x, y); send("pointerup", 32, x, y);
  });
  assert.equal(await mobileZoomLevel.innerText(), "200%", "a mobile double-tap should zoom at the tap location");
  await mobile.page.setViewportSize({ width: 844, height: 390 });
  await mobile.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const landscapeZoomLayout = await mobile.page.evaluate(() => {
    const bounds = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height } : null;
    };
    return {
      viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
      close: bounds(".shopify-zoom-close"),
      image: bounds(".shopify-zoom-viewport"),
      controls: bounds(".shopify-zoom-controls"),
      caption: bounds(".shopify-zoom-dialog > p"),
    };
  });
  for (const [name, rect] of Object.entries({
    close: landscapeZoomLayout.close,
    image: landscapeZoomLayout.image,
    controls: landscapeZoomLayout.controls,
    caption: landscapeZoomLayout.caption,
  })) {
    assert.ok(rect, `${name} should remain rendered after rotating to landscape`);
    assert.ok(rect.left >= 0 && rect.right <= landscapeZoomLayout.viewport.width + 1, `${name} should fit the landscape width`);
    assert.ok(rect.top >= 0 && rect.bottom <= landscapeZoomLayout.viewport.height + 1, `${name} should fit the landscape height`);
  }
  assert.equal(await mobileZoomLevel.innerText(), "200%", "rotating should preserve the current zoom level");
  await mobile.page.setViewportSize({ width: 390, height: 844 });
  await mobile.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await mobileZoomLevel.innerText(), "200%", "returning to portrait should preserve the current zoom level");
  await mobile.page.getByRole("button", { name: "Reset zoom" }).click();
  await mobileZoomViewport.evaluate((viewport) => {
    const rect = viewport.getBoundingClientRect();
    const x = rect.left + rect.width * .7;
    const y = rect.top + rect.height / 2;
    Object.defineProperty(viewport, "setPointerCapture", { value: () => {}, configurable: true });
    const send = (type, clientX) => viewport.dispatchEvent(new PointerEvent(type, {
      pointerId: 33,
      pointerType: "touch",
      clientX,
      clientY: y,
      button: 0,
      bubbles: true,
      cancelable: true,
    }));
    send("pointerdown", x);
    send("pointermove", x - 70);
    send("pointerup", x - 70);
  });
  assert.equal(await mobile.page.getByTestId("product-image-zoom-count").innerText(), "2 / 2", "a horizontal swipe should switch photos inside the viewer");
  assert.equal(await mobileZoomLevel.innerText(), "100%", "switching photos should reset zoom");
  await mobile.page.keyboard.press("Escape");
  assert.equal(await mobileZoomDialog.count(), 0);
  const mainImageTrigger = mobile.page.getByRole("button", { name: "Enlarge product photo 2 of 2" });
  await mainImageTrigger.click();
  await mobileZoomDialog.waitFor();
  assert.equal(await mobile.page.getByTestId("product-image-zoom-count").innerText(), "2 / 2", "the main image should open the full viewer");
  await mobile.page.keyboard.press("Escape");
  assert.equal(await mainImageTrigger.evaluate((button) => button === document.activeElement), true);
  await mobile.context.close();

  const secondThumbnail = page.getByRole("button", { name: "Show product photo 2 of 2" });
  await secondThumbnail.click();
  const zoomDialog = page.getByRole("dialog", { name: "Product photo enlarged" });
  await zoomDialog.waitFor();
  const desktopImageDimensions = await zoomDialog.locator(".shopify-zoom-viewport img").evaluate(async (img) => {
    await img.decode();
    const bounds = img.getBoundingClientRect();
    return { width: img.naturalWidth, height: img.naturalHeight, objectFit: getComputedStyle(img).objectFit, displayAspect: bounds.width / bounds.height };
  });
  assert.deepEqual(
    { width: desktopImageDimensions.width, height: desktopImageDimensions.height, objectFit: desktopImageDimensions.objectFit },
    { width: 720, height: 960, objectFit: "contain" },
  );
  assert.ok(Math.abs(desktopImageDimensions.displayAspect - 0.75) < 0.01, "desktop viewer should preserve the original photo aspect ratio");
  assert.equal(await page.getByTestId("product-image-zoom-count").innerText(), "2 / 2");
  assert.equal(
    new URL(await zoomDialog.locator(".shopify-zoom-viewport img").getAttribute("src")).searchParams.get("width"),
    null,
    "the viewer should load the full-size source rather than a preview rendition",
  );
  const zoomLevel = page.getByTestId("product-image-zoom-level");
  assert.equal(await zoomLevel.innerText(), "100%");
  if (process.env.PRODUCT_VIEWER_SCREENSHOT_DIR) {
    await mkdir(process.env.PRODUCT_VIEWER_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(process.env.PRODUCT_VIEWER_SCREENSHOT_DIR, "product-viewer-desktop.png"),
      animations: "disabled",
    });
  }
  await zoomDialog.getByRole("button", { name: "Next product photo" }).click();
  assert.equal(await page.getByTestId("product-image-zoom-count").innerText(), "1 / 2");
  assert.equal(await zoomLevel.innerText(), "100%", "changing photos should reset zoom");
  await zoomDialog.getByRole("button", { name: "Previous product photo" }).click();
  assert.equal(await page.getByTestId("product-image-zoom-count").innerText(), "2 / 2");
  await page.getByRole("button", { name: "Zoom in" }).click();
  assert.equal(await zoomLevel.innerText(), "125%");
  await page.getByRole("button", { name: "Zoom out" }).click();
  assert.equal(await zoomLevel.innerText(), "100%");
  const zoomSlider = page.getByTestId("product-image-zoom-slider");
  await zoomSlider.focus();
  await zoomSlider.press("ArrowRight");
  assert.equal(await zoomLevel.innerText(), "105%");
  assert.equal(await zoomSlider.getAttribute("aria-valuetext"), "105%");
  assert.equal(await page.getByTestId("product-image-zoom-count").innerText(), "2 / 2", "slider arrow keys should not change gallery photos");
  await page.getByRole("button", { name: "Reset zoom" }).click();
  assert.equal(await zoomLevel.innerText(), "100%");
  const zoomViewport = page.locator(".shopify-zoom-viewport");
  const zoomBounds = await zoomViewport.boundingBox();
  assert.ok(zoomBounds);
  await page.mouse.move(zoomBounds.x + 12, zoomBounds.y + 12);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => document.querySelector("[data-testid='product-image-zoom-level']")?.textContent === "120%");
  assert.equal(await zoomLevel.innerText(), "120%");
  await page.getByRole("button", { name: "Reset zoom" }).click();
  assert.equal(await zoomLevel.innerText(), "100%");
  await page.mouse.dblclick(zoomBounds.x + 12, zoomBounds.y + 12);
  assert.equal(await zoomLevel.innerText(), "200%");
  const zoomImage = zoomViewport.locator("img");
  const beforeDrag = await zoomImage.boundingBox();
  assert.ok(beforeDrag);
  const dragStartX = zoomBounds.x + zoomBounds.width / 2;
  const dragStartY = zoomBounds.y + zoomBounds.height / 2;
  await page.mouse.move(dragStartX, dragStartY);
  await page.mouse.down();
  await page.mouse.move(dragStartX + 10, dragStartY - 1200, { steps: 4 });
  await page.mouse.up();
  const afterDrag = await zoomImage.boundingBox();
  assert.ok(afterDrag && afterDrag.y < beforeDrag.y, "a mouse drag should pan the zoomed image");
  const panOffsetY = await zoomImage.evaluate((img) => {
    const match = img.style.transform.match(/translate3d\([^,]+,\s*(-?[\d.]+)px,/);
    return match ? Number(match[1]) : Number.NaN;
  });
  assert.ok(panOffsetY < -40, "dragging should update the image pan offset");
  assert.ok(Math.abs(panOffsetY) <= zoomBounds.height / 2 + 2, "dragging should clamp the pan offset to the fitted image bounds");
  await page.getByRole("button", { name: "Reset zoom" }).click();
  assert.equal(await zoomLevel.innerText(), "100%");
  await zoomViewport.evaluate((viewport) => {
    const rect = viewport.getBoundingClientRect();
    Object.defineProperty(viewport, "setPointerCapture", { value: () => {}, configurable: true });
    const sendPointer = (type, pointerId, clientX) => viewport.dispatchEvent(new PointerEvent(type, {
      pointerId,
      pointerType: "touch",
      clientX,
      clientY: rect.top + rect.height / 2,
      button: 0,
      bubbles: true,
      cancelable: true,
    }));
    const center = rect.left + rect.width / 2;
    sendPointer("pointerdown", 11, center - 50);
    sendPointer("pointerdown", 12, center + 50);
    sendPointer("pointermove", 12, center + 100);
    sendPointer("pointerup", 11, center - 50);
    sendPointer("pointerup", 12, center + 100);
  });
  assert.equal(await zoomLevel.innerText(), "150%");
  await page.getByRole("button", { name: "Reset zoom" }).click();
  assert.equal(await zoomLevel.innerText(), "100%");
  await page.keyboard.press("Escape");
  assert.equal(await zoomDialog.count(), 0);
  assert.equal(await secondThumbnail.evaluate((button) => button === document.activeElement), true, "closing the viewer should restore focus to its opener");
  assert.equal(await page.locator(".shopify-variant-select option:disabled").count(), 1);
  assert.equal(await page.getByTestId("button-add-shopify-to-cart").isDisabled(), false);

  await page.getByTestId("button-wishlist-shopify-detail").click();
  await page.getByTestId("button-wishlist-shopify-detail").getAttribute("aria-pressed").then((value) => assert.equal(value, "true"));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("kq-wish") || "[]").length), 1);
  await context.close();

  const missing = { ...product, collections: [], productDetails: undefined, attributes: { ...product.attributes, fabric: null, regionalHandloom: null, craftTechnique: null, region: null, colour: null, blouseAvailability: null } };
  const blank = await openProduct({ catalog: { products: [missing] } });
  await blank.page.getByTestId("button-open-product-details").click();
  await blank.page.getByTestId("dialog-product-details").waitFor();
  await blank.page.getByText("Product-specific specifications have not been added yet.").waitFor();
  assert.equal(await blank.page.locator(".shopify-details-list").count(), 0);
  assert.equal(await blank.page.locator(".shopify-details-collection").count(), 0);
  assert.equal(await blank.page.locator(".shopify-attribute-strip").count(), 0);
  await blank.page.getByRole("button", { name: "Close product details" }).click();
  await blank.context.close();
});

test("shows product stock separately from bag quantity and keeps Buy now full width on mobile", async () => {
  const savedCart = { id: "gid://shopify/Cart/stock-display", totalQuantity: 2 };
  const cart = {
    ...cartResponse,
    id: savedCart.id,
    totalQuantity: 2,
    lines: [{ ...cartResponse.lines[0], quantity: 2 }],
  };
  const { context, page } = await openProduct({
    savedCart,
    cart,
    viewport: { width: 390, height: 844 },
  });

  assert.equal(
    await page.getByTestId("text-available-quantity").innerText(),
    "5 pieces in stock. 2 pieces already in your bag; 3 more can be added.",
  );
  const buyNow = page.getByTestId("button-buy-shopify-now");
  await buyNow.waitFor();
  const actionWidths = await buyNow.evaluate((button) => ({
    button: button.getBoundingClientRect().width,
    actions: button.parentElement.getBoundingClientRect().width,
  }));
  assert.ok(Math.abs(actionWidths.button - actionWidths.actions) < 1, "Buy now should span the full mobile action width");
  await page.getByTestId("select-language").selectOption("te");
  await page.waitForFunction(() =>
    document.querySelector("[data-testid='text-available-quantity']")?.textContent?.trim() ===
      "స్టాక్‌లో 5 వస్తువులు ఉన్నాయి. మీ సంచిలో ఇప్పటికే 2 వస్తువులు ఉన్నాయి; మరో 3 చేర్చవచ్చు.",
  );
  await page.waitForFunction(() =>
    document.querySelector("[data-testid='button-buy-shopify-now']")?.textContent?.trim() === "ఇప్పుడే కొనండి",
  );
  await page.getByTestId("select-language").selectOption("hi");
  await page.waitForFunction(() =>
    document.querySelector("[data-testid='text-available-quantity']")?.textContent?.trim() ===
      "स्टॉक में 5 वस्तुएँ हैं। 2 वस्तुएँ पहले से आपके बैग में हैं; 3 और जोड़ी जा सकती हैं।",
  );
  await page.waitForFunction(() =>
    document.querySelector("[data-testid='button-buy-shopify-now']")?.textContent?.trim() === "अभी खरीदें",
  );

  await page.getByTestId("button-increase-quantity").click();
  await page.getByTestId("button-increase-quantity").click();
  assert.equal(await page.getByTestId("text-quantity").innerText(), "3");
  assert.equal(await page.getByTestId("button-increase-quantity").isDisabled(), true);
  await context.close();
});

test("renders multiple product colours inline while retaining list semantics", async () => {
  const catalog = {
    products: [{
      ...productResponse.products[0],
      attributes: {
        ...productResponse.products[0].attributes,
        colour: '["Olive green","Green"]',
      },
    }],
  };
  const { context, page } = await openProduct({ catalog });
  const colourList = page.locator(".shopify-colour-values");
  await colourList.waitFor();
  assert.deepEqual(await colourList.locator("li").allTextContents(), ["Olive green", "Green"]);
  const layout = await colourList.evaluate((element) => {
    const style = getComputedStyle(element);
    return { display: style.display, flexWrap: style.flexWrap, listRole: element.tagName };
  });
  assert.deepEqual(layout, { display: "flex", flexWrap: "wrap", listRole: "UL" });
  assert.doesNotMatch(await page.locator(".shopify-attribute-strip").innerText(), /\["Olive green"/);
  await context.close();
});

async function openCart({
  savedCart,
  viewport = { width: 1280, height: 900 },
  mutationDelay = 0,
  discountAmountOnApply = "125.00",
}) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((cart) => localStorage.setItem("kq-shopify-cart", JSON.stringify(cart)), savedCart);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("[shopify-browser-page-error]", error.stack ?? error.message));
  const requests = [];
  let currentCart = {
    ...cartResponse,
    id: savedCart.id,
    lines: savedCart.lines ?? [{
      ...cartResponse.lines[0],
      quantity: savedCart.totalQuantity ?? cartResponse.totalQuantity,
    }],
  };
  const refreshTotals = () => {
    currentCart.totalQuantity = currentCart.lines.reduce((sum, line) => sum + line.quantity, 0);
    const subtotal = currentCart.lines.reduce(
      (sum, line) => sum + Number(line.unitPrice) * line.quantity,
      0,
    );
    currentCart.subtotalAmount = subtotal.toFixed(2);
    currentCart.totalAmount = (subtotal - Number(currentCart.discountAmount || 0)).toFixed(2);
  };
  refreshTotals();
  await page.route("**/api/shopify/cart**", async (route) => {
    const request = route.request();
    const method = request.method();
    if (method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(currentCart),
      });
      return;
    }
    const body = request.postDataJSON();
    requests.push({ method, url: new URL(request.url()).pathname, body });
    if (mutationDelay > 0) await new Promise((resolve) => setTimeout(resolve, mutationDelay));
    if (method === "PATCH") {
      for (const update of body.lines) {
        const line = currentCart.lines.find((item) => item.id === update.id);
        if (line) line.quantity = update.quantity;
      }
    } else if (method === "POST" && request.url().includes("/remove-lines")) {
      currentCart.lines = currentCart.lines.filter((line) => !body.lineIds.includes(line.id));
    } else if (method === "POST" && request.url().includes("/discount-codes")) {
      currentCart.discountCodes = body.discountCodes.map((code) => ({ code, applicable: true }));
      currentCart.discountAmount = body.discountCodes.length ? discountAmountOnApply : "0.00";
    }
    refreshTotals();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(currentCart),
    });
  });
  await page.goto(`${origin}${fixtureUrl}?screen=cart`);
  await page.getByRole("heading", { name: "Kanchipuram silk saree" }).waitFor({ timeout: 5000 });
  return { context, page, requests, getCurrentCart: () => currentCart };
}

async function openCheckout({
  savedCart,
  viewport = { width: 1280, height: 900 },
  onCartRequest,
  onQuoteRequest,
  onShippingOptionRequest,
  onPaymentSessionRequest,
  onPaymentStatusRequest,
  returnOrderId,
  holdCashfreeCheckout = false,
  marketingConsent = false,
  onPixelLoad,
  consentBanner = false,
} = {}) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((cart) => localStorage.setItem("kq-shopify-cart", JSON.stringify(cart)), savedCart);
  if (marketingConsent) {
    await context.addInitScript(() => localStorage.setItem("kq-marketing-consent-v1", "accepted"));
  }
  if (onPixelLoad) {
    await context.route("https://connect.facebook.net/en_US/fbevents.js", onPixelLoad);
  }
  await context.addInitScript((holdCheckout) => {
    window.__cashfreeCalls = [];
    window.Cashfree = (options) => ({
      checkout: async (checkoutOptions) => {
        window.__cashfreeCalls.push({ mode: options.mode, ...checkoutOptions });
        if (holdCheckout) {
          return new Promise((resolve) => { window.__cashfreeCheckoutResolver = resolve; });
        }
        return {};
      },
    });
  }, holdCashfreeCheckout);
  const page = await context.newPage();
  await page.route("**/api/shopify/cart**", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    await onCartRequest(route);
  });
  await page.route("**/api/shopify/countries**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        countries: [
          { isoCode: "IN", name: "India" },
          { isoCode: "US", name: "United States" },
        ],
      }),
    });
  });
  if (onQuoteRequest) {
    await page.route("**/api/shopify/checkout/quote", (route) => onQuoteRequest(route));
  }
  if (onShippingOptionRequest) {
    await page.route("**/api/shopify/checkout/shipping-option", (route) => onShippingOptionRequest(route));
  }
  if (onPaymentSessionRequest) {
    await page.route("**/api/shopify/checkout/payment-session", (route) => onPaymentSessionRequest(route));
  }
  if (onPaymentStatusRequest) {
    await page.route("**/api/shopify/checkout/payment-status**", (route) => onPaymentStatusRequest(route));
  }
  const returnQuery = returnOrderId ? `&cashfree_order_id=${encodeURIComponent(returnOrderId)}` : "";
  await page.goto(`${origin}${fixtureUrl}?screen=checkout${returnQuery}${consentBanner ? "&consentBanner=1" : ""}`);
  return { context, page };
}

test("InitiateCheckout sends Shopify item quantities and INR totals after consent", async () => {
  let pixelLoads = 0;
  const { context, page } = await openCheckout({
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    marketingConsent: true,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPixelLoad: async (route) => {
      pixelLoads += 1;
      await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    },
  });
  await page.getByTestId("button-submit-checkout-details").waitFor();
  await page.waitForFunction(() => window.fbq?.queue?.some((entry) => entry[0] === "track" && entry[1] === "InitiateCheckout"));
  assert.equal(pixelLoads, 1);
  const tracking = await page.evaluate(() => window.fbq?.queue?.find((entry) => entry[0] === "track" && entry[1] === "InitiateCheckout"));
  assert.equal(tracking[2].content_ids[0], productResponse.products[0].id);
  assert.equal(tracking[2].contents[0].quantity, 1);
  assert.equal(tracking[2].currency, "INR");
  assert.equal(tracking[2].value, 1250);
  await context.close();
});

test("InitiateCheckout retries when marketing consent is accepted after checkout opens", async () => {
  let pixelLoads = 0;
  const { context, page } = await openCheckout({
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    consentBanner: true,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPixelLoad: async (route) => {
      pixelLoads += 1;
      await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    },
  });
  await page.getByTestId("button-submit-checkout-details").waitFor();
  assert.equal(await page.evaluate(() => window.fbq), undefined);

  await page.getByRole("button", { name: "Allow" }).click();
  await page.waitForFunction(() => window.fbq?.queue?.some((entry) => entry[0] === "track" && entry[1] === "InitiateCheckout"));
  assert.equal(pixelLoads, 1);
  const tracking = await page.evaluate(() => window.fbq?.queue?.find((entry) => entry[0] === "track" && entry[1] === "InitiateCheckout"));
  assert.equal(tracking[2].content_ids[0], productResponse.products[0].id);
  assert.equal(tracking[2].contents[0].quantity, 1);
  assert.equal(tracking[2].currency, "INR");
  assert.equal(tracking[2].value, 1250);
  await context.close();
});

test("Marketing consent uses the approved copy and No, thanks rejects tracking", async () => {
  let pixelLoads = 0;
  const { context, page } = await openCheckout({
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    consentBanner: true,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPixelLoad: async (route) => {
      pixelLoads += 1;
      await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    },
  });
  const panel = page.getByTestId("panel-marketing-consent");
  await panel.waitFor();
  await panel.getByRole("heading", { name: "Help us reach more saree lovers" }).waitFor();
  await panel.getByText(
    "With your permission, we use Meta cookies, hashed contact details and limited order details to measure how our ads perform. We never send your delivery address or payment details.",
    { exact: true },
  ).waitFor();
  assert.deepEqual(await panel.locator(".marketing-consent-actions button").allTextContents(), ["Allow", "No, thanks"]);

  await panel.getByRole("button", { name: "No, thanks" }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem("kq-marketing-consent-v1")), "rejected");
  assert.equal(await page.getByTestId("panel-marketing-consent").count(), 0);
  assert.equal(pixelLoads, 0);
  await context.close();
});

test("PageView is sent once per page after consent and never for admin pages", async () => {
  const { context, page } = await openCheckout({
    consentBanner: true,
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPixelLoad: (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  });
  const pageViews = () => page.evaluate(() => (window.fbq?.queue ?? []).filter((entry) => entry[0] === "track" && entry[1] === "PageView").length);
  await page.getByRole("button", { name: "Allow" }).click();
  await page.waitForFunction(() => window.fbq?.queue?.some((entry) => entry[1] === "PageView"));
  assert.equal(await pageViews(), 1);
  assert.equal(await page.evaluate(() => window.fbq.disablePushState), true);
  await page.evaluate(() => history.pushState({}, "", "/admin/products?screen=checkout&consentBanner=1"));
  await page.waitForTimeout(200);
  assert.equal(await pageViews(), 1);
  await page.evaluate(() => history.pushState({}, "", "/next-page?screen=checkout&consentBanner=1"));
  await page.waitForFunction(() => window.fbq.queue.filter((entry) => entry[1] === "PageView").length === 2);
  await context.close();
});

test("Purchase uses the server-confirmed shared event ID and requires browser consent", async () => {
  const orderId = "verified-order-987";
  const purchaseEvent = {
    eventId: `purchase_${orderId}`,
    currencyCode: "INR",
    value: 1370,
    contents: [{ id: productResponse.products[0].id, quantity: 1, itemPrice: 1250 }],
    contentIds: [productResponse.products[0].id],
    numItems: 1,
  };
  const statusResponse = {
    orderId,
    status: "shopify_synced",
    paymentStatus: "PAID",
    orderRecorded: true,
    shopifyOrderName: "#1001",
    purchaseEvent,
    purchaseTrackingStatus: "sent",
  };
  const onPaymentStatusRequest = (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(statusResponse),
  });

  let rejectedContextPixelLoads = 0;
  const rejected = await openCheckout({
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    returnOrderId: orderId,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPaymentStatusRequest,
    onPixelLoad: async (route) => {
      rejectedContextPixelLoads += 1;
      await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    },
  });
  await rejected.page.getByText("#1001", { exact: true }).waitFor();
  assert.equal(rejectedContextPixelLoads, 0);
  await rejected.context.close();

  let consentedContextPixelLoads = 0;
  const consented = await openCheckout({
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    returnOrderId: orderId,
    marketingConsent: true,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPaymentStatusRequest,
    onPixelLoad: async (route) => {
      consentedContextPixelLoads += 1;
      await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    },
  });
  await consented.page.waitForFunction(() => window.fbq?.queue?.some((entry) => entry[0] === "track" && entry[1] === "Purchase"));
  assert.equal(consentedContextPixelLoads, 1);
  const tracking = await consented.page.evaluate(() => window.fbq?.queue?.find((entry) => entry[0] === "track" && entry[1] === "Purchase"));
  assert.equal(tracking[2].value, 1370);
  assert.equal(tracking[2].currency, "INR");
  assert.equal(tracking[3].eventID, purchaseEvent.eventId);
  await consented.context.close();
});

test("shows Shopify quantity errors and keeps the saved bag visible", async () => {
  const savedCart = { id: "gid://shopify/Cart/already-saved", totalQuantity: 1 };
  const { context, page } = await openCart({ savedCart });
  let mutation;
  await page.route("**/api/shopify/cart**", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    mutation = route.request().postDataJSON();
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: "This item is no longer available." }),
    });
  });

  await page.getByTestId("button-increase-quantity").click();
  await page.getByRole("alert").getByText(/This item is no longer available/).waitFor();

  assert.deepEqual(mutation, {
    cartId: savedCart.id,
    lines: [{ id: cartResponse.lines[0].id, quantity: 2 }],
  });
  assert.equal(await page.getByTestId("text-quantity").innerText(), "1");
  assert.equal(await page.getByRole("heading", { name: "Kanchipuram silk saree" }).isVisible(), true);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("kq-shopify-cart"))),
    savedCart,
  );
  await context.close();
});

test("shows an out-of-stock overlay only when every product variant is unavailable", async () => {
  const image = {
    url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Crect width='8' height='8' fill='%23b22222'/%3E%3C/svg%3E",
    altText: "Maroon handloom",
  };
  const soldOutProduct = {
    ...productResponse.products[0],
    handle: "sold-out-saree",
    title: "Sold out saree",
    images: [image],
    variants: productResponse.products[0].variants.map((variant) => ({
      ...variant,
      availableForSale: false,
    })),
  };
  const availableProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/available",
    handle: "available-saree",
    title: "Available saree",
    images: [image],
  };
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products: [soldOutProduct, availableProduct] }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=collections`);

  const soldOutCard = page.locator('[data-testid="card-shopify-sold-out-saree"]');
  const soldOutOverlay = soldOutCard.locator(".shopify-oos-overlay");
  await soldOutOverlay.getByText("Out of stock", { exact: true }).waitFor();
  assert.equal(await soldOutCard.locator(".shopify-product-badge").count(), 0);
  const overlayBounds = await soldOutOverlay.boundingBox();
  const thumbnailBounds = await soldOutCard.locator(".shopify-product-img").boundingBox();
  assert.ok(overlayBounds && thumbnailBounds);
  assert.ok(Math.abs(overlayBounds.width - thumbnailBounds.width) <= 3);
  assert.ok(Math.abs(overlayBounds.height - thumbnailBounds.height) <= 3);

  const availableCard = page.locator('[data-testid="card-shopify-available-saree"]');
  assert.equal(await availableCard.locator(".shopify-oos-overlay").count(), 0);
  await context.close();
});

test("uses responsive Shopify CDN renditions on product cards", async () => {
  const image = {
    url: "https://cdn.shopify.com/s/files/1/1234/5678/files/card-image.jpg?v=1",
    altText: "Handloom saree",
  };
  const product = {
    ...productResponse.products[0],
    handle: "responsive-image-saree",
    title: "Responsive image saree",
    images: [image],
  };
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products: [product] }),
  }));
  await page.route("https://cdn.shopify.com/**", (route) => route.fulfill({
    status: 200,
    contentType: "image/svg+xml",
    body: "<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><rect width='8' height='8' fill='#b22222'/></svg>",
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=collections`);

  const cardImage = page.locator('[data-testid="card-shopify-responsive-image-saree"] .shopify-product-img img');
  await cardImage.waitFor();
  assert.match(await cardImage.getAttribute("src"), /[?&]width=540(?:&|$)/);
  assert.equal(
    await cardImage.getAttribute("sizes"),
    "(max-width: 900px) 50vw, min(25vw, 285px)",
  );
  const srcSet = await cardImage.getAttribute("srcset");
  assert.ok(srcSet);
  assert.deepEqual(
    Array.from(srcSet.matchAll(/[?&]width=(\d+)\s+(\d+)w/g), (match) => Number(match[1])),
    [360, 540, 720, 960],
  );
  await cardImage.evaluate((image) => image.decode());
  const selectedWidth = await cardImage.evaluate(
    (image) => new URL(image.currentSrc).searchParams.get("width"),
  );
  assert.equal(selectedWidth, "540");
  await context.close();
});

test("hides Shopify's placeholder variant title from shoppers", async () => {
  const product = await openProduct();
  assert.equal(await product.page.locator(".shopify-variant-select").count(), 0);
  assert.equal(await product.page.getByText("Default Title").count(), 0);
  await product.context.close();

  const savedCart = { id: "gid://shopify/Cart/default-title-cart", totalQuantity: 1 };
  const cart = await openCart({ savedCart });
  assert.equal(await cart.page.locator(".cart-variant").count(), 0);
  assert.equal(await cart.page.getByText("Default Title").count(), 0);
  await cart.context.close();

  const checkout = await openCheckout({
    savedCart,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...cartResponse, id: savedCart.id }),
    }),
  });
  await checkout.page.getByTestId("button-submit-checkout-details").waitFor();
  assert.equal(await checkout.page.getByText("Default Title").count(), 0);
  await checkout.context.close();
});

test("shows Shopify cart user errors without clearing the shopper's saved bag", async () => {
  const savedCart = { id: "gid://shopify/Cart/already-saved", totalQuantity: 2 };
  const { context, page } = await openProduct({ savedCart });
  const mutations = [];
  await page.route("**/api/shopify/cart**", async (route) => {
    mutations.push(route.request().postDataJSON());
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: "This item is no longer available." }),
    });
  });

  await page.getByTestId("button-add-shopify-to-cart").click();
  await page.getByRole("alert").getByText("This item is no longer available.").waitFor();
  assert.deepEqual(mutations, [{
    cartId: savedCart.id,
    merchandiseId: variantId,
    quantity: 1,
  }]);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("kq-shopify-cart"))),
    savedCart,
  );
  await context.close();
});

test("AddToCart fires only after consent and a successful Shopify cart update", async () => {
  const { context, page } = await openProduct({ marketingConsent: true });
  let addAttempts = 0;
  let pixelLoads = 0;
  await page.route("https://connect.facebook.net/en_US/fbevents.js", async (route) => {
    pixelLoads += 1;
    await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
  });
  await page.route("**/api/shopify/cart**", async (route) => {
    addAttempts += 1;
    if (addAttempts === 1) {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: "The bag update was rejected." }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    });
  });

  await page.getByTestId("button-add-shopify-to-cart").click();
  await page.getByRole("alert").getByText("The bag update was rejected.").waitFor();
  assert.equal(pixelLoads, 0);

  await page.getByTestId("button-add-shopify-to-cart").click();
  await page.getByRole("status").getByText(/Added to your bag/).waitFor();
  await page.waitForFunction(() => window.fbq?.queue?.some((entry) => entry[0] === "track" && entry[1] === "AddToCart"));
  assert.equal(pixelLoads, 1);
  const tracking = await page.evaluate(() => window.fbq?.queue?.find((entry) => entry[0] === "track" && entry[1] === "AddToCart"));
  assert.equal(tracking[2].content_ids[0], productResponse.products[0].id);
  assert.equal(tracking[2].contents[0].quantity, 1);
  assert.equal(tracking[2].currency, "INR");
  assert.equal(tracking[2].value, 1250);
  await context.close();
});

test("opens the website checkout from a Shopify bag without a Shopify checkout URL", async () => {
  const { context, page } = await openProduct();
  await page.route("**/api/shopify/cart**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    });
  });

  await page.getByTestId("button-add-shopify-to-cart").click();
  await page.getByRole("status").getByText(/Added to your bag/).waitFor();
  await page.getByTestId("header-cart-count").getByText("1").waitFor();
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("kq-shopify-cart"))),
    { id: cartResponse.id, totalQuantity: 1 },
  );

  const viewBagLink = page.getByRole("link", { name: "View bag →" });
  await viewBagLink.click();
  await page.waitForURL("**/Cart", { timeout: 5000 });
  await page.getByTestId("text-cart-items-count").getByText(/Your pieces · 1 piece/).waitFor();
  const checkoutLink = page.getByTestId("link-site-checkout");
  assert.equal(await checkoutLink.getAttribute("href"), "/Checkout");
  assert.equal(await checkoutLink.getAttribute("target"), null);
  assert.match(await page.locator(".secure-caption").last().innerText(), /pay securely online/i);
  await context.close();
});

test("Buy now adds to the existing bag and opens it without creating checkout", async () => {
  const savedCart = { id: "gid://shopify/Cart/existing-bag", totalQuantity: 4 };
  const mergedBag = {
    ...cartResponse,
    id: savedCart.id,
    totalQuantity: 6,
    lines: [
      { ...cartResponse.lines[0], quantity: 5 },
      {
        ...cartResponse.lines[0],
        id: "gid://shopify/CartLine/existing-other",
        merchandiseId: "gid://shopify/ProductVariant/789",
        productHandle: "existing-cotton",
        productTitle: "Existing cotton saree",
        quantity: 1,
      },
    ],
  };
  const { context, page } = await openProduct({ savedCart });
  let cartMutation;
  const checkoutRequests = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/shopify/checkout/")) checkoutRequests.push(request.url());
  });
  await page.route("**/api/shopify/cart**", async (route) => {
    if (route.request().method() !== "GET") {
      cartMutation = route.request().postDataJSON();
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(mergedBag),
    });
  });

  await page.getByTestId("button-increase-quantity").click();
  await page.getByTestId("button-buy-shopify-now").click();
  await page.waitForURL("**/Cart", { timeout: 5000 });
  assert.equal(cartMutation.merchandiseId, variantId);
  assert.equal(cartMutation.quantity, 2);
  assert.equal(cartMutation.cartId, savedCart.id);
  await page.getByTestId("text-cart-items-count").getByText(/Your pieces · 6 pieces/).waitFor();
  await page.getByText("Existing cotton saree").waitFor();
  assert.equal(await page.locator(".shopify-cart-row").count(), 2, "the same variant should be merged, not duplicated");
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("kq-shopify-cart"))),
    { id: savedCart.id, totalQuantity: mergedBag.totalQuantity },
  );
  assert.deepEqual(checkoutRequests, [], "Buy now must not create a quote or payment session");
  await context.close();
});

test("quotes the current address and hands payment to Cashfree without Shopify checkout", async () => {
  const savedCart = { id: "gid://shopify/Cart/cashfree-browser-cart", totalQuantity: 1 };
  const quoteRequests = [];
  let paymentSessionRequest;
  let paymentStatusChecks = 0;
  const { context, page } = await openCheckout({
    savedCart,
    holdCashfreeCheckout: true,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...cartResponse, id: savedCart.id }),
    }),
    onQuoteRequest: async (route) => {
      quoteRequests.push(route.request().postDataJSON());
      const quoteId = `quote-${quoteRequests.length}`;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          quoteId,
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          destinationCountryCode: "IN",
          currencyCode: "INR",
          itemSubtotal: "1250.00",
          discountAmount: "0.00",
          shippingAmount: "100.00",
          taxAmount: "0.00",
          totalAmount: "1350.00",
          parcelCount: 1,
          deliveryOptions: [{ id: "10", amount: "100.00", currencyCode: "INR" }],
          selectedDeliveryOptionId: "10",
          excludedCharges: ["Import duties and customs charges"],
        }),
      });
    },
    onPaymentSessionRequest: async (route) => {
      paymentSessionRequest = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          orderId: "cashfree-order-123",
          paymentSessionId: "sandbox-session-123",
          amount: "1350.00",
          currencyCode: "INR",
          environment: "sandbox",
        }),
      });
    },
    onPaymentStatusRequest: async (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get("orderId"), "cashfree-order-123");
      paymentStatusChecks += 1;
      const confirmed = paymentStatusChecks > 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          orderId: "cashfree-order-123",
          status: confirmed ? "shopify_synced" : "payment_pending",
          paymentStatus: confirmed ? "PAID" : "PENDING",
          shopifyOrderName: confirmed ? "#1001" : null,
          message: confirmed ? "Payment confirmed." : "Cashfree is still processing this payment.",
        }),
      });
    },
  });

  await page.getByTestId("input-checkout-email").fill("buyer@example.com");
  await page.getByTestId("input-checkout-phone").fill("+919876543210");
  await page.getByTestId("input-checkout-recipient").fill("Asha Rao");
  await page.getByTestId("input-checkout-address1").fill("12 Example Road");
  await page.getByTestId("input-checkout-city").fill("Chennai");
  await page.getByTestId("input-checkout-state").fill("Tamil Nadu");
  await page.getByTestId("input-checkout-postal").fill("600001");

  const checkoutButton = page.getByTestId("button-submit-checkout-details");
  assert.equal(quoteRequests.length, 0, "shipping must not be quoted before the shopper submits a delivery address");
  await checkoutButton.click();
  await page.getByTestId("text-checkout-total").getByText(/1,350/).waitFor();
  assert.match(await page.getByTestId("text-checkout-item-subtotal").innerText(), /1,250/);
  assert.match(await page.getByTestId("text-checkout-shipping").innerText(), /100/);
  assert.equal(await page.getByTestId("text-checkout-tax").count(), 0);
  assert.match(await page.getByTestId("checkout-customs-note").innerText(), /duties and customs charges are excluded/i);
  assert.match(await checkoutButton.innerText(), /Continue to secure payment/i);
  await assertNoProviderBrandInPublicCopy(page);
  assert.deepEqual(quoteRequests[0], {
    cartId: savedCart.id,
    email: "buyer@example.com",
    phone: "+919876543210",
    deliveryAddress: {
      recipient: "Asha Rao",
      street: "12 Example Road",
      city: "Chennai",
      state: "Tamil Nadu",
      pin: "600001",
      countryCode: "IN",
    },
  });

  await page.getByTestId("input-checkout-city").fill("Coimbatore");
  await checkoutButton.getByText(/Get delivery quote/).waitFor();
  assert.equal(await page.getByTestId("text-checkout-total").count(), 0);
  await checkoutButton.click();
  await page.getByTestId("text-checkout-total").getByText(/1,350/).waitFor();
  assert.equal(quoteRequests.length, 2);
  assert.equal(quoteRequests[1].deliveryAddress.city, "Coimbatore");

  await checkoutButton.click();
  await page.waitForFunction(() => window.__cashfreeCalls?.length === 1);
  await page.waitForFunction(() => typeof window.__cashfreeCheckoutResolver === "function");
  assert.deepEqual(paymentSessionRequest, { quoteId: "quote-2", marketingConsent: false });
  assert.deepEqual(await page.evaluate(() => window.__cashfreeCalls), [{
    mode: "sandbox",
    paymentSessionId: "sandbox-session-123",
    redirectTarget: "_modal",
  }]);
  await page.getByTestId("status-cashfree-payment").getByRole("heading", { name: "Payment is pending." }).waitFor();
  assert.match(await page.getByTestId("status-cashfree-payment").innerText(), /scan its QR code with your phone/i);
  assert.equal(await page.getByRole("button", { name: "Return to checkout" }).count(), 0, "a pending payment must not offer another checkout attempt");
  await page.getByRole("button", { name: /Check payment status/i }).click();
  await page.getByTestId("status-cashfree-payment").getByRole("heading", { name: "Your order is recorded." }).waitFor();
  assert.ok(paymentStatusChecks >= 2);
  await context.close();
});

test("a server-confirmed rejection returns the in-checkout shopper to a fresh quote", async () => {
  const savedCart = { id: "gid://shopify/Cart/retry-payment-cart", totalQuantity: 1 };
  let paymentStatusChecks = 0;
  const { context, page } = await openCheckout({
    savedCart,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...cartResponse, id: savedCart.id }),
    }),
    onQuoteRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        quoteId: "retry-payment-quote",
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        destinationCountryCode: "IN",
        currencyCode: "INR",
        itemSubtotal: "1250.00",
        discountAmount: "0.00",
        shippingAmount: "100.00",
        taxAmount: "0.00",
        totalAmount: "1350.00",
        parcelCount: 1,
        deliveryOptions: [{ id: "10", amount: "100.00", currencyCode: "INR" }],
        selectedDeliveryOptionId: "10",
        excludedCharges: ["Import duties and customs charges"],
      }),
    }),
    onPaymentSessionRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        orderId: "cashfree-order-to-retry",
        paymentSessionId: "sandbox-session-to-retry",
        amount: "1350.00",
        currencyCode: "INR",
        environment: "sandbox",
      }),
    }),
    onPaymentStatusRequest: (route) => {
      paymentStatusChecks += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          orderId: "cashfree-order-to-retry",
          status: paymentStatusChecks === 1 ? "payment_pending" : "payment_failed",
          paymentStatus: paymentStatusChecks === 1 ? "PENDING" : "FAILED",
          shopifyOrderName: null,
          message: paymentStatusChecks === 1
            ? "Cashfree is still processing this payment."
            : "The payment was closed before completion. No paid order was created.",
        }),
      });
    },
  });

  for (const [testId, value] of [
    ["input-checkout-email", "buyer@example.com"],
    ["input-checkout-phone", "+919876543210"],
    ["input-checkout-recipient", "Asha Rao"],
    ["input-checkout-address1", "12 Example Road"],
    ["input-checkout-city", "Chennai"],
    ["input-checkout-state", "Tamil Nadu"],
    ["input-checkout-postal", "600001"],
  ]) {
    await page.getByTestId(testId).fill(value);
  }
  const checkoutButton = page.getByTestId("button-submit-checkout-details");
  await checkoutButton.click();
  await page.getByTestId("text-checkout-total").getByText(/1,350/).waitFor();
  await checkoutButton.click();

  await page.getByRole("heading", { name: "Payment is pending." }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Return to checkout" }).count(), 0);
  await page.getByRole("button", { name: "Check payment status" }).click();
  await page.getByRole("heading", { name: "Payment was not completed." }).waitFor();
  await page.getByRole("button", { name: "Return to checkout" }).click();
  await page.getByRole("heading", { name: "Where should we send your order?" }).waitFor();
  await page.getByTestId("input-checkout-email").waitFor();
  await page.getByRole("button", { name: "Get delivery quote" }).waitFor();
  assert.equal(paymentStatusChecks, 2);
  assert.doesNotMatch(page.url(), /payment_order_id|cashfree_order_id/);
  await context.close();
});

test("returns to checkout only after the server confirms payment failed", async () => {
  const orderId = "cashfree-order-declined";
  const { context, page } = await openCheckout({
    savedCart: { id: cartResponse.id, totalQuantity: 1 },
    returnOrderId: orderId,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cartResponse),
    }),
    onPaymentStatusRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        orderId,
        status: "payment_failed",
        paymentStatus: "FAILED",
        shopifyOrderName: null,
        message: "The payment was closed before completion. No paid order was created.",
      }),
    }),
  });

  await page.getByTestId("status-cashfree-payment").getByRole("heading", { name: "Payment was not completed." }).waitFor();
  await page.getByRole("button", { name: "Return to checkout" }).click();
  await page.getByRole("heading", { name: "Where should we send your order?" }).waitFor();
  await page.getByTestId("input-checkout-email").waitFor();
  assert.doesNotMatch(page.url(), /payment_order_id|cashfree_order_id/);
  await context.close();
});

test("shows a bare Silk catalog tag under the Silk and Kanchipuram filters", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(productResponse),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=collections&fabric=Silk&weave=Kanchipuram`);
  const productTitle = page.getByText("Kanchipuram silk saree", { exact: true });
  await productTitle.waitFor();
  assert.equal(await productTitle.isVisible(), true);
  await context.close();
});

test("storefront search finds published products by private custom ID", async () => {
  const customProductId = "KOU-2026-01";
  const product = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/custom-id-search",
    handle: "custom-id-search-saree",
    title: "Marigold silk saree",
  };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await context.route("**/api/shopify/products/search-by-custom-id**", async (route) => {
    const url = new URL(route.request().url());
    const value = url.searchParams.get("customProductId")?.trim().toLowerCase();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        productIds: value === customProductId.toLowerCase() ? [product.id] : [],
      }),
    });
  });
  await context.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products: [product], totalPublishedProducts: 1, truncated: false }),
  }));
  await context.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories: [] }),
  }));

  try {
    await page.goto(`${origin}${fixtureUrl}?screen=collections`);
    await page.getByTestId("card-shopify-custom-id-search-saree").waitFor();
    const search = page.getByTestId("input-collection-search");
    const lookupResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith("/api/shopify/products/search-by-custom-id") &&
        url.searchParams.get("customProductId") === customProductId;
    });
    await search.fill(customProductId);
    const lookupResponse = await lookupResponsePromise;
    const lookup = await lookupResponse.json();
    assert.deepEqual(lookup.productIds, [product.id]);
    assert.equal(JSON.stringify(lookup).includes(customProductId), false, "the private ID should not be returned to the browser");
    await page.getByTestId("card-shopify-custom-id-search-saree").waitFor();
    assert.equal(await page.getByText("1 published product", { exact: true }).count(), 1);

    const missingLookupPromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith("/api/shopify/products/search-by-custom-id") &&
        url.searchParams.get("customProductId") === "KOU-NOT-FOUND";
    });
    await search.fill("KOU-NOT-FOUND");
    await missingLookupPromise;
    await page.getByRole("heading", { name: "No published products match these filters." }).waitFor();
    assert.equal(await page.getByTestId("card-shopify-custom-id-search-saree").count(), 0);
  } finally {
    await page.close();
    await context.close();
  }
});

test("collection query changes update products immediately on desktop and mobile", async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({
      viewport,
      isMobile: viewport.width < 600,
      hasTouch: viewport.width < 600,
    });
    const page = await context.newPage();
    let catalogRequests = 0;
    let documentRequests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/shopify/products")) catalogRequests += 1;
      if (request.isNavigationRequest()) documentRequests += 1;
    });
    await page.route("**/api/shopify/products", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ products: liveCollectionProducts }),
    }));
    await page.goto(`${origin}${fixtureUrl}?screen=collections`);
    await page.getByTestId("card-shopify-cotton-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 4);
    const initialDocumentRequests = documentRequests;

    const changeQuery = async (key, value) => page.evaluate(({ key, value }) => {
      const url = new URL(window.location.href);
      url.pathname = "/Collections";
      url.search = "";
      url.searchParams.set(key, value);
      window.history.pushState({}, "", url);
    }, { key, value });

    await changeQuery("fabric", "Cotton");
    await page.getByTestId("card-shopify-cotton-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 3);
    assert.equal(await page.getByTestId("card-shopify-silk-fixture").count(), 0);

    await page.evaluate(() => window.scrollTo(0, 250));
    await page.waitForFunction(() => window.scrollY > 0);
    const filterScroll = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => {
      const url = new URL(window.location.href);
      url.searchParams.set("minPrice", "1000");
      window.history.pushState({}, "", url);
    });
    await page.getByTestId("card-shopify-cotton-fixture").waitFor();
    await page.getByRole("button", { name: /Price: 1000/ }).waitFor();
    assert.ok(filterScroll > 0 && await page.evaluate(() => window.scrollY > 0), "adding a filter within the same collection should not jump to the top");

    await page.evaluate(() => window.scrollTo(0, 450));
    await page.waitForFunction(() => window.scrollY > 0);
    await changeQuery("fabric", "Silk");
    await page.getByTestId("card-shopify-silk-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 1);
    await page.waitForFunction(() => window.scrollY === 0);

    await changeQuery("regionalHandloom", "Narayanpet");
    await page.getByTestId("card-shopify-narayanpet-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 1);
    await changeQuery("weave", "Ikkat");
    await page.getByTestId("card-shopify-ikkat-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 1);
    await page.goBack();
    await page.waitForURL(/\/Collections\?regionalHandloom=Narayanpet/);
    await page.getByTestId("card-shopify-narayanpet-fixture").waitFor();
    await page.goForward();
    await page.waitForURL(/\/Collections\?weave=Ikkat/);
    await page.getByTestId("card-shopify-ikkat-fixture").waitFor();

    assert.equal(catalogRequests, 1, "changing client-side filters should use the loaded catalog without another page or API reload");
    assert.equal(documentRequests, initialDocumentRequests, "filter navigation should not reload the document");
    await page.reload();
    await page.getByTestId("card-shopify-ikkat-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 1, "refresh should preserve the selected collection filter");
    await context.close();
  }
});

test("all published products appear without collections and dynamic filters use Shopify data", async () => {
  const unassignedProduct = {
    id: "gid://shopify/Product/unassigned-runner",
    handle: "hand-block-cotton-runner",
    title: "Hand-block cotton table runner",
    description: "A newly published home textile",
    productType: "Home textile",
    tags: [],
    attributes: {
      fabric: "Cotton",
      regionalHandloom: '["Narayanpet"]',
      craftTechnique: '["Block printing","Bagru"]',
      region: "Telangana",
      colour: "Indigo",
    },
    collections: [],
    images: [],
    variants: [{
      id: "gid://shopify/ProductVariant/unassigned-runner",
      title: "Default Title",
      availableForSale: true,
      price: "1800.00",
      currencyCode: "INR",
      selectedOptions: [{ name: "Title", value: "Default Title" }],
    }],
  };
  const assignedProduct = {
    ...productResponse.products[0],
    collections: [{
      id: "gid://shopify/Collection/crafts",
      handle: "the-crafts-edit",
      title: "The Crafts Edit",
    }],
  };
  const customFabricProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/velvet-fabric",
    handle: "velvet-shawl",
    title: "Velvet shawl",
    attributes: { fabric: "Velvet", regionalHandloom: null, craftTechnique: null, region: null, colour: null },
    collections: [],
  };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products: [assignedProduct, unassignedProduct, customFabricProduct] }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=collections`);
  await page.getByText("Kanchipuram silk saree", { exact: true }).waitFor();
  await page.getByText("Hand-block cotton table runner", { exact: true }).waitFor();
  await assertNoProviderBrandInPublicCopy(page);
  assert.equal(await page.getByText("3 published products").count(), 1);
  assert.equal(await page.getByText(/Cotton handlooms · Explore regional weaves/i).count(), 0);
  assert.equal(await page.getByText(/Uncategorised/i).count(), 0);

  await page.locator(".filter-sort-drawer > summary").click();
  await page.locator(".filter-section.is-primary > summary").click();
  await page.getByLabel("Filter by fabric: Cotton").check();
  await page.getByLabel("Filter by fabric: Silk").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.equal(await page.getByText("2 published products").count(), 1, "two fabric selections use OR logic");
  await page.getByRole("button", { name: "Clear All" }).click();
  await page.getByLabel("Filter by fabric: Velvet").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await page.getByText("Velvet shawl", { exact: true }).waitFor();
  assert.equal(await page.getByText("1 published product").count(), 1, "custom fabric filters should match only that value");
  assert.equal(await page.getByText("Hand-block cotton table runner", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Clear All" }).click();

  await page.locator(".filter-section").filter({ has: page.getByText("Regional Handloom", { exact: true }) }).locator("summary").click();
  await page.getByLabel("Filter by regional handloom: Narayanpet").check();
  await page.locator(".filter-section").filter({ has: page.getByText("Weave / Print", { exact: true }) }).locator("summary").click();
  await page.getByLabel("Filter by weave / print: Bagru").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.equal(await page.getByText("1 published product").count(), 1, "different classification groups use AND logic");
  assert.equal(await page.getByText("Kanchipuram silk saree", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Clear All" }).click();

  await page.locator(".filter-section").filter({ has: page.getByText("Collection", { exact: true }) }).locator("summary").click();
  const collectionFilter = page.getByLabel("Filter by collection");
  assert.deepEqual(await collectionFilter.locator("option").allTextContents(), ["All collections", "The Crafts Edit"]);
  await collectionFilter.selectOption("the-crafts-edit");
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await page.getByText("Kanchipuram silk saree", { exact: true }).waitFor();
  assert.equal(await page.getByText("Hand-block cotton table runner", { exact: true }).count(), 0);

  await collectionFilter.selectOption("");
  await page.locator(".filter-section").filter({ has: page.getByText("Product Type", { exact: true }) }).locator("summary").click();
  await page.getByLabel("Filter by product type: Home textile").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await page.getByText("Hand-block cotton table runner", { exact: true }).waitFor();
  assert.equal(await page.getByText("Kanchipuram silk saree", { exact: true }).count(), 0);

  await page.locator(".filter-section").filter({ has: page.getByText("Colour", { exact: true }) }).locator("summary").click();
  await page.getByLabel("Filter by colour: Indigo").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await page.getByText("Hand-block cotton table runner", { exact: true }).waitFor();
  assert.equal(await page.getByText("Kanchipuram silk saree", { exact: true }).count(), 0);
  await context.close();
});

test("New Arrivals view-all link shows only products in the New Arrivals section", async () => {
  const newArrival = productResponse.products[0];
  const regularProduct = {
    ...newArrival,
    id: "gid://shopify/Product/regular",
    handle: "classic-fixture",
    title: "Classic silk saree",
    tags: ["silk"],
  };
  const collectionArrival = {
    ...regularProduct,
    id: "gid://shopify/Product/collection-arrival",
    handle: "collection-arrival-fixture",
    title: "New arrivals collection saree",
    collections: [{
      id: "gid://shopify/Collection/new-arrivals",
      handle: "new-arrivals",
      title: "New Arrivals",
    }],
  };
  const products = [newArrival, collectionArrival, regularProduct];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products }),
  }));
  await context.route("**/api/site-content", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ items: [] }),
  }));
  await context.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories: [] }),
  }));

  const page = await context.newPage();
  try {
    await page.goto(`${origin}${fixtureUrl}?screen=home`);
    const section = page.locator(".home-product-section").filter({
      has: page.getByRole("heading", { name: "New Arrivals", exact: true }),
    });
    const viewAll = section.getByRole("link", { name: "View all pieces →" });
    assert.equal(await viewAll.getAttribute("href"), "/Collections?new=1");
    await viewAll.click();
    await page.waitForURL(/\/Collections\?new=1/);
    await page.getByRole("heading", { name: "New Arrivals", exact: true }).waitFor();
    await page.getByTestId("card-shopify-fixture-saree").waitFor();
    await page.getByTestId("card-shopify-collection-arrival-fixture").waitFor();
    assert.equal(await page.getByTestId("card-shopify-classic-fixture").count(), 0);
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 2);
    await page.reload();
    await page.getByTestId("card-shopify-fixture-saree").waitFor();
    await page.getByTestId("card-shopify-collection-arrival-fixture").waitFor();
    assert.equal(await page.locator("[data-testid^='card-shopify-']").count(), 2);
  } finally {
    await page.close();
    await context.close();
  }
});

test("a Shopify catalog failure never substitutes the sample catalog", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "Shopify temporarily unavailable" }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=collections`);
  await page.getByRole("heading", { name: "We couldn’t load the products just now." }).waitFor({ timeout: 15000 });
  assert.equal(await page.getByText("Nila Ikat", { exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Sarees", exact: true }).count(), 0);
  await assertNoProviderBrandInPublicCopy(page);
  await context.close();
});

test("homepage keeps authored fabric descriptions and replaces the weave section with Koushikii’s Edit", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const product = {
    ...productResponse.products[0],
    attributes: {
      ...productResponse.products[0].attributes,
      fabric: '["Cotton","Silk"]',
      craftTechnique: "Ikkat",
      koushikiiEdit: "Festive",
    },
  };
  const categories = [
    {
      id: "fabric-cotton",
      name: "Cotton",
      slug: "cotton",
      categoryType: "Fabric",
      productField: "fabric",
      parentId: null,
      description: "Everyday handloom cotton.",
      imageUrl: null,
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Cotton"],
      archivedAt: null,
    },
    {
      id: "edit-root",
      name: "Koushikii’s Edit",
      slug: "koushikiis-edit",
      categoryType: "Koushikii’s Edit",
      productField: "koushikiiEdit",
      parentId: null,
      description: "A curated edit of handloom sarees.",
      imageUrl: null,
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Koushikii’s Edit"],
      archivedAt: null,
    },
    {
      id: "edit-festive",
      name: "Festive",
      slug: "festive",
      categoryType: "Koushikii’s Edit",
      productField: "koushikiiEdit",
      parentId: "edit-root",
      description: "Sarees for celebrations.",
      imageUrl: "https://cdn.example.test/festive-edit.webp",
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Festive"],
      archivedAt: null,
    },
    {
      id: "ikat-root",
      name: "Ikat",
      slug: "ikat",
      categoryType: "Weave / Print",
      productField: "craftTechnique",
      parentId: null,
      description: null,
      imageUrl: null,
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Ikat"],
      archivedAt: null,
    },
  ];
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products: [product] }),
  }));
  await page.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await page.route("**/api/site-content", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      items: [
        {
          id: "cotton-description",
          kind: "home_image",
          placement: "fabric_tile",
          title: "Cotton",
          body: "Light, breathable sarees for every day.",
          imageUrl: null,
          published: true,
          sortOrder: 0,
        },
        {
          id: "ikkat-description",
          kind: "home_image",
          placement: "weave_tile",
          title: "Ikkat",
          body: "Hand-dyed motifs, made to move.",
          imageUrl: null,
          published: true,
          sortOrder: 0,
        },
      ],
    }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=home`);
  const editSection = page.locator("#koushikii-edit");
  await editSection.getByRole("heading", { name: "Koushikii’s Edit", exact: true }).waitFor();
  await editSection.getByRole("heading", { name: "Festive", exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Shop by Weave", exact: true }).count(), 0);
  assert.equal(await page.locator(".home-technique-section").count(), 0);
  const fabricDescription = page.getByTestId("text-home-fabric-description-cotton");
  await fabricDescription.getByText("Light, breathable sarees for every day.", { exact: true }).waitFor();
  assert.equal(await page.getByText("Hand-dyed motifs, made to move.", { exact: true }).count(), 0);

  const cottonTile = page.locator(".home-fabric-section .fabric-card").filter({
    has: page.getByRole("heading", { name: "Cotton", exact: true }),
  });
  const festiveTile = editSection.getByRole("link", { name: /Festive/ });
  assert.equal(await cottonTile.locator("img").count(), 0);
  assert.equal(await cottonTile.locator(".textile").count(), 1, "the fabric placeholder remains when only copy is published");
  assert.equal(await festiveTile.locator("img").getAttribute("src"), "https://cdn.example.test/festive-edit.webp");
  await context.close();
});

test("homepage keeps Shopify collections out of regional category cards", async () => {
  const tileProduct = {
    ...productResponse.products[0],
    images: [{
      url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Crect width='8' height='8' fill='%23b22222'/%3E%3C/svg%3E",
      altText: "Crafted silk detail",
    }],
    collections: [{
      id: "gid://shopify/Collection/crafts",
      handle: "the-crafts-edit",
      title: "The Crafts Edit",
    }],
  };
  const openHome = async (viewport, products, contentItems = []) => {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
    const page = await context.newPage();
    const categoryFixture = [
      {
        id: "regional-root",
        name: "Narayanpet",
        slug: "narayanpet",
        categoryType: "Regional Handlooms",
        productField: "regionalHandloom",
        parentId: null,
        description: null,
        imageUrl: null,
        displayOrder: 0,
        visible: true,
        active: true,
        legacyValues: ["Narayanpet"],
        archivedAt: null,
      },
      {
        id: "edit-root",
        name: "Koushikii’s Edit",
        slug: "koushikiis-edit",
        categoryType: "Koushikii’s Edit",
        productField: "koushikiiEdit",
        parentId: null,
        description: "A curated edit of handloom sarees.",
        imageUrl: null,
        displayOrder: 0,
        visible: true,
        active: true,
        legacyValues: ["Koushikii’s Edit"],
        archivedAt: null,
      },
      {
        id: "edit-festive",
        name: "Festive",
        slug: "festive",
        categoryType: "Koushikii’s Edit",
        productField: "koushikiiEdit",
        parentId: "edit-root",
        description: "Sarees for celebrations.",
        imageUrl: null,
        displayOrder: 0,
        visible: true,
        active: true,
        legacyValues: ["Festive"],
        archivedAt: null,
      },
    ];
    const classificationValues = (raw) => {
      if (typeof raw !== "string" || !raw.trim()) return [];
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((value) => typeof value === "string").map((value) => value.trim()).filter(Boolean);
      } catch {}
      return [raw.trim()];
    };
    for (const [field, categoryType, productField] of [
      ["fabric", "Fabric", "fabric"],
      ["regionalHandloom", "Regional Handlooms", "regionalHandloom"],
    ]) {
      const knownValues = new Set(categoryFixture.filter((category) => category.productField === productField).map((category) => category.name.toLowerCase()));
      const values = new Set(products.flatMap((item) => classificationValues(item.attributes?.[field])));
      for (const value of values) {
        if (knownValues.has(value.toLowerCase())) continue;
        categoryFixture.push({
          id: `${productField}-${value.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
          name: value,
          slug: value.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          categoryType,
          productField,
          parentId: null,
          description: null,
          imageUrl: null,
          displayOrder: categoryFixture.length,
          visible: true,
          active: true,
          legacyValues: [value],
          archivedAt: null,
        });
      }
    }
    await page.route("**/api/shopify/products", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ products }),
    }));
    await page.route("**/api/site-content", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: contentItems }),
    }));
    await page.route("**/api/categories", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ categories: categoryFixture }),
    }));
    await page.goto(`${origin}${fixtureUrl}?screen=home`);
    return { context, page };
  };
  const assertHorizontalTrack = async (track) => {
    await track.waitFor();
    assert.equal(await track.getAttribute("role"), "region");
    const metrics = await track.evaluate((element) => ({
      overflowX: getComputedStyle(element).overflowX,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    assert.equal(metrics.overflowX, "auto");
    assert.ok(metrics.scrollWidth > metrics.clientWidth, "track should overflow horizontally rather than add vertical rows");
    await track.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
    assert.ok(await track.evaluate((element) => element.scrollLeft > 0), "track should be horizontally scrollable");
  };

  const withoutCollection = await openHome({ width: 1280, height: 900 }, [productResponse.products[0]]);
  await withoutCollection.page.getByRole("heading", { name: "Shop by Fabric" }).waitFor();
  await assertNoProviderBrandInPublicCopy(withoutCollection.page);
  assert.equal(await withoutCollection.page.getByRole("heading", { name: "Shop by Collection", exact: true }).count(), 1);
  assert.equal(await withoutCollection.page.locator("#shop-by-collection .home-collection-card").count(), 1);
  assert.equal(await withoutCollection.page.locator(".home-weave-section").count(), 1);
  assert.equal(await withoutCollection.page.locator(".home-regional-section").count(), 0);
  await withoutCollection.page.locator("#koushikii-edit").getByRole("heading", { name: "Koushikii’s Edit", exact: true }).waitFor();
  assert.equal(await withoutCollection.page.getByRole("heading", { name: "Shop by Weave", exact: true }).count(), 0);
  assert.equal(await withoutCollection.page.getByRole("heading", { name: "The Crafts Edit", exact: true }).count(), 0);
  await withoutCollection.page.getByRole("heading", { name: "New Arrivals", exact: true }).waitFor();
  assert.equal(await withoutCollection.page.getByRole("heading", { name: "Kanchipuram silk saree", exact: true }).count(), 1);
  assert.equal(await withoutCollection.page.getByRole("heading", { name: "Premium Collection", exact: true }).count(), 0);
  await withoutCollection.context.close();

  const premiumTaggedProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/457",
    handle: "premium-tagged-saree",
    title: "Premium tagged saree",
    tags: ["premium"],
    collections: [{
      id: "gid://shopify/Collection/kanchipuram",
      handle: "kanchipuram",
      title: "Kanchipuram",
    }],
  };
  const premiumCollectionProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/458",
    handle: "premium-collection-saree",
    title: "Premium collection saree",
    tags: [],
    collections: [{
      id: "gid://shopify/Collection/premium",
      handle: "premium-collection",
      title: "Premium Collection",
    }, {
      id: "gid://shopify/Collection/kanchipuram",
      handle: "kanchipuram",
      title: "Kanchipuram",
    }],
  };
  const regularCollectionProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/459",
    handle: "regular-saree",
    title: "Regular saree",
    tags: [],
    collections: [{
      id: "gid://shopify/Collection/kanchipuram",
      handle: "kanchipuram",
      title: "Kanchipuram",
    }],
  };
  const featuredOnlyProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/460",
    handle: "featured-only-saree",
    title: "Featured only saree",
    tags: ["featured"],
    collections: [{
      id: "gid://shopify/Collection/banarasi",
      handle: "banarasi",
      title: "Banarasi",
    }],
  };
  const premiumHome = await openHome({ width: 1280, height: 900 }, [
    premiumTaggedProduct,
    premiumCollectionProduct,
    regularCollectionProduct,
    featuredOnlyProduct,
  ]);
  const premiumTile = premiumHome.page.locator(".home-premium-collection");
  await premiumHome.page.locator(".home-premium-section").waitFor();
  assert.equal(await premiumTile.count(), 1, "only collections containing premium items should be shown");
  assert.match(await premiumTile.getAttribute("href"), /Collections\?premium=1&premiumCategory=Kanchipuram$/);
  assert.match(await premiumTile.innerText(), /Kanchipuram[\s\S]*2 premium pieces/i);
  assert.equal(await premiumHome.page.locator(".home-premium-art img").count(), 0, "category art should not reuse a product photo");
  const desktopPremiumGrid = await premiumHome.page.locator(".home-premium-tiles").evaluate((element) => ({
    columns: getComputedStyle(element).gridTemplateColumns.split(" ").length,
    tileWidth: element.querySelector(".home-premium-collection")?.getBoundingClientRect().width ?? 0,
  }));
  assert.equal(desktopPremiumGrid.columns, 3, "desktop premium artwork should keep three collection slots");
  assert.ok(desktopPremiumGrid.tileWidth < 300, "one category should not stretch into an oversized product panel");
  await premiumHome.page.goto(`${origin}${fixtureUrl}?screen=collections&premium=1&premiumCategory=Kanchipuram`);
  await premiumHome.page.getByRole("heading", { name: "Premium Collection", exact: true }).waitFor();
  assert.equal(await premiumHome.page.locator(".shopify-product-card").count(), 2);
  assert.equal(await premiumHome.page.getByRole("heading", { name: "Premium tagged saree", exact: true }).count(), 1);
  assert.equal(await premiumHome.page.getByRole("heading", { name: "Premium collection saree", exact: true }).count(), 1);
  assert.equal(await premiumHome.page.getByRole("heading", { name: "Regular saree", exact: true }).count(), 0);
  assert.equal(await premiumHome.page.getByRole("heading", { name: "Featured only saree", exact: true }).count(), 0);
  await premiumHome.context.close();

  const premiumTraditionProduct = {
    ...productResponse.products[0],
    id: "gid://shopify/Product/462",
    handle: "premium-gadwal",
    title: "Premium Gadwal saree",
    tags: ["Premium"],
    attributes: { ...productResponse.products[0].attributes, regionalHandloom: "Gadwal" },
    collections: [],
  };
  const regularTraditionProduct = {
    ...premiumTraditionProduct,
    id: "gid://shopify/Product/463",
    handle: "regular-gadwal",
    title: "Regular Gadwal saree",
    tags: [],
  };
  const premiumTraditionHome = await openHome({ width: 1280, height: 900 }, [
    premiumTraditionProduct,
    regularTraditionProduct,
  ]);
  const traditionTile = premiumTraditionHome.page.locator(".home-premium-collection");
  await premiumTraditionHome.page.locator(".home-premium-section").waitFor();
  assert.equal(await traditionTile.count(), 1, "a premium regional tradition should create a browse tile without Shopify collection membership");
  assert.match(await traditionTile.getAttribute("href"), /Collections\?premium=1&premiumCategory=Gadwal$/);
  assert.match(await traditionTile.innerText(), /Gadwal[\s\S]*1 premium piece/i);
  await premiumTraditionHome.page.goto(`${origin}${fixtureUrl}?screen=collections&premium=1&premiumCategory=Gadwal`);
  assert.equal(await premiumTraditionHome.page.locator(".shopify-product-card").count(), 1);
  assert.equal(await premiumTraditionHome.page.getByRole("heading", { name: "Premium Gadwal saree", exact: true }).count(), 1);
  assert.equal(await premiumTraditionHome.page.getByRole("heading", { name: "Regular Gadwal saree", exact: true }).count(), 0);
  await premiumTraditionHome.context.close();

  const premiumTraditionMobile = await openHome({ width: 390, height: 844 }, [premiumTraditionProduct]);
  await premiumTraditionMobile.page.locator(".home-premium-section").waitFor();
  const mobilePremiumGrid = await premiumTraditionMobile.page.locator(".home-premium-tiles").evaluate((element) => ({
    columns: getComputedStyle(element).gridTemplateColumns.split(" ").length,
    tileWidth: element.querySelector(".home-premium-collection")?.getBoundingClientRect().width ?? 0,
  }));
  assert.equal(mobilePremiumGrid.columns, 2, "mobile premium artwork should keep compact collection slots");
  assert.ok(mobilePremiumGrid.tileWidth < 200, "one mobile category should not stretch across the panel");
  assert.equal(await premiumTraditionMobile.page.locator(".home-premium-art img").count(), 0);
  await premiumTraditionMobile.context.close();

  const featuredOnlyHome = await openHome({ width: 1280, height: 900 }, [featuredOnlyProduct]);
  await featuredOnlyHome.page.getByRole("heading", { name: "Shop by Fabric" }).waitFor();
  assert.equal(await featuredOnlyHome.page.locator(".home-premium-section").count(), 0, "featured tag alone must not mark an item premium");
  await featuredOnlyHome.context.close();

  const premiumWithoutBrowseCollection = {
    ...premiumTaggedProduct,
    id: "gid://shopify/Product/461",
    handle: "premium-without-browse-collection",
    collections: [],
  };
  const noBrowseablePremiumHome = await openHome({ width: 1280, height: 900 }, [premiumWithoutBrowseCollection]);
  await noBrowseablePremiumHome.page.getByRole("heading", { name: "Shop by Fabric" }).waitFor();
  assert.equal(await noBrowseablePremiumHome.page.locator(".home-premium-section").count(), 0, "the premium panel should hide when premium items have no browseable collection");
  await noBrowseablePremiumHome.context.close();

  const customFabricProduct = {
    ...productResponse.products[0],
    attributes: { ...productResponse.products[0].attributes, fabric: "Test Fabric" },
  };
  const customFabricContent = [{
    id: "test-fabric-tile-image",
    kind: "home_image",
    placement: "fabric_tile",
    title: "Test Fabric",
    imageUrl: "https://cdn.example.test/test-fabric.webp",
    altText: "A close-up of the test fabric",
    published: true,
    approved: false,
    sortOrder: 0,
  }];
  const customFabricHome = await openHome({ width: 1280, height: 900 }, [customFabricProduct], customFabricContent);
  const testFabricTile = customFabricHome.page.locator(".home-fabric-section .fabric-card").filter({
    has: customFabricHome.page.getByRole("heading", { name: "Test Fabric", exact: true }),
  });
  await testFabricTile.waitFor();
  assert.match(await testFabricTile.getAttribute("href"), /Collections\?categoryId=fabric-test-fabric$/);
  assert.equal(await customFabricHome.page.locator(".home-fabric-section .fabric-card").filter({
    has: customFabricHome.page.getByRole("heading", { name: "Others", exact: true }),
  }).count(), 0, "a custom fabric should not be hidden in the generic Others tile");
  assert.equal(await testFabricTile.locator("img").getAttribute("src"), "https://cdn.example.test/test-fabric.webp");
  const customFabricTrack = customFabricHome.page.locator(".home-fabric-section .home-horizontal-track");
  assert.equal(await customFabricTrack.getAttribute("role"), "region");
  assert.equal(await customFabricTrack.locator(".fabric-card").count(), 1);
  await customFabricHome.context.close();

  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const { context, page } = await openHome(viewport, [tileProduct]);
    if (viewport.width < 600) {
      const fabricTrack = page.locator(".home-fabric-section .home-horizontal-track");
      await fabricTrack.waitFor();
      assert.equal(await fabricTrack.getAttribute("role"), "region");
      assert.ok(await fabricTrack.locator(".fabric-card").count() >= 1);
    }
    await page.locator("#koushikii-edit").getByRole("heading", { name: "Festive", exact: true }).waitFor();
    assert.equal(await page.locator(".home-technique-section").count(), 0);
    assert.equal(await page.locator(".home-weave-section").count(), 1);
    assert.equal(await page.getByRole("heading", { name: "Shop by Collection", exact: true }).count(), 1);
    assert.equal(await page.getByRole("heading", { name: "The Crafts Edit", exact: true }).count(), 0);
    if (viewport.width < 600) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "mobile home should not scroll horizontally");
    await context.close();
  }

  const narayanpetProduct = {
    ...productResponse.products[0],
    attributes: { ...productResponse.products[0].attributes, regionalHandloom: "Narayanpet" },
    collections: [{
      id: "gid://shopify/Collection/narayanpet",
      handle: "narayanpet",
      title: "Narayanpet",
    }],
  };
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const { context, page } = await openHome(viewport, [narayanpetProduct]);
    assert.equal(await page.locator(".home-weave-section").count(), 1);
    assert.equal(await page.getByRole("heading", { name: "Shop by Collection", exact: true }).count(), 1);
    assert.equal(await page.locator(".home-regional-section").count(), 0);
    await context.close();
  }

  const publishedImages = [
    {
      id: "cotton-tile-image",
      kind: "home_image",
      placement: "fabric_tile",
      title: "Cotton",
      imageUrl: "https://cdn.example.test/cotton-tile.webp",
      altText: "Close-up of natural cotton cloth",
      published: true,
      approved: false,
      sortOrder: 0,
    },
    {
      id: "ikkat-tile-image",
      kind: "home_image",
      placement: "weave_tile",
      title: "Ikkat",
      imageUrl: "https://cdn.example.test/ikkat-tile.webp",
      altText: "Close-up of indigo Ikkat",
      published: true,
      approved: false,
      sortOrder: 1,
    },
  ];
  const cottonProduct = {
    ...productResponse.products[0],
    attributes: { ...productResponse.products[0].attributes, fabric: "Cotton" },
  };
  const { context, page } = await openHome({ width: 1280, height: 900 }, [cottonProduct], publishedImages);
  await page.locator("#koushikii-edit").getByRole("heading", { name: "Koushikii’s Edit", exact: true }).waitFor();
  const cottonImage = page.locator(".home-fabric-section .fabric-card").filter({ has: page.getByRole("heading", { name: "Cotton", exact: true }) }).locator("img");
  assert.equal(await cottonImage.getAttribute("src"), "https://cdn.example.test/cotton-tile.webp");
  assert.equal(await cottonImage.getAttribute("alt"), "Close-up of natural cotton cloth");
  assert.equal(await page.getByRole("heading", { name: "Shop by Weave", exact: true }).count(), 0);
  assert.equal(await page.locator('img[src="https://cdn.example.test/ikkat-tile.webp"]').count(), 0);
  await context.close();
});

test("header shows custom fabric classifications alongside standard categories", async () => {
  const headerProduct = {
    ...productResponse.products[0],
    tags: ["fabric :Cotton", "weave :Ikkat"],
    attributes: { fabric: '["Cotton","Handloom cotton"]', regionalHandloom: "Narayanpet", craftTechnique: "Ikkat", region: null, colour: null },
    collections: [{
      id: "gid://shopify/Collection/narayanpet",
      handle: "narayanpet",
      title: "Narayanpet",
    }],
  };
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({
      viewport,
      isMobile: viewport.width < 600,
      hasTouch: viewport.width < 600,
    });
    const page = await context.newPage();
    await page.route("**/api/shopify/products", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ products: [headerProduct] }),
    }));
    await page.route("**/api/site-content", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    }));
    await page.goto(`${origin}${fixtureUrl}?screen=home`);
    if (viewport.width < 600) await page.getByTestId("button-mobile-menu").click();
    await page.locator(".collection-nav > summary").click();

    const sections = page.locator(".mega-menu-section");
    const fabricSection = sections.nth(0);
    const techniqueSection = sections.nth(1);
    assert.equal(await sections.count(), 2);
    assert.equal(await fabricSection.getByText("Shop by Fabric", { exact: true }).count(), 1);
    assert.equal(await techniqueSection.getByText("Weave / Print", { exact: true }).count(), 1);
    const cotton = fabricSection.getByRole("button", { name: "Cotton", exact: true });
    const handloomCotton = fabricSection.getByRole("button", { name: "Handloom cotton", exact: true });
    const ikkat = techniqueSection.getByRole("link", { name: "Ikkat", exact: true });
    await cotton.waitFor();
    await handloomCotton.waitFor();
    await ikkat.waitFor();
    await handloomCotton.click();
    const narayanpet = fabricSection.getByRole("link", { name: "Narayanpet", exact: true });
    await narayanpet.waitFor();
    assert.match(await narayanpet.getAttribute("href"), /Collections\?fabric=Handloom%20cotton&regionalHandloom=Narayanpet$/);
    assert.match(await ikkat.getAttribute("href"), /Collections\?weave=Ikkat$/);
    await context.close();
  }
});

test("Filter & Sort drawer fits and remains usable on a phone", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(productResponse),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=collections`);
  await page.getByTestId("button-filter-sort").click();
  const panel = page.locator(".filter-sort-panel");
  await panel.waitFor();
  const bounds = await panel.boundingBox();
  assert.ok(bounds && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 391);
  await panel.locator(".filter-section.is-primary > summary").click();
  await panel.getByLabel("Filter by fabric: Silk").check();
  await panel.getByRole("button", { name: "Apply Filters" }).click();
  await page.getByText("1 published product", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await context.close();
});

test("applies a discount to the bag total without estimating delivery", async () => {
  const savedCart = { id: "gid://shopify/Cart/browser-cart-123", totalQuantity: 1 };
  const { context, page } = await openCart({ savedCart });
  let mutation;
  await page.route("**/api/shopify/cart/discount-codes", async (route) => {
    mutation = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...cartResponse,
        discountAmount: "125.00",
        totalAmount: "1125.00",
        discountCodes: [{ code: "SILK10", applicable: true }],
      }),
    });
  });

  await page.getByTestId("input-shopify-discount-code").fill("SILK10");
  await page.getByTestId("button-apply-shopify-discount").click();
  await page.getByTestId("status-shopify-discount").waitFor();
  assert.deepEqual(mutation, { cartId: savedCart.id, discountCodes: ["SILK10"] });
  assert.match(await page.getByTestId("status-shopify-discount").innerText(), /SILK10.*applies/i);
  assert.doesNotMatch(await page.getByTestId("status-shopify-discount").innerText(), /Shopify/i);
  assert.match(await page.getByTestId("text-shopify-cart-discount").innerText(), /125/);
  assert.match(await page.getByTestId("text-shopify-cart-total").innerText(), /1,125/);
  assert.match(await page.getByText("Total before shipping").innerText(), /Total before shipping/);
  assert.match(await page.getByText(/Delivery charges are calculated at checkout based on your delivery address and available shipping options/).innerText(), /Delivery charges are calculated at checkout/);
  assert.equal(await page.getByText(/Estimated total/i).count(), 0);
  await context.close();
});

test("does not claim coupon savings when Shopify has not allocated a discount", async () => {
  const savedCart = { id: "gid://shopify/Cart/no-savings-cart", totalQuantity: 1 };
  const { context, page } = await openCart({
    savedCart,
    discountAmountOnApply: "0.00",
  });

  await page.getByTestId("input-shopify-discount-code").fill("NEW26");
  await page.getByTestId("button-apply-shopify-discount").click();
  const status = page.getByTestId("status-shopify-discount");
  await status.waitFor();
  assert.match(await status.innerText(), /no savings have been applied yet/i);
  assert.match(await status.innerText(), /confirmed at checkout/i);
  assert.equal(await page.getByTestId("text-shopify-cart-discount").count(), 0);
  await context.close();
});

test("explains an invalid coupon and lets the shopper remove it", async () => {
  const savedCart = { id: "gid://shopify/Cart/invalid-discount", totalQuantity: 1 };
  const { context, page } = await openCart({ savedCart });
  const submitted = [];
  await page.route("**/api/shopify/cart/discount-codes", async (route) => {
    const body = route.request().postDataJSON();
    submitted.push(body.discountCodes);
    const code = body.discountCodes[0];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...cartResponse,
        id: savedCart.id,
        discountCodes: code ? [{ code, applicable: false }] : [],
      }),
    });
  });

  await page.getByTestId("input-shopify-discount-code").fill("NOTVALID");
  await page.getByTestId("button-apply-shopify-discount").click();
  await page.getByTestId("notice-shopify-discount").getByText(/does not apply/i).waitFor();
  assert.equal(await page.getByTestId("button-remove-shopify-discount").count(), 1);
  await page.getByTestId("button-remove-shopify-discount").click();
  await page.getByTestId("button-remove-shopify-discount").waitFor({ state: "detached" });
  assert.deepEqual(submitted, [["NOTVALID"], []]);
  assert.equal(await page.getByTestId("text-shopify-cart-total").innerText(), "₹1,250.00");
  await context.close();
});

test("decreases three units to one, then removes the line on desktop and mobile", async () => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const savedCart = {
      id: `gid://shopify/Cart/decrement-${viewport.width}`,
      totalQuantity: 3,
      lines: [{ ...cartResponse.lines[0], quantity: 3 }],
    };
    const { context, page, requests } = await openCart({ savedCart, viewport });
    const decrement = page.getByTestId("button-decrease-quantity");

    for (const expected of [2, 1]) {
      await decrement.click();
      await page.waitForFunction(
        (quantity) => document.querySelector('[data-testid="text-quantity"]')?.textContent === String(quantity),
        expected,
      );
      assert.match(
        (await page.getByTestId("text-cart-items-count").innerText()).toLowerCase(),
        new RegExp(`· ${expected} piece`),
      );
      assert.match(
        (await page.getByTestId("text-cart-quantity").innerText()).toLowerCase(),
        new RegExp(`${expected} ${expected === 1 ? "piece" : "pieces"}`),
      );
      assert.match(
        await page.getByTestId("text-shopify-cart-subtotal").innerText(),
        new RegExp(expected === 2 ? "2,500" : "1,250"),
      );
      assert.match(
        await page.getByTestId("text-shopify-cart-total").innerText(),
        new RegExp(expected === 2 ? "2,500" : "1,250"),
      );
    }

    await decrement.click();
    await page.getByRole("heading", { name: "Your bag is taking a quiet moment." }).waitFor();
    assert.match(
      (await page.getByTestId("text-cart-quantity").innerText()).toLowerCase(),
      /0 pieces/,
    );
    assert.equal(await page.getByTestId("link-site-checkout").count(), 0);
    assert.equal(await page.getByRole("link", { name: "Browse sarees" }).count(), 1);
    assert.deepEqual(requests.map((request) => [request.method, request.body.lines?.[0]?.quantity ?? request.body.lineIds?.length]), [
      ["PATCH", 2],
      ["PATCH", 1],
      ["POST", 1],
    ]);
    assert.deepEqual(requests[2].body.lineIds, ["gid://shopify/CartLine/browser-line-123"]);

    await page.reload();
    await page.getByRole("heading", { name: "Your bag is taking a quiet moment." }).waitFor();
    assert.equal(await page.getByTestId("text-cart-items-count").count(), 0);
    await context.close();
  }
});

test("removes one product without affecting others and preserves removal after refresh", async () => {
  const secondLine = {
    ...cartResponse.lines[0],
    id: "gid://shopify/CartLine/browser-line-456",
    productTitle: "Narayanpet cotton saree",
    productHandle: "narayanpet-cotton-saree",
    unitPrice: "850.00",
    quantity: 1,
  };
  const savedCart = {
    id: "gid://shopify/Cart/multi-line-cart",
    totalQuantity: 2,
    lines: [{ ...cartResponse.lines[0], quantity: 1 }, secondLine],
  };
  const { context, page, requests } = await openCart({ savedCart });

  await page.getByRole("button", { name: "Remove", exact: true }).first().click();
  await page.getByRole("heading", { name: "Narayanpet cotton saree" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Kanchipuram silk saree" }).count(), 0);
  assert.equal(
    (await page.getByTestId("text-cart-items-count").innerText()).toLowerCase(),
    "your pieces · 1 piece",
  );
  assert.match(await page.getByTestId("text-shopify-cart-subtotal").innerText(), /850/);

  await page.reload();
  await page.getByRole("heading", { name: "Narayanpet cotton saree" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Kanchipuram silk saree" }).count(), 0);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body.lineIds, ["gid://shopify/CartLine/browser-line-123"]);

  await page.getByRole("button", { name: "Remove item" }).click();
  await page.getByRole("heading", { name: "Your bag is taking a quiet moment." }).waitFor();
  assert.equal(await page.getByTestId("link-site-checkout").count(), 0);
  await context.close();
});

test("removes a single-unit line immediately", async () => {
  const savedCart = { id: "gid://shopify/Cart/single-unit-cart", totalQuantity: 1 };
  const { context, page, requests } = await openCart({ savedCart });

  await page.getByTestId("button-decrease-quantity").click();
  await page.getByRole("heading", { name: "Your bag is taking a quiet moment." }).waitFor();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.deepEqual(requests[0].body.lineIds, ["gid://shopify/CartLine/browser-line-123"]);
  await context.close();
});

test("locks cart controls while a server update is pending", async () => {
  const savedCart = {
    id: "gid://shopify/Cart/serialized-update-cart",
    totalQuantity: 3,
    lines: [{ ...cartResponse.lines[0], quantity: 3 }],
  };
  const { context, page, requests } = await openCart({ savedCart, mutationDelay: 200 });
  const decrement = page.getByTestId("button-decrease-quantity");

  await decrement.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="button-decrease-quantity"]')?.disabled);
  assert.equal(await page.getByTestId("button-increase-quantity").isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "Remove", exact: true }).isDisabled(), true);
  assert.equal(await page.getByTestId("button-apply-shopify-discount").isDisabled(), true);
  assert.equal(requests.length, 1);

  await page.waitForFunction(
    () => document.querySelector('[data-testid="text-quantity"]')?.textContent === "2",
  );
  assert.equal(requests.length, 1);
  await context.close();
});

test("shows discounted final item prices plus the address-based carrier quote", async () => {
  const savedCart = { id: "gid://shopify/Cart/discounted-quote-cart", totalQuantity: 1 };
  const selectedOptions = [];
  const { context, page } = await openCheckout({
    savedCart,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...cartResponse,
        id: savedCart.id,
        discountAmount: "125.00",
        totalAmount: "1125.00",
        discountCodes: [{ code: "SILK10", applicable: true }],
      }),
    }),
    onQuoteRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        quoteId: "discounted-quote",
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        destinationCountryCode: "IN",
        currencyCode: "INR",
        itemSubtotal: "1250.00",
        discountAmount: "125.00",
        shippingAmount: "100.00",
        taxAmount: "0.00",
        totalAmount: "1225.00",
        parcelCount: 1,
        deliveryOptions: [
          { id: "10", amount: "100.00", currencyCode: "INR" },
          { id: "20", amount: "150.00", currencyCode: "INR" },
        ],
        selectedDeliveryOptionId: "10",
        excludedCharges: [],
      }),
    }),
    onShippingOptionRequest: async (route) => {
      const body = route.request().postDataJSON();
      selectedOptions.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          quoteId: "discounted-quote",
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          destinationCountryCode: "IN",
          currencyCode: "INR",
          itemSubtotal: "1250.00",
          discountAmount: "125.00",
          shippingAmount: "150.00",
          taxAmount: "0.00",
          totalAmount: "1275.00",
          parcelCount: 1,
          deliveryOptions: [
            { id: "10", amount: "100.00", currencyCode: "INR" },
            { id: "20", amount: "150.00", currencyCode: "INR" },
          ],
          selectedDeliveryOptionId: "20",
          excludedCharges: [],
        }),
      });
    },
  });

  assert.equal(await page.getByTestId("text-checkout-total").count(), 0);
  assert.match(await page.getByTestId("text-checkout-discount").innerText(), /125/);
  assert.match(await page.getByText("Shown after quote").innerText(), /Shown after quote/);
  assert.equal(await page.getByTestId("text-checkout-shipping").count(), 0);
  await page.getByTestId("input-checkout-email").fill("buyer@example.com");
  await page.getByTestId("input-checkout-phone").fill("+919876543210");
  await page.getByTestId("input-checkout-recipient").fill("Asha Rao");
  await page.getByTestId("input-checkout-address1").fill("12 Example Road");
  await page.getByTestId("input-checkout-city").fill("Chennai");
  await page.getByTestId("input-checkout-postal").fill("600001");
  await page.getByTestId("button-submit-checkout-details").click();
  await page.getByTestId("text-checkout-total").getByText(/1,225/).waitFor();
  assert.match(await page.getByTestId("text-checkout-item-subtotal").innerText(), /1,250/);
  assert.match(await page.getByTestId("text-checkout-discount").innerText(), /125/);
  assert.match(await page.getByTestId("text-checkout-shipping").innerText(), /100/);
  assert.equal(await page.getByTestId("text-checkout-tax").count(), 0);
  await page.getByTestId("select-checkout-delivery-option").selectOption("20");
  await page.getByTestId("text-checkout-total").getByText(/1,275/).waitFor();
  assert.match(await page.getByTestId("text-checkout-shipping").innerText(), /150/);
  assert.deepEqual(selectedOptions, [{ quoteId: "discounted-quote", deliveryOptionId: "20" }]);
  await assertNoProviderBrandInPublicCopy(page);
  await context.close();
});

test("delivery choice and order totals fit the mobile checkout viewport", async () => {
  const savedCart = { id: "gid://shopify/Cart/mobile-delivery-options", totalQuantity: 1 };
  const quoteResponse = {
    quoteId: "mobile-quote",
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    destinationCountryCode: "IN",
    currencyCode: "INR",
    itemSubtotal: "1250.00",
    discountAmount: "0.00",
    shippingAmount: "100.00",
    taxAmount: "0.00",
    totalAmount: "1350.00",
    parcelCount: 1,
    deliveryOptions: [
      { id: "10", amount: "100.00", currencyCode: "INR" },
      { id: "20", amount: "150.00", currencyCode: "INR" },
    ],
    selectedDeliveryOptionId: "10",
    excludedCharges: [],
  };
  const { context, page } = await openCheckout({
    savedCart,
    viewport: { width: 390, height: 844 },
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...cartResponse, id: savedCart.id }),
    }),
    onQuoteRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(quoteResponse),
    }),
    onShippingOptionRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...quoteResponse,
        shippingAmount: "150.00",
        totalAmount: "1400.00",
        selectedDeliveryOptionId: "20",
      }),
    }),
  });

  await page.getByTestId("input-checkout-email").fill("buyer@example.com");
  await page.getByTestId("input-checkout-phone").fill("+919876543210");
  await page.getByTestId("input-checkout-recipient").fill("Asha Rao");
  await page.getByTestId("input-checkout-address1").fill("12 Example Road");
  await page.getByTestId("input-checkout-city").fill("Chennai");
  await page.getByTestId("input-checkout-postal").fill("600001");
  await page.getByTestId("button-submit-checkout-details").click();
  await page.getByTestId("select-checkout-delivery-option").selectOption("20");
  await page.getByTestId("text-checkout-total").getByText(/1,400/).waitFor();
  const bounds = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(bounds.scrollWidth <= bounds.clientWidth + 1);
  await assertNoProviderBrandInPublicCopy(page);
  await context.close();
});

test("shows only server-verified Shopify order status after Cashfree returns", async () => {
  const savedCart = { id: "gid://shopify/Cart/verified-return-cart", totalQuantity: 1 };
  const orderId = "cashfree-return-123";
  const { context, page } = await openCheckout({
    savedCart,
    returnOrderId: orderId,
    onCartRequest: (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...cartResponse, id: savedCart.id }),
    }),
    onPaymentStatusRequest: async (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get("orderId"), orderId);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          orderId,
          status: "shopify_synced",
          paymentStatus: "PAID",
          shopifyOrderName: "#1001",
          message: "Sandbox payment verified and Shopify test order recorded; no shipment was booked.",
        }),
      });
    },
  });

  await page.getByTestId("status-cashfree-payment").getByRole("heading", { name: "Your order is recorded." }).waitFor();
  const paymentStateText = await page.getByTestId("status-cashfree-payment").innerText();
  assert.match(paymentStateText, /Delivery updates will appear here when available/i);
  assert.doesNotMatch(paymentStateText, /shipped/i);
  assert.doesNotMatch(paymentStateText, /Shopify|Cashfree|Shiprocket/i);
  assert.equal(await page.getByRole("link", { name: /View your orders/ }).getAttribute("href"), "/Orders");
  await context.close();
});

test("explains the India market setup blocker instead of showing an empty checkout", async () => {
  const savedCart = { id: "gid://shopify/Cart/india-market-cart", totalQuantity: 0 };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((cart) => localStorage.setItem("kq-shopify-cart", JSON.stringify(cart)), savedCart);
  const page = await context.newPage();
  await page.route("**/api/shopify/cart**", (route) => route.fulfill({
    status: 409,
    contentType: "application/json",
    body: JSON.stringify({ error: "This store is not currently set up to deliver to India. Please contact the store owner." }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=cart`);
  await page.getByTestId("error-shopify-cart-load").getByText(/not currently set up to deliver to India/i).waitFor();
  assert.equal(await page.getByTestId("link-site-checkout").count(), 0);
  await context.close();
});

test("does not claim a product was added when Shopify blocks the India market", async () => {
  const { context, page } = await openProduct();
  await page.route("**/api/shopify/cart", (route) => route.fulfill({
    status: 409,
    contentType: "application/json",
    body: JSON.stringify({ error: "This store is not currently set up to deliver to India. Please contact the store owner." }),
  }));

  await page.getByTestId("button-add-shopify-to-cart").click();
  await page.getByRole("alert").getByText(/not currently set up to deliver to India/i).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("kq-shopify-cart")), null);
  await context.close();
});

test("retries a failed checkout cart refresh with the same saved cart ID", async () => {
  const savedCart = { id: "gid://shopify/Cart/retry-saved-cart", totalQuantity: 1 };
  const requestedCartIds = [];
  let attempt = 0;
  const { context, page } = await openCheckout({
    savedCart,
    onCartRequest: async (route) => {
      const requestUrl = new URL(route.request().url());
      requestedCartIds.push(requestUrl.searchParams.get("cartId"));
      attempt += 1;
      if (attempt === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Shopify is temporarily unavailable." }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...cartResponse, id: savedCart.id }),
      });
    },
  });

  await page.getByRole("alert").getByText(/We could not refresh this bag just now/i).waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /Shopify|Cashfree|Shiprocket/i);
  assert.equal(await page.getByTestId("button-retry-shopify-cart-refresh").isVisible(), true);
  await page.getByTestId("button-retry-shopify-cart-refresh").click();

  const checkoutButton = page.getByTestId("button-submit-checkout-details");
  await checkoutButton.waitFor();
  assert.deepEqual(requestedCartIds, [savedCart.id, savedCart.id]);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("kq-shopify-cart"))),
    savedCart,
  );
  await context.close();
});

test("delivery progress separates the current stage from expandable courier scans on desktop", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${origin}${fixtureUrl}?screen=shipment-progress`);

  const journey = page.getByTestId("progress-shipment-0");
  await journey.waitFor();
  assert.equal(await journey.locator(":scope > li").count(), 5);
  assert.equal(await journey.locator('[aria-current="step"] strong').innerText(), "In transit");
  assert.equal(await page.getByTestId("latest-scan-shipment-0").isVisible(), true);
  assert.equal(await page.getByTestId("details-shipment-history-0").getAttribute("open"), null);
  assert.equal(await page.getByTestId("text-tracking-number-0").innerText(), "CHN-5482-9137");
  await page.getByTestId("details-shipment-history-0").locator("summary").click();
  assert.equal(await page.getByTestId("timeline-shipment-0").locator(":scope > li").count(), 4);
  assert.equal(await page.getByTestId("event-shipment-0-3").innerText().then((text) => /DATA RECEIVED/.test(text)), true);
  await context.close();
});

test("delivery progress fits a phone viewport without horizontal page overflow", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(`${origin}${fixtureUrl}?screen=shipment-progress`);
  await page.getByTestId("progress-shipment-0").waitFor();

  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
  assert.equal(await page.locator(".shipment-progress-step[aria-current='step']").count(), 1);
  await page.getByTestId("details-shipment-history-0").locator("summary").click();
  assert.equal(await page.getByTestId("timeline-shipment-0").isVisible(), true);
  await context.close();
});

test("delivery progress never exposes tracking for an unpaid order", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${origin}${fixtureUrl}?screen=shipment-progress&paid=0`);

  await page.getByTestId("notice-shipment-0").waitFor();
  assert.match(await page.getByTestId("notice-shipment-0").innerText(), /after payment is confirmed/i);
  assert.equal(await page.getByTestId("progress-shipment-0").count(), 0);
  assert.equal(await page.getByTestId("text-tracking-number-0").count(), 0);
  assert.equal(await page.getByTestId("latest-scan-shipment-0").count(), 0);
  await context.close();
});

test("Shop by Collection cards scroll horizontally on desktop and phones without subcategory boxes", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, hasTouch: true });
  const page = await context.newPage();
  const products = ["Narayanpet", "Pochampally"].map((tradition, index) => ({
    ...productResponse.products[0],
    id: `gid://shopify/Product/collection-card-${index}`,
    handle: `collection-card-${index}`,
    title: `${tradition} handloom saree`,
    attributes: {
      ...productResponse.products[0].attributes,
      fabric: null,
      regionalHandloom: tradition,
      craftTechnique: null,
      region: "Telangana",
      colour: null,
    },
    collections: [],
  }));
  const contentItems = products.map((product, index) => ({
    id: `collection-card-image-${index}`,
    kind: "home_image",
    placement: "regional_handloom_tile",
    title: product.attributes.regionalHandloom,
    imageUrl: `https://cdn.example.test/collection-${index}-landscape.jpg`,
    mobileImageUrl: `https://cdn.example.test/collection-${index}-mobile.jpg`,
    imageFit: index === 0 ? "cover" : "contain",
    desktopImageAspectRatio: "4:3",
    mobileImageAspectRatio: "5:4",
    altText: `Saree detail for ${product.attributes.regionalHandloom}`,
    focalPointX: index === 0 ? 15 : 70,
    focalPointY: index === 0 ? 90 : 20,
    published: true,
    sortOrder: index,
  }));
  await page.route("**/api/categories", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      categories: [
        { id: "cat-narayanpet", name: "Narayanpet", slug: "narayanpet", categoryType: "Regional Handlooms", productField: "regionalHandloom", parentId: null, displayOrder: 0, active: true, visible: true, archivedAt: null, description: null, imageUrl: null, legacyValues: ["Narayanpet"] },
        { id: "cat-narayanpet-cottons", name: "Cottons", slug: "narayanpet-cottons", categoryType: "Regional Handlooms", productField: "regionalHandloom", parentId: "cat-narayanpet", displayOrder: 0, active: true, visible: true, archivedAt: null, description: null, imageUrl: null, legacyValues: ["Narayanpet Cottons"] },
        { id: "cat-pochampally", name: "Pochampally", slug: "pochampally", categoryType: "Regional Handlooms", productField: "regionalHandloom", parentId: null, displayOrder: 1, active: true, visible: true, archivedAt: null, description: null, imageUrl: null, legacyValues: ["Pochampally"] },
      ],
    }),
  }));
  await page.route("**/api/shopify/products", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products, totalPublishedProducts: products.length, truncated: false }),
  }));
  await page.route("**/api/site-content", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ items: contentItems }),
  }));
  await page.goto(`${origin}${fixtureUrl}?screen=home`);
  await page.getByRole("heading", { name: "Shop by Collection", exact: true }).waitFor();
  const track = page.locator(".home-collection-track");
  const cards = track.locator("> a");
  await cards.first().waitFor();
  assert.equal(await cards.count(), 2);
  assert.equal(await page.locator("#shop-by-collection .home-category-subsections").count(), 0);

  for (const width of [360, 375, 390, 430, 1366, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await track.evaluate(element => {
      const trackRect = element.getBoundingClientRect();
      const cards = [...element.querySelectorAll(":scope > a")].map(card => {
        const image = card.querySelector(".home-collection-image");
        const imageRect = image.getBoundingClientRect();
        const img = image.querySelector("img");
        const imageStyle = getComputedStyle(img);
        return {
          cardRect: card.getBoundingClientRect().toJSON(),
          imageRect: imageRect.toJSON(),
          ratio: imageRect.width / imageRect.height,
          objectFit: imageStyle.objectFit,
          objectPosition: imageStyle.objectPosition,
          mobileImage: image.querySelector("source")?.getAttribute("srcset"),
          titleVisible: Boolean(card.querySelector("h3")?.textContent?.trim()),
          ctaVisible: Boolean(card.querySelector(".eyebrow")?.textContent?.trim()),
        };
      });
      return {
        trackRect: trackRect.toJSON(),
        trackScrollWidth: element.scrollWidth,
        trackClientWidth: element.clientWidth,
        overflowX: getComputedStyle(element).overflowX,
        cards,
      };
    });
    assert.equal(dimensions.cards.every(card => card.titleVisible && card.ctaVisible), true, `${width}px cards should keep their full titles and links`);
    assert.equal(dimensions.cards[0].objectFit, "cover");
    assert.equal(dimensions.cards[1].objectFit, "contain");
    assert.equal(dimensions.cards[0].mobileImage, "https://cdn.example.test/collection-0-mobile.jpg");
    if (width <= 767) {
      assert.equal(dimensions.overflowX, "auto");
      assert.ok(dimensions.trackScrollWidth > dimensions.trackClientWidth, `${width}px collection cards should scroll horizontally`);
      assert.ok(Math.abs(dimensions.cards[0].ratio - 1.25) < 0.03, `${width}px mobile card image should use 5:4 framing`);
      assert.ok(dimensions.cards[1].cardRect.x < dimensions.trackRect.right, `${width}px should reveal part of the next card`);
      assert.ok(dimensions.cards[1].cardRect.x > dimensions.trackRect.x, `${width}px next card should begin after the first card`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px page should not gain horizontal overflow`);
    } else {
      assert.ok(Math.abs(dimensions.cards[0].ratio - 4 / 3) < 0.03, `${width}px desktop card image should use 4:3 framing`);
      assert.ok(Math.abs(dimensions.cards[0].cardRect.width - dimensions.cards[1].cardRect.width) < 1, `${width}px desktop cards should have consistent widths`);
      assert.ok(Math.abs(dimensions.cards[0].cardRect.y - dimensions.cards[1].cardRect.y) < 1, `${width}px desktop cards should share a row`);
      assert.ok(dimensions.cards[0].cardRect.width <= 460, `${width}px desktop collection cards should stay within the carousel width`);
      assert.ok(Math.abs(dimensions.cards[0].cardRect.x - dimensions.trackRect.x) < 2, `${width}px desktop cards should stay aligned to the collection section`);
      assert.equal(dimensions.overflowX, "auto");
      const overflow = await track.evaluate(element => {
        const extraCard = element.querySelector(":scope > a").cloneNode(true);
        element.append(extraCard);
        const trackRect = element.getBoundingClientRect();
        const cards = [...element.querySelectorAll(":scope > a")].map(card => card.getBoundingClientRect());
        const result = {
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          trackRect: trackRect.toJSON(),
          cards: cards.map(rect => rect.toJSON()),
        };
        extraCard.remove();
        return result;
      });
      assert.ok(overflow.scrollWidth > overflow.clientWidth, `${width}px desktop collection row should scroll horizontally`);
      assert.ok(Math.abs(overflow.cards[2].y - overflow.cards[0].y) < 1, `${width}px additional collections should stay in the same row`);
      assert.ok(overflow.cards[2].right > overflow.trackRect.right, `${width}px additional collections should extend past the right edge`);
    }
  }

  await page.setViewportSize({ width: 1024, height: 900 });
  const extraCollectionLayout = await track.evaluate(element => {
    const extraCard = element.querySelector(":scope > a").cloneNode(true);
    extraCard.dataset.testCollectionCard = "additional";
    element.append(extraCard);
    const trackRect = element.getBoundingClientRect();
    const cards = [...element.querySelectorAll(":scope > a")].map(card => card.getBoundingClientRect());
    const scrollWidth = element.scrollWidth;
    const clientWidth = element.clientWidth;
    extraCard.remove();
    return { trackRect: trackRect.toJSON(), cards: cards.map(rect => rect.toJSON()), scrollWidth, clientWidth };
  });
  assert.ok(Math.abs(extraCollectionLayout.cards[2].y - extraCollectionLayout.cards[0].y) < 1, "additional desktop collections should stay in the same row");
  assert.ok(extraCollectionLayout.cards[2].right > extraCollectionLayout.trackRect.right, "additional desktop collections should extend past the right edge");
  assert.ok(extraCollectionLayout.scrollWidth > extraCollectionLayout.clientWidth, "desktop collections should be scrollable");
  await context.close();
});

test("Koushikii’s Edit categories link products through the Home section and Collections menu", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const categories = [
    {
      id: "edit-root",
      name: "Koushikii’s Edit",
      slug: "koushikiis-edit",
      categoryType: "Koushikii’s Edit",
      productField: "koushikiiEdit",
      parentId: null,
      description: "A curated edit of handloom sarees.",
      imageUrl: null,
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Koushikii’s Edit"],
      archivedAt: null,
    },
    {
      id: "edit-festive",
      name: "Festive",
      slug: "festive",
      categoryType: "Koushikii’s Edit",
      productField: "koushikiiEdit",
      parentId: "edit-root",
      description: "Sarees for celebrations.",
      imageUrl: null,
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Festive"],
      archivedAt: null,
    },
    {
      id: "edit-casual",
      name: "Casual",
      slug: "casual",
      categoryType: "Koushikii’s Edit",
      productField: "koushikiiEdit",
      parentId: "edit-root",
      description: "Comfortable everyday drapes.",
      imageUrl: null,
      displayOrder: 1,
      visible: true,
      active: true,
      legacyValues: ["Casual"],
      archivedAt: null,
    },
    {
      id: "weave-root",
      name: "Ikat",
      slug: "ikat",
      categoryType: "Weave / Print",
      productField: "craftTechnique",
      parentId: null,
      description: null,
      imageUrl: null,
      displayOrder: 0,
      visible: true,
      active: true,
      legacyValues: ["Ikat"],
      archivedAt: null,
    },
  ];
  const makeEditProduct = (suffix, title, editCategory, fabric, price, createdAt) => ({
    ...productResponse.products[0],
    id: `gid://shopify/Product/koushikii-edit-${suffix}`,
    handle: `koushikii-edit-${suffix}`,
    title,
    createdAt,
    attributes: {
      ...productResponse.products[0].attributes,
      fabric,
      koushikiiEdit: editCategory,
    },
    collections: [],
    variants: productResponse.products[0].variants.map((variant, index) => ({
      ...variant,
      id: `gid://shopify/ProductVariant/koushikii-edit-${suffix}-${index}`,
      price: price.toFixed(2),
    })),
  });
  const products = [
    makeEditProduct("casual", "Indigo everyday saree", "Casual", "Cotton", 2200, "2026-11-01T00:00:00Z"),
    makeEditProduct("festive-high", "Kanchipuram silk drape", "Festive", "Silk", 6500, "2026-10-22T00:00:00Z"),
    makeEditProduct("festive-low", "Banarasi wedding saree", "Festive", "Cotton", 3500, "2026-09-03T00:00:00Z"),
  ];

  await page.route("**/api/shopify/products", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ products, totalPublishedProducts: products.length, truncated: false }),
  }));
  await page.route("**/api/categories", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await page.route("**/api/site-content", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ items: [] }),
  }));

  await page.goto(`${origin}${fixtureUrl}?screen=home`);
  const section = page.locator("#koushikii-edit");
  await section.getByRole("heading", { name: "Koushikii’s Edit", exact: true }).waitFor();
  await section.getByRole("heading", { name: "Festive", exact: true }).waitFor();
  await section.getByRole("heading", { name: "Casual", exact: true }).waitFor();
  assert.equal(await page.locator(".home-technique-section").count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Shop by Weave", exact: true }).count(), 0);
  assert.match(await section.getByRole("link", { name: "Shop all →" }).getAttribute("href"), /Collections\?categoryId=edit-root$/);

  await page.locator(".collection-nav > summary").click();
  const menu = page.locator(".mega-menu");
  assert.equal(await menu.locator(":scope > .mega-menu-section").count(), 3);
  assert.equal(await menu.getByText("Weave / Print", { exact: true }).count(), 0);
  assert.equal(await menu.locator(".mega-menu-koushikii-edit > strong").innerText(), "Koushikii’s Edit");
  const menuColumns = await menu.locator(":scope > .mega-menu-section").evaluateAll((sections) =>
    sections.map((element) => element.getBoundingClientRect().x),
  );
  assert.ok(menuColumns[0] < menuColumns[1] && menuColumns[1] < menuColumns[2], "Koushikii’s Edit should occupy the former Weave / Print column");
  const menuLink = page.locator(".mega-menu-koushikii-edit .menu-category-root");
  await menuLink.waitFor();
  assert.match(await menuLink.getAttribute("href"), /Collections\?categoryId=edit-root$/);
  await menuLink.click();
  await page.waitForURL(/\/Collections\?categoryId=edit-root$/);
  await page.getByRole("heading", { name: "Koushikii’s Edit", exact: true }).waitFor();
  await page.getByText("Banarasi wedding saree", { exact: true }).waitFor();
  await page.getByText("Kanchipuram silk drape", { exact: true }).waitFor();
  await page.getByText("Indigo everyday saree", { exact: true }).waitFor();
  assert.equal(await page.locator(".products [data-testid^='card-shopify-']").count(), 3);

  const cardOrder = () => page.locator(".products [data-testid^='card-shopify-']").evaluateAll((cards) =>
    cards.map((card) => card.getAttribute("data-testid")),
  );
  await page.getByTestId("button-filter-sort").click();
  const sortSelect = page.getByTestId("select-collection-sort");
  await sortSelect.selectOption({ label: "Price: Low to High" });
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.deepEqual(await cardOrder(), [
    "card-shopify-koushikii-edit-casual",
    "card-shopify-koushikii-edit-festive-low",
    "card-shopify-koushikii-edit-festive-high",
  ]);
  await sortSelect.selectOption({ label: "Price: High to Low" });
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.deepEqual(await cardOrder(), [
    "card-shopify-koushikii-edit-festive-high",
    "card-shopify-koushikii-edit-festive-low",
    "card-shopify-koushikii-edit-casual",
  ]);
  await sortSelect.selectOption({ label: "Newest" });
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.deepEqual(await cardOrder(), [
    "card-shopify-koushikii-edit-casual",
    "card-shopify-koushikii-edit-festive-high",
    "card-shopify-koushikii-edit-festive-low",
  ]);

  await page.getByRole("checkbox", { name: "Filter by category Koushikii’s Edit", exact: true }).uncheck();
  await page.getByLabel("Filter by category Koushikii’s Edit / Festive").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.equal(await page.locator(".products [data-testid^='card-shopify-']").count(), 2);
  await page.locator(".filter-section.is-primary > summary").click();
  await page.getByLabel("Filter by fabric: Cotton").check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.deepEqual(await cardOrder(), ["card-shopify-koushikii-edit-festive-low"]);
  await page.getByRole("button", { name: "Remove Fabric filter Cotton" }).click();
  await page.locator(".filter-section").filter({ hasText: "Price Range" }).locator("summary").click();
  await page.getByLabel("Minimum price").fill("3000");
  await page.getByLabel("Maximum price").fill("4000");
  await page.getByRole("button", { name: "Apply Filters" }).click();
  assert.deepEqual(await cardOrder(), ["card-shopify-koushikii-edit-festive-low"]);
  await page.getByRole("button", { name: "Clear All" }).click();
  await page.getByTestId("input-collection-search").fill("Festive");
  assert.equal(await page.locator(".products [data-testid^='card-shopify-']").count(), 2);
  await page.getByRole("button", { name: "Clear All" }).click();
  assert.equal(await page.locator(".products [data-testid^='card-shopify-']").count(), 3);

  for (const viewport of [{ width: 900, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`${origin}${fixtureUrl}?screen=home`);
    await page.locator("#koushikii-edit").getByRole("heading", { name: "Festive", exact: true }).waitFor();
    await page.getByTestId("button-mobile-menu").click();
    await page.locator(".collection-nav > summary").click();
    const responsiveMenu = page.locator(".mega-menu");
    await responsiveMenu.locator(".mega-menu-koushikii-edit > strong").waitFor();
    assert.equal(await responsiveMenu.getByText("Weave / Print", { exact: true }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${viewport.width}px layout should not scroll horizontally`);
    const bounds = await responsiveMenu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1, `${viewport.width}px menu should fit the viewport`);
  }
  await context.close();
});
