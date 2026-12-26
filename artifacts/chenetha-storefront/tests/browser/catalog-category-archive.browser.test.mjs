import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { chromium } from "playwright-core";

const packageDir = new URL("../../", import.meta.url).pathname;
let server;
let browser;
let origin;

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
    env: { ...process.env, PORT: String(port), BASE_PATH: "/", NODE_ENV: "test" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Vite stopped before starting:\n${output}`);
    try {
      if ((await fetch(`${origin}/tests/browser/fixture.html`)).ok) return;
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

function category(id, name, parentId = null, displayOrder = 0, { categoryType = "Fabric", productField = "fabric" } = {}) {
  return {
    id,
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    categoryType,
    productField,
    parentId,
    description: null,
    imageUrl: null,
    displayOrder,
    visible: true,
    active: true,
    legacyValues: [name],
    archivedAt: null,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
  };
}

test("archiving an unused leaf removes only that category from admin and shopper navigation", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const categories = [
    category("cotton-root", "Cotton"),
    category("unused-cotton-leaf", "Unused Cotton", "cotton-root", 2),
    category("handloom-cotton-sibling", "Handloom Cotton", "cotton-root", 0),
    category("cotton-kala-sibling", "Kala Cotton", "cotton-root", 1),
  ];
  const products = [{
    id: "gid://shopify/Product/handloom-cotton-sibling",
    title: "Handloom cotton saree",
    fabric: "Handloom Cotton",
    regionalHandloom: "",
    craftTechnique: "",
  }];
  const categoriesBefore = structuredClone(categories);
  const productsBefore = structuredClone(products);
  const deleteRequests = [];
  const productWriteRequests = [];
  let adminCategoryReads = 0;
  let publicCategoryReads = 0;

  await context.route("**/api/shopify/admin/categories", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fulfill({ status: 405, body: "Unexpected category write." });
      return;
    }
    adminCategoryReads += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ categories: categories.filter((entry) => !entry.archivedAt) }),
    });
  });
  await context.route("**/api/shopify/admin/categories/**", async (route) => {
    if (route.request().method() !== "DELETE") {
      await route.fulfill({ status: 405, body: "Unexpected category mutation." });
      return;
    }
    const categoryId = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1) || "");
    deleteRequests.push(categoryId);
    const target = categories.find((entry) => entry.id === categoryId && !entry.archivedAt);
    if (!target) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Category not found." }) });
      return;
    }
    const assigned = products.some((product) => product.fabric.toLowerCase() === target.name.toLowerCase());
    if (assigned) {
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Category has assigned products." }) });
      return;
    }
    target.active = false;
    target.visible = false;
    target.archivedAt = "2026-12-05T01:00:00.000Z";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ id: categoryId, archived: true }),
    });
  });
  await context.route("**/api/shopify/admin/products", async (route) => {
    if (route.request().method() !== "GET") {
      productWriteRequests.push(route.request().method());
      await route.fulfill({ status: 405, body: "Product assignments must not change." });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ currencyCode: "INR", products }),
    });
  });
  await context.route("**/api/categories", async (route) => {
    publicCategoryReads += 1;
    const visibleCategories = categories.filter((entry) => entry.active && entry.visible && !entry.archivedAt);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ categories: visibleCategories }),
    });
  });
  await context.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ currencyCode: "INR", products: [] }),
  }));
  await context.route("**/api/shopify/storefront/promotions", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ promotions: [] }),
  }));

  const admin = await context.newPage();
  admin.on("pageerror", (error) => console.error("[category-admin-page-error]", error.message));
  try {
    await admin.goto(`${origin}/tests/browser/fixture.html?screen=category-admin`);
    await admin.getByRole("heading", { name: "Category management" }).waitFor();
    await admin.getByText("4 categories", { exact: true }).waitFor();
    await admin.getByTestId("category-node-unused-cotton-leaf").waitFor();
    assert.equal(await admin.getByTestId("category-node-handloom-cotton-sibling").locator(".category-count").textContent(), "0 subcategories · 1 products");

    let confirmationShown = false;
    admin.once("dialog", async (dialog) => {
      confirmationShown = true;
      assert.match(dialog.message(), /Archive “Unused Cotton”/);
      await dialog.accept();
    });
    await admin.getByRole("button", { name: "Archive Unused Cotton" }).click();
    await admin.getByText("Unused Cotton was archived.", { exact: false }).waitFor();
    await admin.getByText("3 categories", { exact: true }).waitFor();
    await admin.getByTestId("category-node-unused-cotton-leaf").waitFor({ state: "detached" });
    assert.equal(confirmationShown, true);
    assert.deepEqual(deleteRequests, ["unused-cotton-leaf"]);
    assert.equal(await admin.getByTestId("category-node-cotton-root").locator(":scope > details > summary .category-count").textContent(), "2 subcategories · 1 products");
    assert.equal(await admin.getByTestId("category-node-handloom-cotton-sibling").locator(".category-count").textContent(), "0 subcategories · 1 products");

    await admin.reload();
    await admin.getByRole("heading", { name: "Category management" }).waitFor();
    await admin.getByText("3 categories", { exact: true }).waitFor();
    assert.equal(await admin.getByTestId("category-node-unused-cotton-leaf").count(), 0);
    assert.equal(await admin.getByTestId("category-node-handloom-cotton-sibling").count(), 1);

    const navigation = await context.newPage();
    navigation.on("pageerror", (error) => console.error("[category-navigation-page-error]", error.message));
    await navigation.goto(`${origin}/tests/browser/fixture.html?screen=category-navigation`);
    const openFabricMenu = async () => {
      if (await navigation.locator(".mobile-menu").isVisible()) {
        await navigation.locator(".mobile-menu").click();
      }
      await navigation.locator(".collection-nav > summary").click();
      await navigation.getByRole("button", { name: "Cotton", exact: true }).waitFor();
      await navigation.getByRole("button", { name: "Cotton", exact: true }).click();
    };
    await openFabricMenu();
    await navigation.getByRole("link", { name: "Handloom Cotton", exact: true }).waitFor();
    assert.equal(await navigation.getByRole("link", { name: "Unused Cotton", exact: true }).count(), 0);
    assert.equal(await navigation.getByRole("link", { name: "Shop all →" }).getAttribute("href"), "/Collections?categoryId=cotton-root");
    const subcategoryList = navigation.locator('[aria-label="Cotton subcategories"]');
    assert.equal(await subcategoryList.evaluate((element) => getComputedStyle(element).display), "grid");
    assert.deepEqual(await subcategoryList.locator(":scope > .menu-tree-item > .menu-tree-row > a").allTextContents(), ["Handloom Cotton", "Kala Cotton"]);

    await navigation.setViewportSize({ width: 390, height: 844 });
    await navigation.reload();
    await openFabricMenu();
    await navigation.getByRole("link", { name: "Handloom Cotton", exact: true }).waitFor();
    assert.equal(await navigation.getByRole("link", { name: "Unused Cotton", exact: true }).count(), 0);
    assert.deepEqual(await navigation.locator('[aria-label="Cotton subcategories"] > .menu-tree-item > .menu-tree-row > a').allTextContents(), ["Handloom Cotton", "Kala Cotton"]);
    assert.equal(await navigation.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "the mobile navigation must not cause horizontal overflow");
    assert.ok(await navigation.getByRole("button", { name: "Cotton", exact: true }).evaluate((element) => element.getBoundingClientRect().height >= 44), "mobile category buttons must have touch-sized targets");
    assert.ok(adminCategoryReads >= 3, "the admin list should be fetched again after refresh");
    assert.ok(publicCategoryReads >= 2, "the public menu should reload visible categories after refresh");
    assert.deepEqual(categories.find((entry) => entry.id === "handloom-cotton-sibling"), categoriesBefore.find((entry) => entry.id === "handloom-cotton-sibling"));
    assert.deepEqual(products, productsBefore, "the existing sibling product assignment must not change");
    assert.deepEqual(productWriteRequests, [], "archiving a category must not write product assignments");
    await navigation.close();
  } finally {
    await admin.close();
    await context.close();
  }
});

test("empty Koushikii’s Edit field explains setup, then supports subclass assignment", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const categories = [category("cotton-root", "Cotton")];
  const categoryWrites = [];
  const productWrites = [];

  await context.route("**/api/shopify/admin/categories", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ categories }),
      });
      return;
    }
    if (request.method() !== "POST") {
      await route.fulfill({ status: 405, body: "Unexpected category mutation." });
      return;
    }
    const body = request.postDataJSON();
    categoryWrites.push(body);
    const created = {
      ...body,
      id: body.productField === "koushikiiEdit" && body.parentId ? "edit-festive" : "edit-root",
      legacyValues: [body.name],
      createdAt: "2026-12-12T00:00:00.000Z",
      updatedAt: "2026-12-12T00:00:00.000Z",
      archivedAt: null,
    };
    categories.push(created);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ category: created }),
    });
  });
  await context.route("**/api/shopify/admin/products", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ currencyCode: "INR", products: [] }),
      });
      return;
    }
    if (request.method() !== "POST") {
      await route.fulfill({ status: 405, body: "Unexpected product mutation." });
      return;
    }
    productWrites.push(request.postDataJSON());
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ product: { id: "gid://shopify/Product/fixture" } }),
    });
  });
  await context.route("**/api/shopify/admin/collections", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ collections: [] }),
  }));

  const emptyProduct = await context.newPage();
  await emptyProduct.goto(`${origin}/tests/browser/fixture.html`);
  await emptyProduct.getByRole("dialog").waitFor();
  const emptyEditField = emptyProduct.getByRole("combobox", { name: "Koushikii’s Edit parent category" });
  await emptyEditField.waitFor();
  assert.equal(await emptyEditField.locator("option").count(), 1);
  await emptyProduct.locator(".classification-field").filter({ has: emptyEditField })
    .getByText("Add categories first in Category Management.", { exact: true }).waitFor();
  await emptyProduct.getByTestId("button-close-product-form").click();
  await emptyProduct.getByTestId("fixture-closed").waitFor();
  await emptyProduct.close();

  const admin = await context.newPage();
  try {
    await admin.goto(`${origin}/tests/browser/fixture.html?screen=category-admin`);
    await admin.getByRole("heading", { name: "Category management" }).waitFor();
    await admin.getByRole("button", { name: "Add Koushikii’s Edit" }).click();
    const rootDialog = admin.getByRole("dialog");
    await rootDialog.getByLabel("Category name").waitFor();
    assert.equal(await rootDialog.getByLabel("Product classification").inputValue(), "koushikiiEdit");
    await rootDialog.getByRole("button", { name: "Save category" }).click();
    await admin.getByTestId("category-node-edit-root").waitFor();

    await admin.getByTestId("category-node-edit-root").getByRole("button", { name: "Add child" }).click();
    const childDialog = admin.getByRole("dialog");
    await childDialog.getByLabel("Category name").fill("Festive");
    assert.equal(await childDialog.getByLabel("Parent category").inputValue(), "edit-root");
    await childDialog.getByRole("button", { name: "Save category" }).click();
    await admin.getByTestId("category-node-edit-festive").waitFor();
    assert.deepEqual(categoryWrites.map(({ name, parentId, productField }) => ({ name, parentId, productField })), [
      { name: "Koushikii’s Edit", parentId: null, productField: "koushikiiEdit" },
      { name: "Festive", parentId: "edit-root", productField: "koushikiiEdit" },
    ]);

    const product = await context.newPage();
    await product.goto(`${origin}/tests/browser/fixture.html`);
    await product.getByRole("dialog").waitFor();
    await product.getByTestId("input-product-title").fill("Festive silk saree");
    await product.getByTestId("input-product-custom-id").fill("KOU-TEST-FESTIVE-01");
    await product.getByTestId("input-product-price").fill("4200");
    await product.getByTestId("input-product-inventory").fill("2");
    await product.getByTestId("input-product-weight").fill("0.75");
    await product.getByRole("combobox", { name: "Koushikii’s Edit parent category" }).selectOption("edit-root");
    await product.getByRole("combobox", { name: "Koushikii’s Edit subcategory level 1" }).selectOption("edit-festive");
    await product.getByRole("button", { name: "Add Koushikii’s Edit category" }).click();
    await product.getByText("Koushikii’s Edit / Festive", { exact: true }).waitFor();
    await product.getByTestId("button-save-product").click();
    await product.getByTestId("fixture-closed").waitFor();
    assert.equal(productWrites.length, 1);
    assert.equal(productWrites[0].customProductId, "KOU-TEST-FESTIVE-01");
    assert.equal(productWrites[0].koushikiiEdit, "Festive");
    await product.close();
  } finally {
    await admin.close();
    await context.close();
  }
});

test("collection menu preserves nested category levels and discloses regional subcategories", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const regional = { categoryType: "Regional Handlooms", productField: "regionalHandloom" };
  const categories = [
    category("cotton-root", "Cotton"),
    category("cotton-one", "Mercerized cotton", "cotton-root", 0),
    category("cotton-two", "Handloom Cotton", "cotton-root", 1),
    category("cotton-three", "Kala Cotton", "cotton-root", 2),
    category("cotton-four", "Kota Cottons", "cotton-root", 3),
    category("cotton-five", "Mul Mul cotton", "cotton-root", 4),
    category("mercerized-one", "Ikkat mercerized", "cotton-one", 0),
    category("mercerized-two", "Naaryanpet mercerized", "cotton-one", 1),
    category("handloom-one", "Kanchi Cottons", "cotton-two", 0),
    category("handloom-two", "Managalagiri Handloom", "cotton-two", 1),
    category("handloom-three", "Narayanpet Handloom", "cotton-two", 2),
    category("handloom-four", "Paithani Cotton", "cotton-two", 3),
    category("handloom-five", "Uppada Cotton", "cotton-two", 4),
    category("handloom-six", "Venkatagiri Handloom", "cotton-two", 5),
    category("narayanpet-root", "Narayanpet", null, 0, regional),
    category("narayanpet-one", "Narayanpet Cotton", "narayanpet-root", 0, regional),
    category("narayanpet-two", "Narayanpet Silk", "narayanpet-root", 1, regional),
    category("narayanpet-three", "Narayanpet Checks", "narayanpet-root", 2, regional),
  ];
  await context.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await context.route("**/api/shopify/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ currencyCode: "INR", products: [] }),
  }));
  await context.route("**/api/shopify/storefront/promotions", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ promotions: [] }),
  }));

  const page = await context.newPage();
  try {
    await page.goto(`${origin}/tests/browser/fixture.html?screen=category-navigation`);
    const openCollections = async () => {
      if (await page.locator(".mobile-menu").isVisible()) await page.locator(".mobile-menu").click();
      await page.locator(".collection-nav > summary").click();
    };
    await openCollections();
    await page.getByRole("button", { name: "Cotton", exact: true }).waitFor();
    await page.getByRole("button", { name: "Cotton", exact: true }).click();
    const cottonLinks = page.locator('[aria-label="Cotton subcategories"]');
    await cottonLinks.waitFor();
    assert.equal(await cottonLinks.evaluate((element) => getComputedStyle(element).display), "grid");
    assert.equal(await page.getByRole("button", { name: "Cotton", exact: true }).evaluate((element) => getComputedStyle(element).borderBottomWidth), "0px");
    assert.deepEqual(await cottonLinks.locator(":scope > .menu-tree-item > .menu-tree-row > a").allTextContents(), [
      "Mercerized cotton", "Handloom Cotton", "Kala Cotton", "Kota Cottons", "Mul Mul cotton",
    ]);
    assert.equal(await page.getByRole("link", { name: "Ikkat mercerized", exact: true }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Kanchi Cottons", exact: true }).count(), 0);
    await page.getByRole("button", { name: "Show Handloom Cotton subcategories" }).click();
    const handloomChildren = page.locator('[aria-label="Handloom Cotton subcategories"]');
    assert.deepEqual(await handloomChildren.getByRole("link").allTextContents(), [
      "Kanchi Cottons", "Managalagiri Handloom", "Narayanpet Handloom",
      "Paithani Cotton", "Uppada Cotton", "Venkatagiri Handloom",
    ]);
    await page.getByRole("button", { name: "Show Mercerized cotton subcategories" }).click();
    assert.deepEqual(
      await page.locator('[aria-label="Mercerized cotton subcategories"]').getByRole("link").allTextContents(),
      ["Ikkat mercerized", "Naaryanpet mercerized"],
    );

    const rootLink = page.getByRole("link", { name: "Narayanpet", exact: true });
    assert.equal(await rootLink.getAttribute("href"), "/Collections?categoryId=narayanpet-root");
    const disclosure = page.getByRole("button", { name: "Show Narayanpet subcategories" });
    assert.equal(await disclosure.getAttribute("aria-expanded"), "false");
    const controlledChildrenId = await disclosure.getAttribute("aria-controls");
    assert.ok(controlledChildrenId);
    assert.equal(await page.locator(`#${controlledChildrenId}`).evaluate((element) => element.hidden), true);
    assert.equal(await page.getByRole("link", { name: "Narayanpet Cotton", exact: true }).count(), 0);
    await disclosure.focus();
    await page.keyboard.press("Enter");
    const expandedDisclosure = page.getByRole("button", { name: "Hide Narayanpet subcategories" });
    assert.equal(await expandedDisclosure.getAttribute("aria-expanded"), "true");
    const regionalLinks = page.locator('[aria-label="Narayanpet subcategories"]');
    await regionalLinks.waitFor();
    assert.deepEqual(await regionalLinks.locator(":scope > .menu-tree-item > .menu-tree-row > a").allTextContents(), [
      "Narayanpet Cotton", "Narayanpet Silk", "Narayanpet Checks",
    ]);
    await expandedDisclosure.click();
    assert.equal(await page.getByRole("link", { name: "Narayanpet Cotton", exact: true }).count(), 0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await openCollections();
    await page.getByRole("button", { name: "Cotton", exact: true }).click();
    await page.getByRole("button", { name: "Show Handloom Cotton subcategories" }).waitFor();
    await page.getByRole("button", { name: "Show Handloom Cotton subcategories" }).click();
    await page.getByRole("link", { name: "Kanchi Cottons", exact: true }).waitFor();
    const mobileDisclosure = page.getByRole("button", { name: "Show Narayanpet subcategories" });
    assert.equal(await mobileDisclosure.getAttribute("aria-expanded"), "false");
    assert.ok(await mobileDisclosure.evaluate((element) => element.getBoundingClientRect().height >= 44));
    await mobileDisclosure.click();
    await page.getByRole("link", { name: "Narayanpet Cotton", exact: true }).waitFor();
    assert.ok(await page.locator('[aria-label="Narayanpet subcategories"] a').first().evaluate((element) => element.getBoundingClientRect().height >= 44));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "the mobile menu must not cause horizontal overflow");
  } finally {
    await page.close();
    await context.close();
  }
});

