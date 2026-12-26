import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const compiled = await build({
  entryPoints: [new URL("../src/routes/shopify.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["express"],
  plugins: [{
    name: "shopify-product-custom-id-search",
    setup(builder) {
      builder.onResolve({ filter: /shopifyStorefrontClient$/ }, () => ({
        path: "storefront-client",
        namespace: "test",
      }));
      builder.onResolve({ filter: /shopifyAdminClient$/ }, () => ({
        path: "admin-client",
        namespace: "test",
      }));
      builder.onResolve({ filter: /logger$/ }, () => ({
        path: "logger",
        namespace: "test",
      }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({
        contents: {
          "storefront-client": [
            "export const shopifyStorefrontRequest = (...args) => storefrontRequest(...args);",
            "export const getShopifyCustomerAccountUrl = async () => 'https://chenetha.myshopify.com/account';",
          ].join("\n"),
          "admin-client": "export const shopifyAdminRequest = (...args) => adminRequest(...args);",
          logger: "export const logger = { error() {} };",
        }[path],
      }));
    },
  }],
});

const productId = "gid://shopify/Product/published-saree";
const variantId = "gid://shopify/ProductVariant/published-saree";
const customProductId = "KOU-2026-01";

function publishedProduct() {
  return {
    id: productId,
    createdAt: "2026-12-01T00:00:00Z",
    handle: "marigold-saree",
    title: "Marigold silk saree",
    description: "A handwoven silk saree",
    productType: "Saree",
    tags: ["silk"],
    fabric: null,
    regionalHandloom: null,
    blouseAvailability: null,
    craftTechnique: null,
    koushikiiEdit: null,
    region: null,
    colour: null,
    productDetails: null,
    collections: { nodes: [] },
    images: { nodes: [] },
    variants: {
      nodes: [{
        id: variantId,
        title: "Default Title",
        sku: null,
        availableForSale: true,
        quantityAvailable: 1,
        price: { amount: "1200.00", currencyCode: "INR" },
        selectedOptions: [{ name: "Title", value: "Default Title" }],
      }],
    },
  };
}

async function withServer(run) {
  const state = {
    storefrontCalls: [],
    adminCalls: [],
    publishedProducts: [publishedProduct()],
    customIds: new Map([
      [productId, customProductId],
      ["gid://shopify/Product/unpublished-saree", "KOU-DRAFT-99"],
    ]),
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", "storefrontRequest", "adminRequest", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
    async (query, variables) => {
      state.storefrontCalls.push({ query, variables });
      if (query.includes("query ChenethaProducts")) {
        return {
          products: {
            nodes: state.publishedProducts,
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        };
      }
      throw new Error(`Unexpected Shopify Storefront query: ${query}`);
    },
    async (query, variables) => {
      state.adminCalls.push({ query, variables });
      if (query.includes("query ShopifyVariantInventory")) {
        return {
          nodes: variables.ids.map((id) => ({
            id,
            inventoryQuantity: 1,
            inventoryPolicy: "DENY",
            inventoryItem: { tracked: true },
          })),
        };
      }
      if (query.includes("query ShopifyProductCustomIds")) {
        return {
          nodes: variables.ids.map((id) => state.customIds.has(id)
            ? { id, customProductIdMetafield: { value: state.customIds.get(id) } }
            : null),
        };
      }
      throw new Error(`Unexpected Shopify Admin query: ${query}`);
    },
  );

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.log = { error() {} }; next(); });
  app.use("/api", module.exports.default);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api`;
  try {
    await run({ state, endpoint });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("published product catalog exposes the code while ID lookup stays publication-scoped", async () => {
  await withServer(async ({ state, endpoint }) => {
    const catalogResponse = await fetch(`${endpoint}/shopify/products`);
    assert.equal(catalogResponse.status, 200);
    const catalog = await catalogResponse.json();
    assert.deepEqual(catalog.products.map((product) => product.id), [productId]);
    assert.equal(catalog.products[0].customProductId, customProductId);

    const lookupResponse = await fetch(
      `${endpoint}/shopify/products/search-by-custom-id?customProductId=${encodeURIComponent("  kou-2026-01  ")}`,
    );
    assert.equal(lookupResponse.status, 200);
    const lookup = await lookupResponse.json();
    assert.deepEqual(lookup.productIds, [productId]);
    assert.doesNotMatch(JSON.stringify(lookup), /KOU-2026-01/i);

    const unpublishedLookupResponse = await fetch(
      `${endpoint}/shopify/products/search-by-custom-id?customProductId=KOU-DRAFT-99`,
    );
    assert.equal(unpublishedLookupResponse.status, 200);
    assert.deepEqual((await unpublishedLookupResponse.json()).productIds, []);
    const customIdQuery = state.adminCalls.find(({ query }) => query.includes("ShopifyProductCustomIds"));
    assert.deepEqual(customIdQuery.variables.ids, [productId]);

    const tooLongResponse = await fetch(
      `${endpoint}/shopify/products/search-by-custom-id?customProductId=${"a".repeat(256)}`,
    );
    assert.equal(tooLongResponse.status, 400);
  });
});
