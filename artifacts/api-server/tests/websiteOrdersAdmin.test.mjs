import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const compiled = await build({
  entryPoints: [new URL("../src/routes/websiteOrders.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["express"],
  plugins: [{
    name: "website-orders-admin-fixtures",
    setup(builder) {
      const stubs = {
        auth: `export const requireMerchantAdmin = (req, res, next) =>
          req.get("x-test-admin") === "yes" ? next() : res.status(403).json({ error: "Forbidden" });`,
        db: `
          const state = globalThis.__websiteOrdersAdminTest;
          const table = (names) => Object.fromEntries(names.map((name) => [name, { name }]));
          export const cashfreeCheckoutOrdersTable = table([
            "id","shopifyOrderId","shopifyOrderName","status","paymentStatus","checkoutSnapshot",
            "currencyCode","itemSubtotal","discountAmount","shippingAmount","totalAmount","paidAt","createdAt"
          ]);
          export const checkoutShipmentPackagesTable = table([
            "id","checkoutOrderId","packageIndex","isActive","status","trackingStatus","awbCode","courierId","courierName",
            "quotedAmount","quoteInputs","confirmedCourierId","confirmedCourierName","reconciliationRequired",
            "reconciliationMessage","shopifyTrackingSyncStatus","shopifyTrackingSyncedAt",
            "shopifyTrackingFingerprint","shopifyTrackingSyncError","lastError","trackingUrl","estimatedDeliveryAt","trackingEvents"
          ]);
          function visit(condition, fn) {
            if (!condition) return;
            fn(condition);
            for (const child of condition.items ?? []) visit(child, fn);
          }
          function field(row, column) {
            return row?.[column?.name];
          }
          function includes(value, pattern) {
            return typeof value === "string" && value.toLowerCase().includes(String(pattern).replace(/^%|%$/g, "").replace(/\\\\([\\\\%_])/g, "$1").toLowerCase());
          }
          function matches(row, condition, contextRow = row) {
            if (!condition) return true;
            if (condition.op === "and") return condition.items.every((child) => matches(row, child, contextRow));
            if (condition.op === "or") return condition.items.some((child) => matches(row, child, contextRow));
            if (condition.op === "eq") return field(row, condition.column) ===
              (condition.value?.name ? contextRow[condition.value.name] : condition.value);
            if (condition.op === "lt") return field(row, condition.column) < condition.value;
            if (condition.op === "isNotNull") return field(row, condition.column) != null;
            if (condition.op === "ilike") return includes(field(row, condition.column), condition.value);
            if (condition.op === "snapshotSearch") {
              const snapshot = row.checkoutSnapshot;
              const value = condition.path === "recipient"
                ? snapshot.address?.recipient
                : snapshot[condition.path];
              return includes(value, condition.pattern);
            }
            if (condition.op === "exists") {
              return state.shipments.some((shipment) =>
                shipment.checkoutOrderId === row.id && matches(shipment, condition.condition, row));
            }
            return true;
          }
          export const db = {
            select: () => ({
              table: null, condition: null, count: Infinity,
              from(value) { this.table = value; return this; },
              where(value) { this.condition = value; return this; },
              orderBy() { return this; },
              limit(value) { this.count = value; return this; },
              then(resolve, reject) {
                let rows = this.table === cashfreeCheckoutOrdersTable
                  ? [...state.checkouts].filter((row) => matches(row, this.condition)).sort((a,b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
                  : this.condition?.op === "inArray"
                    ? state.shipments.filter((shipment) => this.condition.values.includes(shipment.checkoutOrderId))
                    : state.shipments.filter((shipment) => matches(shipment, this.condition));
                return Promise.resolve(rows.slice(0, this.count)).then(resolve, reject);
              },
            }),
          };
        `,
        drizzle: `
          const op = (name) => (column, value) => ({ op: name, column, value });
          export const and = (...items) => ({ op: "and", items });
          export const or = (...items) => ({ op: "or", items });
          export const eq = op("eq");
          export const lt = op("lt");
          export const ilike = op("ilike");
          export const exists = (query) => ({ op: "exists", condition: query.condition });
          export const sql = (parts, ...values) => {
            const text = parts.join(" ");
            const path = text.includes("'recipient'") ? "recipient" : text.includes("'phone'") ? "phone" : "email";
            return { op: "snapshotSearch", path, pattern: values.at(-1) };
          };
          export const desc = (column) => ({ op: "desc", column });
          export const isNotNull = (column) => ({ op: "isNotNull", column });
          export const inArray = (column, values) => ({ op: "inArray", column, values });
        `,
        apiZod: `
          export const GetShopifyAdminWebsiteOrdersQueryParams = {
            safeParse(value) {
              const limit = Number(value.limit ?? 50);
              return Number.isInteger(limit) && limit >= 1 && limit <= 100 && String(value.search ?? "").length <= 200
                ? { success: true, data: { limit, cursor: value.cursor, search: value.search } }
                : { success: false };
            }
          };
          export const GetShopifyAdminWebsiteOrdersResponse = { parse(value) { return value; } };
          export const RefreshShopifyAdminWebsiteOrderShipmentTrackingParams = {
            safeParse(value) {
              return /^[0-9a-f-]{36}$/i.test(value.orderId) && /^[0-9a-f-]{36}$/i.test(value.shipmentId)
                ? { success: true, data: value }
                : { success: false };
            },
          };
          export const RefreshShopifyAdminWebsiteOrderShipmentTrackingResponse = {
            parse(value) { return value; },
          };
        `,
        shopify: `
          const state = globalThis.__websiteOrdersAdminTest;
          export async function shopifyAdminRequest(query, variables) {
            state.shopifyCalls.push({ query, variables });
            return { nodes: state.shopifyOrders.filter((order) => variables.ids.includes(order.id)) };
          }
        `,
        tracking: `
          const state = globalThis.__websiteOrdersAdminTest;
          export function isRefreshableShipmentStatus(status) {
            return ["booked", "pickup_scheduled", "picked_up", "in_transit", "out_for_delivery", "delivered", "cancelled", "returned"].includes(status);
          }
          export async function refreshStoredShipmentTracking(shipmentId, awbCode) {
            state.trackingCalls.push({ shipmentId, awbCode });
            if (state.trackingError) throw state.trackingError;
            return state.trackingResult;
          }
        `,
        lifecycle: `export function shipmentLifecycleLabel(status) {
          return status === "in_transit" ? "In transit" : status;
        }`,
      };
      for (const [key, pattern] of [
        ["auth", /merchantAdminAuth$/],
        ["db", /@workspace\/db$/],
        ["drizzle", /drizzle-orm$/],
        ["apiZod", /@workspace\/api-zod$/],
        ["shopify", /shopifyAdminClient$/],
        ["tracking", /shiprocketStoredTracking$/],
        ["lifecycle", /shipmentLifecycle$/],
      ]) {
        builder.onResolve({ filter: pattern }, () => ({ path: key, namespace: "test" }));
      }
      builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({ contents: stubs[path], loader: "js" }));
    },
  }],
});

function createHarness(t, fixture) {
  globalThis.__websiteOrdersAdminTest = { ...fixture, shopifyCalls: [] };
  globalThis.__websiteOrdersAdminTest.trackingCalls ??= [];
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.log = { error() {}, warn() {} }; next(); });
  app.use("/api", module.exports.default);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    delete globalThis.__websiteOrdersAdminTest;
  });
  return new Promise((resolve) => server.once("listening", () => resolve({
    state: globalThis.__websiteOrdersAdminTest,
    base: `http://127.0.0.1:${server.address().port}/api/shopify/admin/orders`,
  })));
}

