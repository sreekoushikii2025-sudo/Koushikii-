import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const compiled = await build({
  entryPoints: [new URL("../src/routes/shopperOrders.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["express"],
  plugins: [{
    name: "shopper-orders-route-fixtures",
    setup(builder) {
      const stubs = {
        clerk: `
          const state = globalThis.__shopperOrdersTest;
          export const getAuth = (req) => ({ userId: req.get("x-test-user") || null });
          export const clerkClient = {
            users: { getUser: async () => state.user },
          };
        `,
        db: `
          const state = globalThis.__shopperOrdersTest;
          const columns = (names) => Object.fromEntries(names.map((name) => [name, { key: name }]));
          export const cashfreeCheckoutOrdersTable = columns(["id","shopifyOrderId","paymentStatus","status"]);
          export const checkoutShipmentPackagesTable = columns(["id","checkoutOrderId","shiprocketOrderId","shiprocketShipmentId","courierId","courierName","quoteInputs","confirmedCourierId","confirmedCourierName","reconciliationRequired","reconciliationMessage","status","isActive","awbCode","trackingStatus","trackingEvents","trackingUrl","estimatedDeliveryAt","trackingUpdatedAt","shopifyTrackingSyncStatus","shopifyTrackingSyncedAt","shopifyTrackingFingerprint","shopifyTrackingSyncError","lastError","updatedAt"]);
          export const returnRequestsTable = columns(["id","status"]);
          export const returnShipmentsTable = columns(["id","awbCode","shiprocketShipmentId","shiprocketOrderId","externalReference"]);
          export const returnTimelineTable = columns(["id"]);
          const rowsFor = (table, condition) => {
            if (!condition) return [];
            if (table === cashfreeCheckoutOrdersTable) {
              if (condition.column.key === "id") return state.checkouts.filter((row) => row.id === condition.value);
              if (condition.column.key === "shopifyOrderId") return state.checkouts.filter((row) => row.shopifyOrderId === condition.value);
              return [];
            }
            if (table !== checkoutShipmentPackagesTable) return [];
            if (condition.column.key === "awbCode") return state.shipments.filter((row) => row.awbCode === condition.value);
            if (condition.column.key === "shiprocketShipmentId") return state.shipments.filter((row) => row.shiprocketShipmentId === condition.value);
            if (condition.column.key === "shiprocketOrderId") return state.shipments.filter((row) => row.shiprocketOrderId === condition.value);
            if (condition.column.key === "checkoutOrderId") return state.shipments.filter((row) => row.checkoutOrderId === condition.value);
            if (condition.column.key === "id") return state.shipments.filter((row) => row.id === condition.value);
            return [];
          };
          const select = () => {
            const query = {
              table: null,
              condition: null,
              count: Infinity,
              from(table) { this.table = table; return this; },
              where(condition) { this.condition = condition; return this; },
              limit(count) { this.count = count; return this; },
              for() { return this; },
              then(resolve, reject) {
                return Promise.resolve(rowsFor(this.table, this.condition).slice(0, this.count)).then(resolve, reject);
              },
            };
            return query;
          };
          const update = (table) => {
            const query = {
              values: null,
              condition: null,
              set(values) { this.values = values; return this; },
              where(condition) { this.condition = condition; return this; },
              then(resolve, reject) {
                const rows = table === checkoutShipmentPackagesTable ? state.shipments : state.checkouts;
                if (this.condition?.column.key === "id") {
                  const row = rows.find((entry) => entry.id === this.condition.value);
                  if (row) Object.assign(row, this.values);
                }
                return Promise.resolve([]).then(resolve, reject);
              },
            };
            return query;
          };
          export const db = {
            select,
            update,
            transaction: async (callback) => callback({ select, update }),
          };
        `,
        drizzle: `
          export const eq = (column, value) => ({ column, value });
          export const and = (...items) => ({ items });
          export const inArray = (column, value) => ({ column, value });
        `,
        apiZod: `
          const pass = { safeParse: (data) => ({ success: true, data }), parse: (data) => data };
          export const GetShopifyOrdersQueryParams = pass;
          export const GetShopifyOrdersResponse = pass;
          export const GetShopifyOrderDetailsParams = pass;
          export const GetShopifyOrderDetailsResponse = pass;
          export const GetShopifyOrderTrackingParams = pass;
          export const GetShopifyOrderTrackingResponse = pass;
        `,
        shopifyAdmin: `
          const state = globalThis.__shopperOrdersTest;
          export async function shopifyAdminRequest(query, variables) {
            state.adminCalls.push({ query, variables });
            if (query.includes("ShopperShopifyOrders")) {
              return {
                orders: {
                  nodes: state.orders,
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              };
            }
            if (query.includes("ShopperShopifyOrder")) {
              return { node: state.orders.find((order) => order.id === variables.id) ?? null };
            }
            throw new Error("Unexpected Shopify request.");
          }
        `,
        shiprocket: `
          const state = globalThis.__shopperOrdersTest;
          export async function getShiprocketTracking(awbCode) {
            state.trackingCalls.push(awbCode);
            if (state.trackingError) throw state.trackingError;
            return state.trackingResults?.length ? state.trackingResults.shift() : state.trackingResult;
          }
          export function mergeShiprocketTrackingSnapshot(current, incoming) {
            const events = new Map();
            for (const event of [...current.events, ...incoming.events]) {
              const key = [event.occurredAt ?? "", event.status, event.description, event.location ?? ""].join("|");
              if (!events.has(key)) events.set(key, event);
            }
            const mergedEvents = [...events.values()].sort((a, b) => (a.occurredAt ?? "").localeCompare(b.occurredAt ?? ""));
            const currentTime = Math.max(...current.events.map((event) => Date.parse(event.occurredAt ?? "")).filter(Number.isFinite), -Infinity);
            const incomingTime = Math.max(...incoming.events.map((event) => Date.parse(event.occurredAt ?? "")).filter(Number.isFinite), -Infinity);
            return {
              ...incoming,
              status: currentTime !== -Infinity && (incomingTime === -Infinity || incomingTime < currentTime) && current.status
                ? current.status
                : incoming.status,
              events: mergedEvents,
            };
          }
          export function parseShiprocketTrackingWebhook(payload) {
            const data = payload.tracking_data ?? payload.data ?? payload;
            const activities = data.shipment_track_activities ?? data.tracking_activity ??
              data.activities ?? data.scans ?? data.activity ?? [];
            const events = (Array.isArray(activities) ? activities : [activities]).flatMap((event) => {
              if (!event || typeof event !== "object") return [];
              const description = event.activity ?? event.description ?? event.status;
              if (!description) return [];
              return [{
                occurredAt: event.date ?? event.timestamp ?? null,
                status: event["sr-status-label"] ?? event.status ?? data.current_status ?? String(description),
                description: String(description),
                location: event.location ?? null,
                statusCode: data.shipment_status_id ?? data.status_id ?? data.status_code ??
                  event["sr-status"] ?? event.status_id ?? null,
              }];
            });
            const rawAwb = data.awb ?? data.awb_code ?? data.shipment_track?.[0]?.awb_code ?? null;
            const awbCode = rawAwb == null ? null : String(rawAwb);
            const shipmentId = data.shipment_id ?? data.shipmentId ?? null;
            const orderId = data.order_id ?? data.orderId ?? null;
            const statusCode = data.current_status_id ?? data.shipment_status_id ?? data.status_id ?? data.status_code ?? null;
            const status = data.current_status ?? data.status ?? data.shipment_status ?? events.at(-1)?.status ??
              (statusCode ? "Shipment status " + statusCode : "Tracking update unavailable");
            if (data.current_status && !events.some((event) => event.status === data.current_status)) {
              events.push({
                occurredAt: data.current_timestamp ?? data.status_date ?? null,
                status: data.current_status,
                description: data.current_status,
                location: data.location ?? null,
                statusCode,
              });
            }
            return {
              awbCode,
              shipmentId,
              orderId,
              tracking: {
                status,
                statusCode: statusCode == null ? null : String(statusCode),
                awbCode: awbCode == null ? "" : String(awbCode),
                courierName: data.courier_name ?? data.courier_company_name ?? null,
                trackingUrl: data.track_url ?? null,
                estimatedDeliveryAt: null,
                events,
              },
            };
          }
        `,
        logger: `
          export const logger = {
            error() {},
            warn() {},
          };
        `,
        trackingSync: `export const syncShopifyShipmentTracking = async () => ({ status: "synced", error: null });`,
      };
      const routes = [
        [/@clerk\/express$/, "clerk"],
        [/@workspace\/db$/, "db"],
        [/drizzle-orm$/, "drizzle"],
        [/@workspace\/api-zod$/, "apiZod"],
        [/shopifyAdminClient$/, "shopifyAdmin"],
        [/shiprocketClient$/, "shiprocket"],
        [/shopifyShipmentTracking$/, "trackingSync"],
        [/logger$/, "logger"],
      ];
      for (const [filter, key] of routes) {
        builder.onResolve({ filter }, () => ({ path: key, namespace: "shopper-orders-test" }));
      }
      builder.onLoad({ filter: /.*/, namespace: "shopper-orders-test" }, ({ path }) => ({
        contents: stubs[path],
        loader: "js",
      }));
    },
  }],
});

function order(id, email) {
  return {
    id,
    name: "#1001",
    email,
    customer: null,
    createdAt: "2026-11-08T10:00:00.000Z",
    processedAt: "2026-11-08T10:01:00.000Z",
    displayFinancialStatus: "PAID",
    displayFulfillmentStatus: "UNFULFILLED",
    totalPriceSet: { shopMoney: { amount: "120.00", currencyCode: "INR" } },
    currentTotalPriceSet: { shopMoney: { amount: "120.00", currencyCode: "INR" } },
    lineItems: {
      nodes: [{
        id: "gid://shopify/LineItem/55",
        title: "Handwoven saree",
        variantTitle: "Maroon",
        sku: "SAREE-55",
        quantity: 1,
        originalUnitPriceSet: { shopMoney: { amount: "120.00", currencyCode: "INR" } },
        discountedTotalSet: { shopMoney: { amount: "120.00", currencyCode: "INR" } },
        image: { url: "https://cdn.shopify.com/saree.jpg", altText: "Maroon saree" },
      }],
    },
    fulfillments: [],
  };
}

function shipment(overrides = {}) {
  return {
    id: "shipment-package-1",
    checkoutOrderId: "checkout-1",
    isActive: true,
    shiprocketOrderId: "shiprocket-order-1",
    shiprocketShipmentId: "shiprocket-shipment-1",
    courierId: "44",
    awbCode: "19041424751540",
    status: "booked",
    courierName: "Delhivery Surface",
    trackingUrl: "https://shiprocket.co/tracking/19041424751540",
    trackingStatus: "Out for Delivery",
    trackingEvents: [{
      occurredAt: "2026-11-08T12:00:00.000Z",
      status: "Out for Delivery",
      description: "Shipment out for delivery",
      location: "Hyderabad",
    }],
    estimatedDeliveryAt: null,
    trackingUpdatedAt: null,
    updatedAt: new Date("2026-11-08T12:00:00.000Z"),
    ...overrides,
  };
}

function loadRouter(state) {
  globalThis.__shopperOrdersTest = state;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports.default;
}

async function withServer(state, callback) {
  const app = express();
  app.use(express.json());
  app.use(loadRouter(state));
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const address = server.address();
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    delete globalThis.__shopperOrdersTest;
  }
}

function stateFixture() {
  return {
    user: {
      emailAddresses: [
        { emailAddress: "buyer@example.com", verification: { status: "verified" } },
        { emailAddress: "unverified@example.com", verification: { status: "unverified" } },
      ],
    },
    orders: [
      order("gid://shopify/Order/1001", "buyer@example.com"),
      order("gid://shopify/Order/1002", "someone-else@example.com"),
    ],
    checkouts: [{
      id: "checkout-1",
      shopifyOrderId: "gid://shopify/Order/1001",
      paymentStatus: "paid",
      status: "completed",
    }],
    adminCalls: [],
    shipments: [],
    trackingCalls: [],
    trackingResults: [],
    trackingResult: {
      status: "In Transit",
      statusCode: "5",
      awbCode: "19041424751540",
      courierName: "Delhivery Surface",
      trackingUrl: "https://shiprocket.co/tracking/19041424751540",
      estimatedDeliveryAt: null,
      events: [],
    },
  };
}

async function withWebhookSecret(secret, callback) {
  const previous = process.env.SHIPROCKET_WEBHOOK_SECRET;
  if (secret === null) delete process.env.SHIPROCKET_WEBHOOK_SECRET;
  else process.env.SHIPROCKET_WEBHOOK_SECRET = secret;
  try {
    await callback();
  } finally {
    if (previous === undefined) delete process.env.SHIPROCKET_WEBHOOK_SECRET;
    else process.env.SHIPROCKET_WEBHOOK_SECRET = previous;
  }
}

test("order history requires sign-in and returns only orders matching verified emails", async () => {
  const state = stateFixture();
  await withServer(state, async (base) => {
    const signedOut = await fetch(`${base}/shopify/orders`);
    assert.equal(signedOut.status, 401);
    assert.equal(state.adminCalls.length, 0);

    const response = await fetch(`${base}/shopify/orders`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.orders.map((entry) => entry.name), ["#1001"]);
    assert.equal(body.orders[0].financialStatus, "PAID");
    assert.equal(body.orders[0].lineItems[0].quantity, 1);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(state.adminCalls[0].variables.query, /buyer@example\.com/);
    assert.doesNotMatch(state.adminCalls[0].variables.query, /unverified@example\.com/);
    assert.doesNotMatch(state.adminCalls[0].query, /customer\s*\{\s*email\s*\}/);
  });
});

test("order history does not use customer email to expose an order", async () => {
  const state = stateFixture();
  const customerOnlyOrder = order("gid://shopify/Order/1003", "");
  customerOnlyOrder.customer = { email: "buyer@example.com" };
  state.orders = [customerOnlyOrder];
  await withServer(state, async (base) => {
    const response = await fetch(`${base}/shopify/orders`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).orders, []);
    assert.doesNotMatch(state.adminCalls[0].query, /customer\s*\{\s*email\s*\}/);
  });
});

