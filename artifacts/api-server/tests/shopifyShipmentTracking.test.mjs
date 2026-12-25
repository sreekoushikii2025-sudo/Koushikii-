import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: [new URL("../src/lib/shopifyShipmentTracking.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  plugins: [{
    name: "shopify-shipment-tracking-fixtures",
    setup(builder) {
      const stubs = {
        db: `
          const state = globalThis.__shopifyShipmentTrackingTest;
          const table = (names) => Object.fromEntries(names.map((name) => [name, { name }]));
          export const cashfreeCheckoutOrdersTable = table(["id","shopifyOrderId","paymentStatus","status"]);
          export const checkoutShipmentPackagesTable = table([
            "id","checkoutOrderId","packageIndex","courierId","courierName","quotedAmount","quoteInputs",
            "confirmedCourierId","confirmedCourierName","reconciliationRequired","status","awbCode","trackingUrl",
            "trackingStatus","trackingEvents","shopifyTrackingSyncStatus","shopifyTrackingSyncedAt",
            "shopifyTrackingFingerprint","shopifyTrackingSyncError","updatedAt"
          ]);
          function matches(condition, row) {
            if (!condition) return true;
            if (condition.op === "and") return condition.items.every((item) => matches(item, row));
            if (condition.op === "eq") return row[condition.column.name] === condition.value;
            if (condition.op === "lt") return new Date(row[condition.column.name]) < new Date(condition.value);
            return true;
          }
          function rowsFor(tableName) {
            return tableName === checkoutShipmentPackagesTable ? state.shipments : state.checkouts;
          }
          export const db = {
            select() {
              let selectedTable, condition, count = Infinity;
              const query = {
                from(tableName) { selectedTable = tableName; return this; },
                where(value) { condition = value; return this; },
                limit(value) { count = value; return this; },
                then(resolve, reject) {
                  return Promise.resolve(rowsFor(selectedTable).filter((row) => matches(condition, row)).slice(0, count)).then(resolve, reject);
                },
              };
              return query;
            },
            update(tableName) {
              let values, condition;
              const execute = () => {
                const updated = rowsFor(tableName).filter((row) => matches(condition, row));
                for (const row of updated) Object.assign(row, values);
                return updated;
              };
              const query = {
                set(value) { values = value; return this; },
                where(value) { condition = value; return this; },
                returning() { return Promise.resolve(execute()); },
                then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
              };
              return query;
            },
          };
        `,
        drizzle: `
          export const eq = (column, value) => ({ op: "eq", column, value });
          export const lt = (column, value) => ({ op: "lt", column, value });
          export const and = (...items) => ({ op: "and", items });
        `,
        shopify: `
          const state = globalThis.__shopifyShipmentTrackingTest;
          export async function shopifyAdminRequest(query, variables) {
            state.calls.push({ query, variables });
            if (query.includes("WebsiteOrderTrackingStore")) {
              return { shop: { myshopifyDomain: state.domain } };
            }
            if (query.includes("ReadWebsiteOrderTrackingState")) {
              return { order: { id: state.orderId, customAttributes: [...state.attributes], fulfillments: [...state.fulfillments] } };
            }
            if (query.includes("WebsiteFulfillmentCapabilities")) {
              return { shop: { myshopifyDomain: state.domain }, currentAppInstallation: { accessScopes: state.scopes.map((handle) => ({ handle })) } };
            }
            if (query.includes("ReadWebsiteFulfillmentOrders")) {
              return { order: { id: state.orderId, fulfillmentOrders: state.fulfillmentOrders } };
            }
            if (query.includes("UpdateWebsiteOrderTrackingAttributes")) {
              state.attributes = variables.input.customAttributes;
              return { orderUpdate: { userErrors: [] } };
            }
            if (query.includes("CreateWebsiteFulfillment")) {
              state.createCalls += 1;
              const input = variables.fulfillment;
              if (state.failFulfillmentAfterCreate) {
                state.failFulfillmentAfterCreate = false;
                state.fulfillments.push({
                  id: "gid://shopify/Fulfillment/1",
                  trackingInfo: [{ number: input.trackingInfo.number, company: input.trackingInfo.company, url: input.trackingInfo.url ?? null }],
                });
                throw new Error("simulated response timeout after Shopify accepted fulfillment");
              }
              if (state.failFulfillmentOnce) {
                state.failFulfillmentOnce = false;
                throw new Error("simulated temporary Shopify failure");
              }
              state.fulfillments.push({
                id: "gid://shopify/Fulfillment/1",
                trackingInfo: [{ number: input.trackingInfo.number, company: input.trackingInfo.company, url: input.trackingInfo.url ?? null }],
              });
              state.lastFulfillmentInput = input;
              return { fulfillmentCreate: { fulfillment: { id: "gid://shopify/Fulfillment/1" }, userErrors: [] } };
            }
            if (query.includes("UpdateWebsiteFulfillmentTracking")) {
              state.updateTrackingCalls += 1;
              return { fulfillmentTrackingInfoUpdate: { userErrors: [] } };
            }
            throw new Error("Unexpected Shopify operation");
          }
          export function assertNoUserErrors(errors) {
            if (errors?.[0]?.message) throw new Error(errors[0].message);
          }
        `,
      };
      for (const [key, pattern] of [
        ["db", /@workspace\/db$/],
        ["drizzle", /drizzle-orm$/],
        ["shopify", /shopifyAdminClient$/],
      ]) {
        builder.onResolve({ filter: pattern }, () => ({ path: key, namespace: "tracking-test" }));
      }
      builder.onLoad({ filter: /.*/, namespace: "tracking-test" }, ({ path }) => ({
        contents: stubs[path],
        loader: "js",
      }));
    },
  }],
});