test("merchant catalog loads past the first 100 products and shows ID and stock", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const product = {
    id: "gid://shopify/Product/custom-id-search",
    title: "Marigold silk saree",
    handle: "marigold-silk-saree",
    description: "A silk handloom piece",
    productType: "Saree",
    status: "ACTIVE",
    tags: ["silk", "festive"],
    customProductId: "KOU-FESTIVE-2046",
    fabric: "Silk",
    regionalHandloom: "",
    blouseAvailability: "not_specified",
    craftTechnique: "",
    koushikiiEdit: "",
    region: "",
    colour: "",
    productDetails: {
      fabricComposition: "",
      sareeLength: "",
      blousePieceLength: "",
      borderDetails: "",
      designPattern: "",
      washCareInstructions: "",
      additionalInformation: "",
    },
    collectionIds: [],
    imageUrl: null,
    variants: [{
      id: "gid://shopify/ProductVariant/custom-id-search",
      title: "Default",
      price: "4200.00",
      weightKg: 0.75,
      inventoryQuantity: 2,
      inventoryTracked: true,
      inventoryPolicy: "DENY",
      selectedOptions: [{ name: "Title", value: "Default" }],
      inventoryLevels: [],
    }],
    options: [],
  };
  const otherProduct = {
    ...product,
    id: "gid://shopify/Product/other-search-result",
    title: "Indigo cotton saree",
    handle: "indigo-cotton-saree",
    customProductId: "KOU-COTTON-1002",
    tags: ["cotton"],
  };
  const products = [
    product,
    otherProduct,
    ...Array.from({ length: 104 }, (_, index) => ({
      ...product,
      id: `gid://shopify/Product/catalog-${index + 3}`,
      title: `Catalog test product ${index + 3}`,
      handle: `catalog-test-product-${index + 3}`,
      customProductId: `KOU-CATALOG-${index + 3}`,
    })),
  ];
  await context.route("**/api/shopify/admin/products**", async (route) => {
    const url = new URL(route.request().url());
    const productPath = decodeURIComponent(url.pathname);
    if (productPath.endsWith("/media")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ featuredMediaId: null, replacementStatus: null, media: [] }),
      });
      return;
    }
    if (productPath.endsWith(`/${encodeURIComponent(product.id)}`) || productPath.endsWith(`/${product.id}`)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ currencyCode: "INR", product }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ currencyCode: "INR", products }),
    });
  });
  await context.route("**/api/shopify/admin/inventory", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      refreshedAt: "2026-12-26T00:00:00.000Z",
      variants: [
        {
          productId: product.id,
          productTitle: product.title,
          productStatus: "ACTIVE",
          variantId: "gid://shopify/ProductVariant/stock-one",
          variantTitle: "Default",
          tracked: true,
          inventoryPolicy: "DENY",
          locations: [
            { locationId: "active-1", locationName: "Main", active: true, available: 2 },
            { locationId: "active-2", locationName: "Studio", active: true, available: 3 },
            { locationId: "inactive-1", locationName: "Closed", active: false, available: 50 },
          ],
        },
        {
          productId: product.id,
          productTitle: product.title,
          productStatus: "ACTIVE",
          variantId: "gid://shopify/ProductVariant/stock-two",
          variantTitle: "Red",
          tracked: true,
          inventoryPolicy: "DENY",
          locations: [{ locationId: "active-1", locationName: "Main", active: true, available: 4 }],
        },
      ],
    }),
  }));
  await context.route("**/api/shopify/admin/collections", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ collections: [] }),
  }));
  await context.route("**/api/shopify/admin/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories: [] }),
  }));

  const page = await context.newPage();
  try {
    await page.goto(`${origin}/tests/browser/fixture.html?screen=product-admin`);
    await page.getByRole("heading", { name: "Your products" }).waitFor();
    await page.getByTestId(`row-product-${product.id}`).waitFor();
    await page.getByTestId(`row-product-${otherProduct.id}`).waitFor();
    await page.getByTestId(`text-product-custom-id-${product.id}`).getByText("ID: KOU-FESTIVE-2046", { exact: true }).waitFor();
    await page.getByTestId(`text-product-stock-${product.id}`).getByText("Stock: 9 available", { exact: true }).waitFor();
    await page.getByText("Showing 1–10 of 106 products", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("catalog-product-scroll").locator(".product-row").count(), 10);
    for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
      await page.getByTestId("button-product-page-next").click();
    }
    await page.getByText("Showing 101–106 of 106 products", { exact: true }).waitFor();
    await page.getByTestId(`row-product-${products.at(-1).id}`).waitFor();
    assert.equal(await page.getByTestId("catalog-product-scroll").locator(".product-row").count(), 6);
    await page.getByTestId(`row-product-${product.id}`).waitFor({ state: "detached" });

    const search = page.getByTestId("input-search-products");
    await search.fill("festive-2046");
    await page.getByTestId(`row-product-${product.id}`).waitFor();
    await page.getByTestId(`row-product-${otherProduct.id}`).waitFor({ state: "detached" });
    await page.getByTestId(`button-edit-product-${product.id}`).click();
    await page.getByRole("dialog").waitFor();
    await page.getByTestId("input-product-custom-id").waitFor();
    assert.equal(await page.getByTestId("input-product-custom-id").inputValue(), "KOU-FESTIVE-2046");

    await page.getByTestId("button-close-product-form").click();
    await search.fill("no-such-custom-id");
    await page.getByRole("heading", { name: "No matching products" }).waitFor();
    await page.getByText("Try another name, tag, or custom ID.", { exact: true }).waitFor();

    await search.fill("   ");
    await page.getByTestId(`row-product-${product.id}`).waitFor();
    await page.getByTestId(`row-product-${otherProduct.id}`).waitFor();
  } finally {
    await page.close();
    await context.close();
  }
});