test("an order detail is hidden when its email does not match the signed-in shopper", async () => {
  const state = stateFixture();
  const otherOrderRef = Buffer.from("gid://shopify/Order/1002").toString("base64url");
  await withServer(state, async (base) => {
    const response = await fetch(`${base}/shopify/orders/${otherOrderRef}`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "This order could not be found." });
  });
});

test("order detail response omits the shopper email and preserves Shopify order facts", async () => {
  const state = stateFixture();
  const ownOrderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
  await withServer(state, async (base) => {
    const response = await fetch(`${base}/shopify/orders/${ownOrderRef}`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.order.name, "#1001");
    assert.equal(body.order.currencyCode, "INR");
    assert.equal(body.order.lineItems[0].image.url, "https://cdn.shopify.com/saree.jpg");
    assert.deepEqual(body.order.fulfillments, []);
    assert.equal("email" in body.order, false);
    assert.match(state.adminCalls[0].query, /fulfillments\s*\{\s*status/);
    assert.doesNotMatch(state.adminCalls[0].query, /fulfillments\s*\(\s*first\s*:/);
    assert.doesNotMatch(state.adminCalls[0].query, /fulfillments\s*\{\s*nodes/);
  });
});

test("tracking returns no shipments for a sandbox order before a shipment is booked", async () => {
  const state = stateFixture();
  const ownOrderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
  await withServer(state, async (base) => {
    const response = await fetch(`${base}/shopify/orders/${ownOrderRef}/tracking`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { orderRef: ownOrderRef, shipments: [] });
    assert.match(state.adminCalls[0].query, /fulfillments\s*\{\s*status/);
  });
});

test("delivery tracking callback rejects missing or invalid x-api-key values", async () => {
  const state = stateFixture();
  state.shipments = [shipment()];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    for (const headers of [
      { "content-type": "application/json" },
      { "content-type": "application/json", "x-api-key": "wrong-token" },
    ]) {
      const response = await fetch(`${base}/events/delivery`, {
        method: "POST",
        headers,
        body: JSON.stringify({ awb: "19041424751540" }),
      });
      assert.equal(response.status, 401);
    }
    assert.deepEqual(state.trackingCalls, []);
    assert.equal(state.shipments[0].trackingStatus, "Out for Delivery");
  }));
});

test("delivery tracking callback fails closed when its secret is not configured", async () => {
  const state = stateFixture();
  state.shipments = [shipment()];
  await withWebhookSecret(null, () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify({ awb: "19041424751540" }),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(state.trackingCalls, []);
    assert.equal(state.shipments[0].trackingStatus, "Out for Delivery");
  }));
});