function checkout(id, date, shopifyOrderId = null) {
  return {
    id,
    shopifyOrderId,
    shopifyOrderName: shopifyOrderId ? "#2001" : null,
    status: shopifyOrderId ? "shopify_synced" : "payment_received",
    paymentStatus: "paid",
    checkoutSnapshot: {
      email: "buyer@example.invalid",
      phone: "+910000000000",
      address: { recipient: "Example Buyer", street: "Test Road", city: "Hyderabad", pin: "500001", countryCode: "IN", countryName: "India" },
      cart: { lines: { nodes: [] } },
    },
    currencyCode: "INR",
    itemSubtotal: "1200.00",
    discountAmount: "0.00",
    shippingAmount: "80.00",
    totalAmount: "1280.00",
    paidAt: date,
    createdAt: date,
  };
}

function trackingUrl(orderId, shipmentId) {
  return `${orderId}/shipments/${shipmentId}/tracking/refresh`;
}

function refreshableShipment(orderId, id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", overrides = {}) {
  return {
    id,
    checkoutOrderId: orderId,
    isActive: true,
    status: "in_transit",
    trackingStatus: "Package in transit",
    awbCode: "AWB-EXAMPLE-42",
    courierName: "Example Carrier",
    trackingUrl: "https://tracking.example.invalid/awb/42",
    estimatedDeliveryAt: null,
    trackingEvents: [],
    ...overrides,
  };
}