test("merchant can upload and save a category thumbnail", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const categories = [category("cotton-root", "Cotton")];
  const assetUrl = "/api/site-content/media/00000000-0000-4000-8000-000000000501";
  const savedCategory = [];
  let uploadRequests = 0;
  await context.route("**/api/shopify/admin/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await context.route("**/api/shopify/admin/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ currencyCode: "INR", products: [] }),
  }));
  await context.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await context.route("**/api/site-content/uploads", async (route) => {
    uploadRequests += 1;
    const body = route.request().postDataJSON();
    assert.equal(body.contentType, "image/png");
    assert.ok(body.size > 0);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        uploadUrl: "https://upload.example.test/signed",
        objectPath: "/objects/uploads/00000000-0000-4000-8000-000000000501",
        assetUrl,
      }),
    });
  });
  await context.route("https://upload.example.test/signed", (route) => route.fulfill({ status: 200, body: "" }));
  await context.route("**/api/shopify/admin/categories/cotton-root", async (route) => {
    assert.equal(route.request().method(), "PATCH");
    const body = route.request().postDataJSON();
    savedCategory.push(body);
    categories[0] = { ...categories[0], ...body };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ category: categories[0] }),
    });
  });

  const page = await context.newPage();
  try {
    await page.goto(`${origin}/tests/browser/fixture.html?screen=category-admin`);
    await page.getByRole("heading", { name: "Category management" }).waitFor();
    await page.getByTestId("category-node-cotton-root").getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog");
    const fileChooser = page.locator('.category-editor input[type="file"]');
    await fileChooser.setInputFiles({
      name: "cotton-thumbnail.png",
      mimeType: "image/png",
      buffer: Buffer.from("small image fixture"),
    });
    await dialog.getByRole("img", { name: "Category thumbnail preview" }).waitFor();
    await dialog.getByRole("button", { name: "Save category" }).click();
    await page.getByText("Category changes saved.", { exact: false }).waitFor();
    assert.equal(uploadRequests, 1);
    assert.equal(savedCategory.length, 1);
    assert.equal(savedCategory[0].imageUrl, assetUrl);
  } finally {
    await page.close();
    await context.close();
  }
});