test("delivery callback parses and idempotently stores tracking details from Shiprocket payloads", async () => {
  const state = stateFixture();
  state.shipments = [
    shipment({ trackingStatus: "Shipment booked", trackingEvents: [] }),
    shipment({
      id: "shipment-package-2",
      shiprocketOrderId: "shiprocket-order-2",
      shiprocketShipmentId: "shiprocket-shipment-2",
      awbCode: "99998888777766",
      trackingStatus: "Shipment booked",
      trackingEvents: [],
    }),
  ];
  const payload = {
    awb: "19041424751540",
    order_id: "shiprocket-order-1",
    shipment_id: "shiprocket-shipment-1",
    courier_name: "Delhivery Surface",
    current_status: "In Transit",
    status_id: "5",
    shipment_track_activities: [{
      activity: "Arrived at the regional hub",
      date: "2026-11-09 10:00:00",
      location: "Vijayawada",
      "sr-status-label": "In Transit",
      "sr-status": "IT",
    }],
  };

  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetch(`${base}/events/delivery`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "local-test-token",
        },
        body: JSON.stringify(payload),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { received: true, matched: true });
    }

    assert.deepEqual(state.trackingCalls, []);
    assert.equal(state.shipments[0].trackingStatus, "In Transit");
    assert.equal(state.shipments[0].courierName, "Delhivery Surface");
    assert.deepEqual(state.shipments[0].trackingEvents.map((event) => event.description), [
      "Arrived at the regional hub",
    ]);
    assert.equal(state.shipments[0].trackingEvents[0].statusCode, "5");
    assert.equal(state.shipments[0].status, "in_transit");
    assert.equal(state.shipments[0].trackingUpdatedAt instanceof Date, true);
    assert.equal(state.shipments[1].trackingStatus, "Shipment booked");
    assert.deepEqual(state.shipments[1].trackingEvents, []);
  }));
});