test("customer and order details require merchant authorization", async (t) => {
  const { base } = await createHarness(t, {
    checkouts: [checkout("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", new Date("2026-05-06T10:00:00Z"))],
    shipments: [],
    shopifyOrders: [],
  });
  const response = await fetch(base);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Forbidden" });
});

test("shipment refresh requires merchant authorization and does not call the carrier", async (t) => {
  const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const shipmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { base, state } = await createHarness(t, {
    checkouts: [checkout(orderId, new Date("2026-05-06T10:00:00Z"))],
    shipments: [refreshableShipment(orderId, shipmentId)],
    shopifyOrders: [],
  });
  const response = await fetch(`${base}/${trackingUrl(orderId, shipmentId)}`, { method: "POST" });
  assert.equal(response.status, 403);
  assert.deepEqual(state.trackingCalls, []);
});

test("merchant refreshes saved tracking for an active booked shipment", async (t) => {
  const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const shipmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { base, state } = await createHarness(t, {
    checkouts: [checkout(orderId, new Date("2026-05-06T10:00:00Z"))],
    shipments: [refreshableShipment(orderId, shipmentId)],
    shopifyOrders: [],
    trackingResult: {
      status: "Package in transit",
      statusCode: "5",
      shipmentStatus: "in_transit",
      awbCode: "AWB-EXAMPLE-42",
      courierName: "Example Carrier",
      trackingUrl: "https://tracking.example.invalid/awb/42",
      estimatedDeliveryAt: null,
      events: [{
        occurredAt: "2026-05-07T08:00:00.000Z",
        status: "In transit",
        description: "Package reached the Hyderabad hub",
        location: "Hyderabad",
      }],
    },
  });
  const response = await fetch(`${base}/${trackingUrl(orderId, shipmentId)}`, {
    method: "POST",
    headers: { "x-test-admin": "yes" },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.id, shipmentId);
  assert.equal(body.awbCode, "AWB-EXAMPLE-42");
  assert.equal(body.shipmentStatus, "in_transit");
  assert.equal(body.events[0].description, "Package reached the Hyderabad hub");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(state.trackingCalls, [{ shipmentId, awbCode: "AWB-EXAMPLE-42" }]);
});

test("inactive shipment history remains visible but cannot be refreshed", async (t) => {
  const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const shipmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { base, state } = await createHarness(t, {
    checkouts: [checkout(orderId, new Date("2026-05-06T10:00:00Z"))],
    shipments: [refreshableShipment(orderId, shipmentId, { isActive: false })],
    shopifyOrders: [],
  });
  const response = await fetch(`${base}/${trackingUrl(orderId, shipmentId)}`, {
    method: "POST",
    headers: { "x-test-admin": "yes" },
  });
  assert.equal(response.status, 409);
  assert.deepEqual(state.trackingCalls, []);
});

test("carrier tracking failures return a retryable error without exposing provider details", async (t) => {
  const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const shipmentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { base, state } = await createHarness(t, {
    checkouts: [checkout(orderId, new Date("2026-05-06T10:00:00Z"))],
    shipments: [refreshableShipment(orderId, shipmentId)],
    shopifyOrders: [],
    trackingError: new Error("private provider response"),
  });
  const response = await fetch(`${base}/${trackingUrl(orderId, shipmentId)}`, {
    method: "POST",
    headers: { "x-test-admin": "yes" },
  });
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "Carrier tracking could not be refreshed. Try again shortly.");
  assert.equal(JSON.stringify(state.trackingCalls).includes("private provider response"), false);
});