test("merchant can remove and save an existing category thumbnail", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const assetUrl = "/api/site-content/media/00000000-0000-4000-8000-000000000503";
  const categories = [{ ...category("cotton-root", "Cotton"), imageUrl: assetUrl }];
  let savedCategory;
  await context.route("**/api/shopify/admin/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await context.route("**/api/shopify/admin/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ currencyCode: "INR", products: [] }),
  }));
  await context.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await context.route("**/api/shopify/admin/categories/cotton-root", async (route) => {
    assert.equal(route.request().method(), "PATCH");
    savedCategory = route.request().postDataJSON();
    categories[0] = { ...categories[0], ...savedCategory };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ category: categories[0] }),
    });
  });

  const page = await context.newPage();
  try {
    await page.goto(`${origin}/tests/browser/fixture.html?screen=category-admin`);
    await page.getByRole("heading", { name: "Category management" }).waitFor();
    await page.getByTestId("category-node-cotton-root").getByRole("button", { name: "Edit" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("img-category-thumbnail-preview").waitFor();
    await dialog.getByTestId("button-remove-category-thumbnail").click();
    assert.equal(await dialog.getByTestId("img-category-thumbnail-preview").count(), 0);
    assert.equal(await dialog.getByTestId("text-no-category-thumbnail").count(), 1);
    assert.equal(await dialog.getByLabel("Image / thumbnail URL").inputValue(), "");
    await dialog.getByRole("button", { name: "Save category" }).click();
    await page.getByText("Category changes saved.", { exact: false }).waitFor();
    assert.equal(savedCategory?.imageUrl, null);
  } finally {
    await page.close();
    await context.close();
  }
});