test("Shiprocket callbacks update an active cloned shipment, not its preserved inactive original", async () => {
  const state = stateFixture();
  state.shipments = [
    shipment({
      isActive: false,
      id: "original-package",
      shiprocketOrderId: "original-shiprocket-order",
      shiprocketShipmentId: "original-shipment",
      awbCode: null,
      status: "booking_failed",
      trackingStatus: null,
      trackingEvents: [],
      lastError: "Original courier rejection retained for audit.",
    }),
    shipment({
      id: "cloned-package",
      shiprocketOrderId: "cloned-shiprocket-order",
      shiprocketShipmentId: "cloned-shipment",
      awbCode: "99887766554433",
      trackingStatus: "Shipment booked",
      trackingEvents: [],
      trackingUpdatedAt: new Date(),
    }),
  ];
  const payload = {
    awb: "99887766554433",
    order_id: "cloned-shiprocket-order",
    shipment_id: "cloned-shipment",
    courier_name: "Surface Courier",
    current_status: "In Transit",
    current_status_id: 18,
    scans: [{
      activity: "Shipment picked up",
      date: "2026-11-11 10:00:00",
      location: "Hyderabad",
    }],
  };

  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: true });
  }));

  assert.equal(state.shipments[0].status, "booking_failed");
  assert.equal(state.shipments[0].shiprocketOrderId, "original-shiprocket-order");
  assert.equal(state.shipments[0].lastError, "Original courier rejection retained for audit.");
  assert.equal(state.shipments[1].status, "in_transit");
  assert.equal(state.shipments[1].trackingStatus, "In Transit");
  assert.equal(state.shipments[1].trackingEvents[0].description, "Shipment picked up");

  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify({
        order_id: "original-shiprocket-order",
        shipment_id: "original-shipment",
        current_status: "Delivered",
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: false });
  }));
  assert.equal(state.shipments[0].status, "booking_failed");
});

