import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: [new URL("../src/lib/shopifyCheckoutEnvironment.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
});

const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  createRequire(import.meta.url),
  module,
  module.exports,
);
const { isAllowedShopifyCheckoutStore } = module.exports;

async function withEnvironment(environment, callback) {
  const keys = [
    "NODE_ENV",
    "SHOPIFY_DEV_STORE_PREVIEW",
    "CASHFREE_ENVIRONMENT",
    "CHECKOUT_LIVE_ENABLED",
    "SHOPIFY_CONNECTION_MODE",
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) {
      if (Object.hasOwn(environment, key)) {
        const value = environment[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    await callback();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("allows only matching non-live Shopify stores in the explicit sandbox preview", async () => {
  await withEnvironment({
    NODE_ENV: "development",
    SHOPIFY_DEV_STORE_PREVIEW: "true",
    CASHFREE_ENVIRONMENT: "sandbox",
    CHECKOUT_LIVE_ENABLED: "false",
    SHOPIFY_CONNECTION_MODE: "replit",
  }, async () => {
    assert.equal(isAllowedShopifyCheckoutStore("preview-shop.myshopify.com"), true);
    assert.equal(
      isAllowedShopifyCheckoutStore("preview-shop.myshopify.com", "preview-shop.myshopify.com"),
      true,
    );
    assert.equal(
      isAllowedShopifyCheckoutStore("preview-shop.myshopify.com", "other-shop.myshopify.com"),
      false,
    );
    assert.equal(isAllowedShopifyCheckoutStore("gtnbsw-x3.myshopify.com"), false);
    assert.equal(isAllowedShopifyCheckoutStore("not-a-shop-domain.example"), false);
  });
});

test("rejects the development store unless every preview safety flag is set", async () => {
  const incompleteConfigurations = [
    { NODE_ENV: "production" },
    { SHOPIFY_DEV_STORE_PREVIEW: "false" },
    { CASHFREE_ENVIRONMENT: "production" },
    { CHECKOUT_LIVE_ENABLED: "true" },
    { SHOPIFY_CONNECTION_MODE: "direct" },
  ];

  for (const override of incompleteConfigurations) {
    await withEnvironment({
      NODE_ENV: "development",
      SHOPIFY_DEV_STORE_PREVIEW: "true",
      CASHFREE_ENVIRONMENT: "sandbox",
      CHECKOUT_LIVE_ENABLED: "false",
      SHOPIFY_CONNECTION_MODE: "replit",
      ...override,
    }, async () => {
      assert.equal(isAllowedShopifyCheckoutStore("preview-shop.myshopify.com"), false);
    });
  }
});

test("allows only the configured live store outside the sandbox preview", async () => {
  await withEnvironment({
    NODE_ENV: "production",
    SHOPIFY_DEV_STORE_PREVIEW: "true",
    CASHFREE_ENVIRONMENT: "sandbox",
    CHECKOUT_LIVE_ENABLED: "false",
    SHOPIFY_CONNECTION_MODE: "replit",
  }, async () => {
    assert.equal(isAllowedShopifyCheckoutStore("gtnbsw-x3.myshopify.com"), true);
    assert.equal(isAllowedShopifyCheckoutStore("preview-shop.myshopify.com"), false);
  });
});