test("merchant order list joins Shopify details and saved carrier tracking without refreshing providers", async (t) => {
  const orderId = "gid://shopify/Order/123";
  const checkoutId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const { base, state } = await createHarness(t, {
    checkouts: [checkout(checkoutId, new Date("2026-05-06T10:00:00Z"), orderId)],
    shipments: [{
      id: "shipment-record-1",
      checkoutOrderId: checkoutId,
      isActive: true,
      status: "in_transit",
      trackingStatus: "Package in transit",
      awbCode: "AWB-EXAMPLE-42",
      courierId: "44",
      courierName: "Quoted Carrier",
      quotedAmount: "80.00",
      quoteInputs: { currencyCode: "INR" },
      confirmedCourierId: "91",
      confirmedCourierName: "Confirmed Carrier",
      reconciliationRequired: true,
      reconciliationMessage: "The confirmed courier differs from the paid quote.",
      shopifyTrackingSyncStatus: "failed",
      shopifyTrackingSyncError: "Shopify fulfillment permission is missing.",
      trackingUrl: "https://tracking.example.invalid/awb/42",
      estimatedDeliveryAt: new Date("2026-05-09T10:00:00Z"),
      trackingEvents: [{ occurredAt: "2026-05-07T08:00:00Z", status: "in_transit", description: "Package moving", location: "Hub" }],
    }],
    shopifyOrders: [{
      id: orderId,
      name: "#2001",
      email: "buyer@example.invalid",
      phone: "+910000000000",
      createdAt: "2026-05-06T10:00:00Z",
      displayFinancialStatus: "PAID",
      displayFulfillmentStatus: "IN_PROGRESS",
      currentTotalPriceSet: { shopMoney: { amount: "1280.00", currencyCode: "INR" } },
      customer: { displayName: "Example Buyer", email: "buyer@example.invalid", phone: "+910000000000" },
      shippingAddress: { name: "Example Buyer", phone: "+910000000000", address1: "Test Road", city: "Hyderabad", zip: "500001", country: "India", countryCodeV2: "IN" },
      lineItems: { nodes: [{ id: "line-1", title: "Handwoven saree", variantTitle: "Red", sku: "KO-TEST-1", quantity: 1, originalUnitPriceSet: { shopMoney: { amount: "1200.00", currencyCode: "INR" } }, discountedTotalSet: { shopMoney: { amount: "1200.00", currencyCode: "INR" } } }] },
      fulfillments: [],
    }],
  });
  const response = await fetch(`${base}?limit=10`, { headers: { "x-test-admin": "yes" } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.orders.length, 1);
  assert.equal(body.orders[0].orderName, "#2001");
  assert.equal(body.orders[0].customer.name, "Example Buyer");
  assert.equal(body.orders[0].customer.phone, "+910000000000");
  assert.equal(body.orders[0].customer.email, "buyer@example.invalid");
  assert.equal(body.orders[0].lineItems[0].title, "Handwoven saree");
  assert.equal(body.orders[0].totalAmount, "1280.00");
  assert.equal(body.orders[0].shipments[0].awbCode, "AWB-EXAMPLE-42");
  assert.equal(body.orders[0].shipments[0].trackingUrl, "https://tracking.example.invalid/awb/42");
  assert.equal(body.orders[0].shipments[0].quotedCourierId, "44");
  assert.equal(body.orders[0].shipments[0].quotedCourierName, "Quoted Carrier");
  assert.equal(body.orders[0].shipments[0].confirmedCourierId, "91");
  assert.equal(body.orders[0].shipments[0].reconciliationRequired, true);
  assert.equal(body.orders[0].shipments[0].shopifyTrackingSyncStatus, "failed");
  assert.equal(body.orders[0].shipments[0].shopifyTrackingSyncError, "Shopify fulfillment permission is missing.");
  assert.equal(body.orders[0].shipments[0].events[0].description, "Package moving");
  assert.equal(state.shopifyCalls.length, 1);
  assert.match(state.shopifyCalls[0].query, /nodes\(ids:/);
});

test("merchant order list exposes a stale paid booking that needs reconciliation", async (t) => {
  const orderId = "gid://shopify/Order/123";
  const checkoutId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const paidOrder = checkout(checkoutId, new Date("2026-05-06T10:00:00Z"), orderId);
  paidOrder.status = "reconciliation_required";
  paidOrder.lastError = "Verify the carrier booking before any manual retry.";
  const { base } = await createHarness(t, {
    checkouts: [paidOrder],
    shipments: [refreshableShipment(checkoutId, "shipment-record-1", {
      status: "booking_pending",
      awbCode: null,
      trackingStatus: null,
      lastError: "The carrier may have accepted the request.",
    })],
    shopifyOrders: [],
  });

  const response = await fetch(`${base}?limit=10`, { headers: { "x-test-admin": "yes" } });
  assert.equal(response.status, 200);
  const shipment = (await response.json()).orders[0].shipments[0];
  assert.equal(shipment.reconciliationRequired, true);
  assert.equal(shipment.reconciliationMessage, "The carrier may have accepted the request.");
});

test("paid checkouts awaiting Shopify sync retain their checkout contact and address details", async (t) => {
  const { base, state } = await createHarness(t, {
    checkouts: [checkout("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", new Date("2026-05-06T10:00:00Z"))],
    shipments: [],
    shopifyOrders: [],
  });
  const response = await fetch(base, { headers: { "x-test-admin": "yes" } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.orders[0].shopifyOrderId, null);
  assert.equal(body.orders[0].customer.name, "Example Buyer");
  assert.equal(body.orders[0].customer.phone, "+910000000000");
  assert.equal(body.orders[0].address.address1, "Test Road");
  assert.equal(state.shopifyCalls.length, 0);
});

test("order pages advance with a stable cursor without repeating older records", async (t) => {
  const { base } = await createHarness(t, {
    checkouts: [
      checkout("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", new Date("2026-05-07T10:00:00Z")),
      checkout("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", new Date("2026-05-06T10:00:00Z")),
    ],
    shipments: [],
    shopifyOrders: [],
  });
  const headers = { "x-test-admin": "yes" };
  const first = await fetch(`${base}?limit=1`, { headers });
  const firstBody = await first.json();
  assert.equal(firstBody.orders.length, 1);
  assert.equal(firstBody.orders[0].id, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.ok(firstBody.nextCursor);

  const second = await fetch(`${base}?limit=1&cursor=${encodeURIComponent(firstBody.nextCursor)}`, { headers });
  const secondBody = await second.json();
  assert.equal(second.status, 200);
  assert.equal(secondBody.orders.length, 1);
  assert.equal(secondBody.orders[0].id, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert.equal(secondBody.nextCursor, null);
});

test("server-side search finds customer contacts and AWBs beyond the first page", async (t) => {
  const olderId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const { base, state } = await createHarness(t, {
    checkouts: [
      checkout("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", new Date("2026-05-07T10:00:00Z")),
      checkout(olderId, new Date("2026-05-06T10:00:00Z")),
      checkout("cccccccc-cccc-4ccc-8ccc-cccccccccccc", new Date("2026-05-05T10:00:00Z")),
    ],
    shipments: [{
      id: "older-awb",
      checkoutOrderId: olderId,
      isActive: true,
      status: "in_transit",
      trackingStatus: "In transit",
      awbCode: "AWB-OLD-7788",
      courierName: "Example Carrier",
      trackingUrl: null,
      estimatedDeliveryAt: null,
      trackingEvents: [],
    }],
    shopifyOrders: [],
  });
  state.checkouts[1].shopifyOrderName = "#2002";
  state.checkouts[1].checkoutSnapshot.email = "older.buyer@example.invalid";
  state.checkouts[1].checkoutSnapshot.phone = "+919876543210";
  state.checkouts[1].checkoutSnapshot.address.recipient = "Older Buyer";
  const headers = { "x-test-admin": "yes" };

  for (const term of ["#2002", "older.buyer@example.invalid", "+919876543210", "Older Buyer", "AWB-OLD-7788"]) {
    const response = await fetch(`${base}?limit=1&search=${encodeURIComponent(term)}`, { headers });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.orders.length, 1, term);
    assert.equal(body.orders[0].id, olderId, term);
    assert.equal(body.nextCursor, null, term);
  }
});

test("server-side order search preserves cursor pagination for matching results", async (t) => {
  const { base } = await createHarness(t, {
    checkouts: [
      checkout("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", new Date("2026-05-07T10:00:00Z")),
      checkout("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", new Date("2026-05-06T10:00:00Z")),
    ],
    shipments: [],
    shopifyOrders: [],
  });
  const headers = { "x-test-admin": "yes" };
  const firstResponse = await fetch(`${base}?limit=1&search=buyer@example.invalid`, { headers });
  const first = await firstResponse.json();
  assert.equal(first.orders.length, 1);
  assert.ok(first.nextCursor);
  const secondResponse = await fetch(`${base}?limit=1&search=buyer@example.invalid&cursor=${encodeURIComponent(first.nextCursor)}`, { headers });
  const second = await secondResponse.json();
  assert.equal(second.orders.length, 1);
  assert.notEqual(second.orders[0].id, first.orders[0].id);
  assert.equal(second.nextCursor, null);
});