test("an unpaid order cannot be advanced to a shipped state by a webhook", async () => {
  const state = stateFixture();
  state.checkouts[0].paymentStatus = "pending";
  state.shipments = [shipment({
    status: "quoted",
    awbCode: null,
    trackingUrl: null,
    trackingStatus: null,
    trackingEvents: [],
  })];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
      body: JSON.stringify({
        awb: "19041424751540",
        shipment_id: "shiprocket-shipment-1",
        current_status: "In Transit",
        current_status_id: 5,
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: false });
    assert.equal(state.shipments[0].status, "quoted");
    assert.equal(state.shipments[0].awbCode, null);
    assert.equal(state.shipments[0].trackingStatus, null);
    assert.deepEqual(state.shipments[0].trackingEvents, []);
  }));
});

test("an unbooked package ignores a transit callback without an AWB", async () => {
  const state = stateFixture();
  state.shipments = [shipment({
    status: "quoted",
    awbCode: null,
    trackingUrl: null,
    trackingStatus: null,
    trackingEvents: [],
  })];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
      body: JSON.stringify({
        shipment_id: "shiprocket-shipment-1",
        current_status: "In Transit",
        current_status_id: 5,
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: false });
    assert.equal(state.shipments[0].status, "quoted");
    assert.equal(state.shipments[0].trackingStatus, null);
    assert.deepEqual(state.shipments[0].trackingEvents, []);
  }));
});