test("merchant can create a category with an uploaded site-media thumbnail path", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const categories = [category("cotton-root", "Cotton")];
  const assetUrl = "/api/site-content/media/00000000-0000-4000-8000-000000000502";
  let savedCategory;
  await context.route("**/api/shopify/admin/categories", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ categories }),
      });
      return;
    }
    const body = route.request().postDataJSON();
    savedCategory = { ...category("ikkat-category", body.name), ...body };
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ category: savedCategory }),
    });
  });
  await context.route("**/api/shopify/admin/products", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ currencyCode: "INR", products: [] }),
  }));
  await context.route("**/api/categories", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ categories }),
  }));
  await context.route("**/api/site-content/uploads", (route) => route.fulfill({
    status: 201,
    contentType: "application/json",
    body: JSON.stringify({
      uploadUrl: "https://upload.example.test/signed",
      objectPath: "/objects/uploads/00000000-0000-4000-8000-000000000502",
      assetUrl,
    }),
  }));
  await context.route("https://upload.example.test/signed", (route) => route.fulfill({ status: 200, body: "" }));

  const page = await context.newPage();
  try {
    await page.goto(`${origin}/tests/browser/fixture.html?screen=category-admin`);
    await page.getByRole("heading", { name: "Category management" }).waitFor();
    await page.getByRole("button", { name: "Add category" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Category name").fill("Ikkat");
    await dialog.getByLabel("Product classification").selectOption("craftTechnique");
    await page.locator('.category-editor input[type="file"]').setInputFiles({
      name: "ikkat-thumbnail.png",
      mimeType: "image/png",
      buffer: Buffer.from("small image fixture"),
    });
    await dialog.getByRole("img", { name: "Category thumbnail preview" }).waitFor();
    await dialog.getByRole("button", { name: "Save category" }).click();
    await page.getByText("Category changes saved.", { exact: false }).waitFor();
    assert.equal(savedCategory?.imageUrl, assetUrl);
    assert.equal(savedCategory?.categoryType, "Weave / Print");
    assert.equal(savedCategory?.productField, "craftTechnique");
  } finally {
    await page.close();
    await context.close();
  }
});