function fixture(overrides = {}) {
  const shipment = {
    id: "shipment-1",
    checkoutOrderId: "checkout-1",
    packageIndex: 0,
    courierId: "44",
    courierName: "Surface Economy",
    quotedAmount: "20.00",
    quoteInputs: {
      pickupPostcode: "500007",
      destinationPostcode: "500008",
      destinationCountryCode: "IN",
      currencyCode: "INR",
      weightKg: 1.5,
      lengthCm: 33,
      breadthCm: 37.5,
      heightCm: 5,
      declaredValue: "100.00",
      mode: "Surface",
      items: [{ sku: "SAREE-1", units: 1, sellingPrice: "100.00" }],
    },
    confirmedCourierId: "44",
    confirmedCourierName: "Surface Economy",
    reconciliationRequired: false,
    status: "booked",
    awbCode: "AWB-12345",
    trackingUrl: "https://tracking.example.invalid/AWB-12345",
    trackingStatus: "Shipment booked",
    trackingEvents: [],
    shopifyTrackingSyncStatus: "not_started",
    shopifyTrackingSyncedAt: null,
    shopifyTrackingFingerprint: null,
    shopifyTrackingSyncError: null,
    updatedAt: new Date(Date.now() - 120_000),
  };
  const state = {
    orderId: "gid://shopify/Order/123",
    domain: "gtnbsw-x3.myshopify.com",
    scopes: [
      "read_merchant_managed_fulfillment_orders",
      "write_merchant_managed_fulfillment_orders",
    ],
    attributes: [{ key: "Cashfree order ID", value: "cf-123" }],
    fulfillments: [],
    fulfillmentOrders: {
      nodes: [{
        id: "gid://shopify/FulfillmentOrder/1",
        status: "OPEN",
        lineItems: { nodes: [{ id: "gid://shopify/FulfillmentOrderLineItem/1", sku: "SAREE-1", remainingQuantity: 1 }] },
      }],
      pageInfo: { hasNextPage: false },
    },
    calls: [],
    createCalls: 0,
    updateTrackingCalls: 0,
    failFulfillmentOnce: false,
    failFulfillmentAfterCreate: false,
    shipments: [shipment],
    checkouts: [{
      id: "checkout-1",
      shopifyOrderId: "gid://shopify/Order/123",
      paymentStatus: "paid",
      status: "completed",
    }],
    ...overrides,
  };
  return state;
}

function load(state) {
  globalThis.__shopifyShipmentTrackingTest = state;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports;
}

test("saves a confirmed AWB to Shopify without marking the package picked up", async (t) => {
  const state = fixture();
  const { syncShopifyShipmentTracking } = load(state);
  t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

  const result = await syncShopifyShipmentTracking("shipment-1");

  assert.equal(result.status, "synced");
  assert.equal(state.shipments[0].status, "booked");
  assert.equal(state.createCalls, 0);
  const attributes = new Map(state.attributes.map(({ key, value }) => [key, value]));
  assert.equal(JSON.parse(attributes.get("Website courier quote 1")).courierId, "44");
  assert.equal(JSON.parse(attributes.get("Website parcel tracking 1")).awbCode, "AWB-12345");
});