test("out-of-order tracking callbacks cannot move lifecycle status backwards", async () => {
  const state = stateFixture();
  state.shipments = [shipment({
    status: "out_for_delivery",
    trackingStatus: "Out for Delivery",
    trackingEvents: [{
      occurredAt: "2026-11-09T12:00:00.000Z",
      status: "Out for Delivery",
      description: "Out for delivery",
      location: null,
      statusCode: "6",
    }],
  })];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
      body: JSON.stringify({
        awb: "19041424751540",
        shipment_id: "shiprocket-shipment-1",
        current_status: "In Transit",
        current_status_id: 5,
        current_timestamp: "2026-11-09 10:00:00",
        scans: [{
          activity: "Arrived at hub",
          date: "2026-11-09 10:00:00",
          "sr-status-label": "In Transit",
        }],
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(state.shipments[0].status, "out_for_delivery");
    assert.equal(state.shipments[0].trackingStatus, "Out for Delivery");
  }));
});

test("a cancellation callback updates lifecycle without claiming the parcel shipped", async () => {
  const state = stateFixture();
  state.shipments = [shipment({
    status: "quoted",
    awbCode: null,
    trackingUrl: null,
    trackingStatus: null,
    trackingEvents: [],
  })];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
      body: JSON.stringify({
        shipment_id: "shiprocket-shipment-1",
        current_status: "Cancelled",
        current_status_id: 8,
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(state.shipments[0].status, "cancelled");
    const orderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
    const trackingResponse = await fetch(`${base}/shopify/orders/${orderRef}/tracking`, {
      headers: { "x-test-user": "shopper-1" },
    });
    const body = await trackingResponse.json();
    assert.equal(body.shipments[0].shipmentStatus, "cancelled");
    assert.equal(body.shipments[0].status, "Shipment cancelled");
    assert.equal(body.shipments[0].awbCode, null);
    assert.deepEqual(body.shipments[0].events, []);
  }));
});

