import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: [new URL("../src/lib/shiprocketStoredTracking.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  plugins: [{
    name: "shiprocket-stored-tracking-fixtures",
    setup(builder) {
      const stubs = {
        db: `
          const state = globalThis.__storedShipmentTrackingTest;
          const table = (names) => Object.fromEntries(names.map((name) => [name, { name }]));
          export const cashfreeCheckoutOrdersTable = table(["id", "shopifyOrderId", "paymentStatus", "status"]);
          export const checkoutShipmentPackagesTable = table([
            "id", "checkoutOrderId", "isActive", "status", "trackingStatus", "trackingEvents",
            "awbCode", "courierId", "courierName", "confirmedCourierId", "confirmedCourierName",
            "reconciliationRequired", "reconciliationMessage", "trackingUrl", "estimatedDeliveryAt",
            "trackingUpdatedAt", "shopifyTrackingSyncStatus", "shopifyTrackingSyncedAt",
            "shopifyTrackingFingerprint", "shopifyTrackingSyncError", "lastError", "updatedAt"
          ]);
          const db = {
            select: () => {
              const query = {
                table: null, condition: null, count: Infinity,
                from(value) { this.table = value; return this; },
                where(value) { this.condition = value; return this; },
                limit(value) { this.count = value; return this; },
                for() { return this; },
                then(resolve, reject) {
                  const rows = this.table === checkoutShipmentPackagesTable
                    ? state.shipments
                    : state.checkouts;
                  const found = rows.filter((row) => row[this.condition?.column?.name] === this.condition?.value);
                  return Promise.resolve(found.slice(0, this.count)).then(resolve, reject);
                },
              };
              return query;
            },
            update: (table) => {
              const query = {
                values: null, condition: null,
                set(value) { this.values = value; return this; },
                where(value) { this.condition = value; return this; },
                then(resolve, reject) {
                  const rows = table === checkoutShipmentPackagesTable ? state.shipments : state.checkouts;
                  const row = rows.find((entry) => entry[this.condition?.column?.name] === this.condition?.value);
                  if (row) Object.assign(row, this.values);
                  return Promise.resolve([]).then(resolve, reject);
                },
              };
              return query;
            },
            transaction: (callback) => callback(db),
          };
          export { db };
        `,
        drizzle: `export const eq = (column, value) => ({ column, value });`,
        shiprocket: `
          const state = globalThis.__storedShipmentTrackingTest;
          export async function getShiprocketTracking(awbCode) {
            state.trackingCalls.push(awbCode);
            state.providerStartedResolve();
            return state.providerPromise;
          }
          export function mergeShiprocketTrackingSnapshot(current, incoming) {
            const events = [...current.events];
            for (const event of incoming.events) {
              if (!events.some((item) => item.description === event.description)) events.push(event);
            }
            return { ...incoming, events };
          }
        `,
        trackingSync: `export const syncShopifyShipmentTracking = async () => ({ status: "synced", error: null });`,
      };
      for (const [key, filter] of [
        ["db", /@workspace\/db$/],
        ["drizzle", /drizzle-orm$/],
        ["shiprocket", /shiprocketClient$/],
        ["trackingSync", /shopifyShipmentTracking$/],
      ]) {
        builder.onResolve({ filter }, () => ({ path: key, namespace: "stored-tracking-test" }));
      }
      builder.onLoad({ filter: /.*/, namespace: "stored-tracking-test" }, ({ path }) => ({
        contents: stubs[path],
        loader: "js",
      }));
    },
  }],
});

function loadHelper(state) {
  globalThis.__storedShipmentTrackingTest = state;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports;
}

function fixture() {
  let providerStartedResolve;
  let releaseProvider;
  const providerStarted = new Promise((resolve) => { providerStartedResolve = resolve; });
  const providerPromise = new Promise((resolve) => { releaseProvider = resolve; });
  return {
    shipments: [{
      id: "shipment-1",
      checkoutOrderId: "checkout-1",
      isActive: true,
      status: "in_transit",
      trackingStatus: "In transit",
      trackingEvents: [],
      awbCode: "AWB-12345",
      courierId: "44",
      courierName: "Example Carrier",
      trackingUrl: null,
      estimatedDeliveryAt: null,
      trackingUpdatedAt: null,
      lastError: null,
      updatedAt: new Date(),
    }],
    checkouts: [{
      id: "checkout-1",
      shopifyOrderId: "gid://shopify/Order/123",
      paymentStatus: "paid",
      status: "completed",
    }],
    trackingCalls: [],
    providerStartedResolve,
    providerStarted,
    providerPromise,
    releaseProvider,
    trackingResult: {
      status: "Delivered",
      statusCode: "7",
      awbCode: "AWB-12345",
      courierId: "44",
      courierName: "Example Carrier",
      trackingUrl: "https://tracking.example.invalid/AWB-12345",
      estimatedDeliveryAt: null,
      events: [{
        occurredAt: "2026-05-07T08:00:00.000Z",
        status: "Delivered",
        description: "Shipment delivered",
        location: "Hyderabad",
        statusCode: "7",
      }],
    },
  };
}

test("overlapping refreshes for one shipment share a single carrier read", async (t) => {
  const state = fixture();
  const { refreshStoredShipmentTracking } = loadHelper(state);
  t.after(() => { delete globalThis.__storedShipmentTrackingTest; });

  const first = refreshStoredShipmentTracking("shipment-1", "AWB-12345");
  const duplicate = refreshStoredShipmentTracking("shipment-1", "AWB-12345");
  assert.strictEqual(duplicate, first);
  await state.providerStarted;
  assert.deepEqual(state.trackingCalls, ["AWB-12345"]);

  state.releaseProvider(state.trackingResult);
  const [firstResult, duplicateResult] = await Promise.all([first, duplicate]);
  assert.strictEqual(duplicateResult, firstResult);
  assert.equal(firstResult.shipmentStatus, "delivered");
  assert.equal(state.shipments[0].trackingStatus, "Delivered");
  assert.equal(state.shipments[0].trackingEvents[0].description, "Shipment delivered");
});

test("carrier tracking mismatch preserves the paid quote and marks merchant review", async (t) => {
  const state = fixture();
  const { refreshStoredShipmentTracking } = loadHelper(state);
  t.after(() => { delete globalThis.__storedShipmentTrackingTest; });

  const pending = refreshStoredShipmentTracking("shipment-1", "AWB-12345");
  await state.providerStarted;
  state.releaseProvider({
    ...state.trackingResult,
    courierId: "91",
    courierName: "Different Carrier",
  });
  await pending;

  assert.equal(state.shipments[0].courierId, "44");
  assert.equal(state.shipments[0].courierName, "Example Carrier");
  assert.equal(state.shipments[0].confirmedCourierId, "91");
  assert.equal(state.shipments[0].reconciliationRequired, true);
  assert.equal(state.checkouts[0].status, "reconciliation_required");
});

test("inactive or unbooked shipment records never trigger a carrier read", async (t) => {
  const state = fixture();
  state.shipments[0].isActive = false;
  const { refreshStoredShipmentTracking } = loadHelper(state);
  t.after(() => { delete globalThis.__storedShipmentTrackingTest; });

  const result = await refreshStoredShipmentTracking("shipment-1", "AWB-12345");
  assert.equal(result, null);
  assert.deepEqual(state.trackingCalls, []);
});