test("creates one Shopify fulfillment only after carrier pickup is confirmed", async (t) => {
  const state = fixture();
  state.shipments[0].status = "picked_up";
  state.shipments[0].trackingStatus = "Picked up";
  const { syncShopifyShipmentTracking } = load(state);
  t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

  const first = await syncShopifyShipmentTracking("shipment-1");
  const duplicate = await syncShopifyShipmentTracking("shipment-1");

  assert.equal(first.status, "synced");
  assert.equal(duplicate.status, "synced");
  assert.equal(state.createCalls, 1);
  assert.equal(state.fulfillments.length, 1);
  assert.deepEqual(state.lastFulfillmentInput.lineItemsByFulfillmentOrder, [{
    fulfillmentOrderId: "gid://shopify/FulfillmentOrder/1",
    fulfillmentOrderLineItems: [{ id: "gid://shopify/FulfillmentOrderLineItem/1", quantity: 1 }],
  }]);
  assert.equal(state.lastFulfillmentInput.notifyCustomer, false);
});

test("keeps a transient Shopify error visible and retries successfully", async (t) => {
  const state = fixture();
  state.shipments[0].status = "in_transit";
  state.shipments[0].trackingStatus = "In transit";
  state.failFulfillmentOnce = true;
  const { syncShopifyShipmentTracking } = load(state);
  t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

  const failed = await syncShopifyShipmentTracking("shipment-1");
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /temporary Shopify failure/);
  assert.equal(state.shipments[0].shopifyTrackingSyncStatus, "failed");

  const retried = await syncShopifyShipmentTracking("shipment-1");
  assert.equal(retried.status, "synced");
  assert.equal(state.createCalls, 2);
  assert.equal(state.fulfillments.length, 1);
});

test("reconciles before retrying an ambiguous fulfillment response", async (t) => {
  const state = fixture();
  state.shipments[0].status = "in_transit";
  state.shipments[0].trackingStatus = "In transit";
  state.failFulfillmentAfterCreate = true;
  const { syncShopifyShipmentTracking } = load(state);
  t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

  assert.equal((await syncShopifyShipmentTracking("shipment-1")).status, "failed");
  assert.equal((await syncShopifyShipmentTracking("shipment-1")).status, "synced");
  assert.equal(state.createCalls, 1);
  assert.equal(state.fulfillments.length, 1);
});

test("reports missing fulfillment permissions without hiding the saved tracking", async (t) => {
  const state = fixture({ scopes: [] });
  state.shipments[0].status = "picked_up";
  state.shipments[0].trackingStatus = "Picked up";
  const { syncShopifyShipmentTracking } = load(state);
  t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

  const result = await syncShopifyShipmentTracking("shipment-1");
  assert.equal(result.status, "failed");
  assert.match(result.error, /read_merchant_managed_fulfillment_orders and write_merchant_managed_fulfillment_orders/);
  assert.equal(state.shipments[0].awbCode, "AWB-12345");
});

for (const missingScope of [
  "read_merchant_managed_fulfillment_orders",
  "write_merchant_managed_fulfillment_orders",
]) {
  test(`reports only missing ${missingScope} and preserves tracking without creating fulfillment`, async (t) => {
    const scopes = [
      "read_merchant_managed_fulfillment_orders",
      "write_merchant_managed_fulfillment_orders",
    ].filter((scope) => scope !== missingScope);
    const state = fixture({ scopes });
    state.shipments[0].status = "picked_up";
    state.shipments[0].trackingStatus = "Picked up";
    const { syncShopifyShipmentTracking } = load(state);
    t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

    const result = await syncShopifyShipmentTracking("shipment-1");

    assert.equal(result.status, "failed");
    assert.equal(result.error, `Shopify fulfillment sync requires ${missingScope} access scopes.`);
    assert.equal(state.shipments[0].awbCode, "AWB-12345");
    const attributes = new Map(state.attributes.map(({ key, value }) => [key, value]));
    assert.equal(JSON.parse(attributes.get("Website parcel tracking 1")).awbCode, "AWB-12345");
    assert.equal(state.createCalls, 0);
    assert.equal(state.calls.some(({ query }) => query.includes("CreateWebsiteFulfillment")), false);
  });
}

test("refuses to write tracking to a Shopify store different from the checkout store", async (t) => {
  const state = fixture({ domain: "another-shop.myshopify.com" });
  const { syncShopifyShipmentTracking } = load(state);
  t.after(() => { delete globalThis.__shopifyShipmentTrackingTest; });

  const result = await syncShopifyShipmentTracking("shipment-1");

  assert.equal(result.status, "failed");
  assert.match(result.error, /connected store is not gtnbsw-x3\.myshopify\.com/);
  assert.equal(state.attributes.length, 1);
});