test("tracking detail hides stored provider scans for a package that is not booked", async () => {
  const state = stateFixture();
  state.shipments = [shipment({
    status: "quoted",
    awbCode: null,
    trackingStatus: "In Transit",
    trackingEvents: [{
      occurredAt: "2026-11-09T10:00:00.000Z",
      status: "In Transit",
      description: "Stale provider activity",
      location: null,
    }],
  })];
  const orderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
  await withServer(state, async (base) => {
    const response = await fetch(`${base}/shopify/orders/${orderRef}/tracking`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.shipments[0].shipmentStatus, "quoted");
    assert.equal(body.shipments[0].status, "Shipping quote ready");
    assert.equal(body.shipments[0].awbCode, null);
    assert.deepEqual(body.shipments[0].events, []);
  });
});

test("My Orders shows active clone tracking and omits the preserved inactive package", async () => {
  const state = stateFixture();
  state.shipments = [
    shipment({
      isActive: false,
      id: "original-package",
      shiprocketOrderId: "original-shiprocket-order",
      shiprocketShipmentId: "original-shipment",
      awbCode: null,
      status: "booking_failed",
      trackingStatus: null,
      trackingEvents: [],
    }),
    shipment({
      id: "cloned-package",
      shiprocketOrderId: "cloned-shiprocket-order",
      shiprocketShipmentId: "cloned-shipment",
      awbCode: "99887766554433",
      status: "pickup_scheduled",
      trackingStatus: "Pickup Scheduled",
      trackingEvents: [{
        occurredAt: "2026-11-11T10:00:00.000Z",
        status: "Pickup Scheduled",
        description: "Pickup has been scheduled",
        location: "Hyderabad",
      }],
      trackingUpdatedAt: new Date(),
    }),
  ];
  const orderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
  await withServer(state, async (base) => {
    const response = await fetch(`${base}/shopify/orders/${orderRef}/tracking`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.shipments.length, 1);
    assert.equal(body.shipments[0].awbCode, "99887766554433");
    assert.equal(body.shipments[0].courierName, "Delhivery Surface");
    assert.equal(body.shipments[0].shipmentStatus, "pickup_scheduled");
    assert.equal(body.shipments[0].events[0].description, "Pickup has been scheduled");
    assert.doesNotMatch(JSON.stringify(body), /cloned-shiprocket-order|cloned-shipment|original-shiprocket-order/);
  });
});

test("paid orders needing booking review still show their shipment state and accept confirmed AWB callbacks", async () => {
  const state = stateFixture();
  state.checkouts[0].status = "reconciliation_required";
  state.shipments = [shipment({
    status: "booking_failed",
    awbCode: null,
    trackingUrl: null,
    trackingStatus: null,
    trackingEvents: [],
  })];
  const orderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const before = await fetch(`${base}/shopify/orders/${orderRef}/tracking`, {
      headers: { "x-test-user": "shopper-1" },
    });
    const initial = await before.json();
    assert.equal(initial.shipments[0].shipmentStatus, "booking_failed");
    assert.equal(initial.shipments[0].status, "Shipment booking needs attention");
    assert.equal(initial.shipments[0].awbCode, null);
    const callback = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
      body: JSON.stringify({
        shipment_id: "shiprocket-shipment-1",
        awb: "19041424751540",
        current_status: "AWB Assigned",
      }),
    });
    assert.equal(callback.status, 200);
    assert.equal(state.shipments[0].status, "booked");
    assert.equal(state.shipments[0].awbCode, "19041424751540");
    assert.equal(state.shipments[0].shiprocketShipmentId, "shiprocket-shipment-1");
    assert.equal(state.shipments[0].shiprocketOrderId, "shiprocket-order-1");
  }));
});

test("unpaid Shopify orders never expose fulfillment tracking", async () => {
  const state = stateFixture();
  state.checkouts = [];
  state.orders[0].displayFinancialStatus = "PENDING";
  state.orders[0].displayFulfillmentStatus = "FULFILLED";
  state.orders[0].fulfillments = [{
    status: "SUCCESS",
    trackingInfo: [{
      company: "Delhivery",
      number: "19041424751540",
      url: "https://shiprocket.co/tracking/19041424751540",
    }],
  }];
  const orderRef = Buffer.from("gid://shopify/Order/1001").toString("base64url");
  await withServer(state, async (base) => {
    const detailsResponse = await fetch(`${base}/shopify/orders/${orderRef}`, {
      headers: { "x-test-user": "shopper-1" },
    });
    const details = await detailsResponse.json();
    assert.equal(details.order.fulfillmentStatus, null);
    assert.deepEqual(details.order.fulfillments, []);
    const trackingResponse = await fetch(`${base}/shopify/orders/${orderRef}/tracking`, {
      headers: { "x-test-user": "shopper-1" },
    });
    assert.deepEqual((await trackingResponse.json()).shipments, []);
  });
});

test("delivery callback matches a shipment by reference when the AWB is omitted", async () => {
  const state = stateFixture();
  state.shipments = [shipment({ trackingStatus: "Shipment booked", trackingEvents: [] })];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify({
        shipment_id: "shiprocket-shipment-1",
        current_status: "Delivered",
        status_id: "7",
        activity: {
          activity: "Delivered to recipient",
          date: "2026-11-09 11:30:00",
          location: "Hyderabad",
        },
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: true });
    assert.equal(state.shipments[0].trackingStatus, "Delivered");
    assert.deepEqual(state.shipments[0].trackingEvents.map((event) => event.description), [
      "Delivered to recipient",
    ]);
    assert.deepEqual(state.trackingCalls, []);
  }));
});

test("delivery callback rejects authenticated payloads without a valid shipment reference", async () => {
  const state = stateFixture();
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify({ current_status: "Delivered" }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "missing_reference");
  }));
});

test("delivery callback identifies the invalid reference field without echoing it", async () => {
  const state = stateFixture();
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify({
        awb: "not a valid AWB",
        current_status: "In Transit",
      }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "The tracking reference is invalid.",
      code: "invalid_awb",
    });
  }));
});

test("delivery callback acknowledges Shiprocket's downloaded scans sample", async () => {
  const state = stateFixture();
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "local-test-token",
      },
      body: JSON.stringify({
        awb: 59629792084,
        current_status: "Delivered",
        order_id: "13905312",
        current_timestamp: "2021-07-02 16:41:59",
        current_status_id: 7,
        shipment_status: "Delivered",
        shipment_status_id: 7,
        courier_name: "Sample courier",
        scans: [{ date: "2019-06-25 12:08:00", activity: "SHIPMENT DELIVERED", location: "PATIALA" }],
      }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: false });
    assert.deepEqual(state.trackingCalls, []);
    assert.deepEqual(state.shipments, []);
  }));
});

test("delivery callback matches opaque order references without slug restrictions", async () => {
  const state = stateFixture();
  const reference = "#Shiprocket Test / order: 123";
  state.shipments = [shipment({
    shiprocketOrderId: reference,
    trackingStatus: "In Transit",
    trackingEvents: [],
  })];
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    const response = await fetch(`${base}/events/delivery`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
      body: JSON.stringify({ order_id: reference, current_status: "Delivered" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, matched: true });
    assert.equal(state.shipments[0].trackingStatus, "Delivered");
    assert.equal(state.shipments[0].shiprocketOrderId, reference);
  }));
});

test("delivery callback rejects oversized or control-character order references", async () => {
  const state = stateFixture();
  await withWebhookSecret("local-test-token", () => withServer(state, async (base) => {
    for (const reference of ["x".repeat(257), "order\u0000id"]) {
      const response = await fetch(`${base}/events/delivery`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": "local-test-token" },
        body: JSON.stringify({ order_id: reference, current_status: "Delivered" }),
      });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {
        error: "The tracking reference is invalid.",
        code: "invalid_order_id",
      });
    }
    assert.deepEqual(state.shipments, []);
  }));
});
