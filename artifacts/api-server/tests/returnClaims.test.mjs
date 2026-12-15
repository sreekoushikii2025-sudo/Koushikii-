import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const dbRequire = createRequire(new URL("../../../lib/db/package.json", import.meta.url));
const appRequire = createRequire(import.meta.url);
function load(compiled, require) {
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(require, module, module.exports);
  return module.exports;
}

const policy = load(await build({
  entryPoints: [new URL("../src/lib/returnPolicy.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "cjs",
}), appRequire);

const pagination = load(await build({
  entryPoints: [new URL("../src/lib/returnClaimsPagination.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "cjs",
}), appRequire);

test("claim cursors preserve microseconds and reject malformed boundaries", () => {
  const row = { id: randomUUID(), cursorCreatedAt: "2020-01-01T00:00:00.123456Z" };
  assert.deepEqual(pagination.decodeClaimCursor(pagination.encodeClaimCursor(row)), {
    id: row.id, createdAt: row.cursorCreatedAt,
  });
  for (const value of ["", "bad!", "bnVsbA", Buffer.from(JSON.stringify({ id: row.id, createdAt: "not-a-date" })).toString("base64url"),
    pagination.encodeClaimCursor({ ...row, cursorCreatedAt: "2020-02-31T00:00:00.123456Z" })]) {
    assert.equal(pagination.decodeClaimCursor(value), null);
  }
  assert.equal(pagination.claimSearchPattern("  RET-100%_\\  "), "%RET-100\\%\\_\\\\%");
});

test("refund balances use paise and reserve pending, held, and ambiguous operations", () => {
  assert.equal(policy.remainingRefundBalance({
    paidAmount: "1000.0000",
    providerRefunds: [
      { refund_id: "a", refund_amount: 100.25, refund_status: "SUCCESS" },
      { refund_id: "b", refund_amount: 50, refund_status: "PENDING" },
      { refund_id: "c", refund_amount: 100, refund_status: "CANCELLED" },
    ],
    localRefunds: [
      { refundId: "a", amount: "100.2500", status: "success" },
      { refundId: "d", amount: "200.0000", status: "initiating" },
    ],
  }), 64975);
  assert.throws(() => policy.refundMinorUnits("1.001"), /INVALID/);
  assert.throws(() => policy.refundMinorUnits(-1), /INVALID/);
  assert.equal(policy.refundMinorUnits("100.0100"), 10001);
});

test("checklist cannot refund, inspect before receipt, or close before provider success", () => {
  assert.throws(() => policy.checklistTransition("approved", "inspection_passed", false));
  assert.throws(() => policy.checklistTransition("rejected", "warehouse_received", true));
  assert.throws(() => policy.checklistTransition("refund_pending", "close_return", true));
  assert.equal(policy.checklistTransition("refunded", "close_return", true), "closed");
  assert.equal(policy.canInitiateReturnRefund("awaiting_evidence"), false);
  assert.equal(policy.normalizeReturnRefundStatus("PENDING_APPROVAL"), "pending");
  assert.equal(policy.normalizeReturnRefundStatus("ONHOLD"), "on_hold");
  assert.equal(policy.normalizeReturnRefundStatus("UNKNOWN"), "reconciliation_required");
});

test("damage claims persist with ownership, approval, shipment and refund safeguards", {
  skip: !process.env.NEON_DEV_DATABASE_URL ? "Explicit development database not configured" : false,
  timeout: 120000,
}, async () => {
  const oldNode = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  const database = load(await build({
    entryPoints: [new URL("../../../lib/db/src/index.ts", import.meta.url).pathname],
    bundle: true, write: false, platform: "node", format: "cjs",
    packages: "external",
  }), dbRequire);
  const { db, pool } = database;
  const { eq, sql } = appRequire("drizzle-orm");
  const seed = String(Date.now()) + String(Math.floor(Math.random() * 100000));
  const shopifyOrderId = `gid://shopify/Order/${seed}`;
  const orderRef = Buffer.from(shopifyOrderId).toString("base64url");
  const email = `claim-test-${seed}@example.invalid`;
  const state = {
    database, email, calls: [], logs: [], failShipment: false, paymentAmount: 1000,
    providerRefunds: [],
    order: {
      id: shopifyOrderId, name: `TEST-RETURN-${seed}`, email,
      displayFinancialStatus: "PAID", createdAt: new Date().toISOString(),
      totalPriceSet: { shopMoney: { amount: "1000.00", currencyCode: "INR" } },
      lineItems: { nodes: [{
        id: `gid://shopify/LineItem/${seed}`, title: "TEST ONLY handloom", quantity: 2, sku: `TEST-${seed}`,
        product: { customProductIdMetafield: { value: `CUSTOM-${seed}` } },
        originalUnitPriceSet: { shopMoney: { amount: "500.00", currencyCode: "INR" } },
        discountedTotalSet: { shopMoney: { amount: "1000.00", currencyCode: "INR" } },
        variant: { inventoryItem: { measurement: { weight: { value: 0.6, unit: "KILOGRAMS" } } } },
      }] },
    },
  };
  state.trackingHelpers = load(await build({
    entryPoints: [new URL("../src/lib/shiprocketClient.ts", import.meta.url).pathname],
    bundle: true, write: false, platform: "node", format: "cjs",
  }), appRequire);
  globalThis.__returnClaimsTest = state;
  const compiled = await build({
    stdin: {
      contents: `export {default as returnsRouter} from "./artifacts/api-server/src/routes/returns.ts"; export {default as shopperOrdersRouter} from "./artifacts/api-server/src/routes/shopperOrders.ts";`,
      resolveDir: new URL("../../../", import.meta.url).pathname,
    },
    bundle: true, write: false, platform: "node", format: "cjs",
    external: ["express", "drizzle-orm"],
    plugins: [{
      name: "return-test-providers",
      setup(b) {
        b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "fixture" }));
        b.onResolve({ filter: /^@clerk\/express$/ }, () => ({ path: "clerk", namespace: "fixture" }));
        b.onResolve({ filter: /merchantAdminAuth$/ }, () => ({ path: "admin", namespace: "fixture" }));
        b.onResolve({ filter: /\/cashfreeClient$/ }, () => ({ path: "cashfree", namespace: "fixture" }));
        b.onResolve({ filter: /\/shiprocketClient$/ }, () => ({ path: "shiprocket", namespace: "fixture" }));
        b.onResolve({ filter: /\/shopifyAdminClient$/ }, () => ({ path: "shopify", namespace: "fixture" }));
        b.onResolve({ filter: /\/logger$/ }, () => ({ path: "logger", namespace: "fixture" }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => {
          const code = {
            db: `const s=globalThis.__returnClaimsTest; ${Object.keys(database).filter((key) => key === "db" || key.endsWith("Table")).map((key) => `export const ${key}=s.database.${key};`).join("\n")}`,
            clerk: `const s=globalThis.__returnClaimsTest; export const getAuth=req=>({userId:req.get('x-test-user')||null}); export const clerkClient={users:{getUser:async id=>({emailAddresses:[{emailAddress:id==='other'?'other@example.invalid':s.email,verification:{status:'verified'}}]})}};`,
            admin: `export const requireMerchantAdmin=(req,res,next)=>req.get('x-test-user')==='merchant'?next():res.status(403).json({error:'Forbidden'});`,
            logger: `export const logger={error(...args){globalThis.__returnClaimsTest.logs.push(args)},warn(){},info(){}};`,
            shopify: `export const shopifyAdminRequest=async()=>({node:globalThis.__returnClaimsTest.order});`,
            cashfree: `
              const s=globalThis.__returnClaimsTest;
              export class CashfreeError extends Error {}
              export const getCashfreeOrder=async id=>({order_id:id,order_amount:s.paymentAmount,order_currency:'INR',order_status:'PAID'});
              export const getCashfreePaymentReference=async()=> 'test-payment';
              export const getCashfreeRefunds=async()=>s.providerRefunds;
              export const getCashfreeRefund=async(order,id)=>s.providerRefunds.find(r=>r.refund_id===id)||null;
              export const createCashfreeRefund=async input=>{
                s.calls.push({type:'refund',input});
                const r={order_id:input.orderId,refund_id:input.refundId,refund_amount:Number(input.amount),refund_currency:'INR',refund_status:'PENDING',cf_refund_id:'test-provider-refund'};
                s.providerRefunds.push(r);return r;
              };
            `,
            shiprocket: `
              const s=globalThis.__returnClaimsTest;
              export class ShiprocketError extends Error {}
              export const getConfiguredParcel=()=>({lengthCm:33,breadthCm:37.5,heightCm:5});
              export const createShiprocketReturnOrder=async input=>{s.calls.push({type:'reverse',input});if(s.failShipment)throw new Error('ambiguous provider failure');return {orderId:'800100',shipmentId:'800101'};};
              export const bookShiprocketPackage=async()=>({awbCode:'RETTEST123',courierName:'TEST courier'});
              export const requestShiprocketPickup=async()=>{};
              export const findShiprocketOrdersByReference=async()=>[];
              export const getShiprocketShipmentDetails=async()=>({});
              export const getShiprocketTracking=async()=>({});
              export const parseShiprocketTrackingWebhook=s.trackingHelpers.parseShiprocketTrackingWebhook;
              export const mergeShiprocketTrackingSnapshot=s.trackingHelpers.mergeShiprocketTrackingSnapshot;
            `,
          };
          return { contents: code[args.path], loader: "js" };
        });
      },
    }],
  });
  const app = express();
  app.use(express.json());
  const routers = load(compiled, appRequire);
  app.use(routers.returnsRouter);
  app.use(routers.shopperOrdersRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, data, user = "merchant") => {
    const response = await fetch(root + path, {
      method, headers: { "content-type": "application/json", "x-test-user": user },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  let checkout;
  const oldBooking = process.env.RETURN_LIVE_SHIPMENTS_ENABLED;
  const oldCashfree = process.env.CASHFREE_ENVIRONMENT;
  const oldWebhook = process.env.SHIPROCKET_WEBHOOK_SECRET;
  process.env.SHIPROCKET_WEBHOOK_SECRET = "fixture-only-token";
  process.env.RETURN_LIVE_SHIPMENTS_ENABLED = "true"; // Providers above are isolated fixtures.
  process.env.CASHFREE_ENVIRONMENT = "sandbox";
  try {
    [checkout] = await db.insert(database.cashfreeCheckoutOrdersTable).values({
      cashfreeOrderId: `TEST-RETURN-${seed}`, quoteHash: seed, cartId: `TEST-${seed}`,
      status: "completed", paymentStatus: "paid", paymentReference: "test-payment",
      destinationCountryCode: "IN", currencyCode: "INR",
      itemSubtotal: "1000", discountAmount: "0", shippingAmount: "0", taxAmount: "0", totalAmount: "1000",
      quoteExpiresAt: new Date(Date.now() + 60000), shopifyOrderId, shopifyOrderName: state.order.name,
      checkoutSnapshot: { email, phone: "9999999999", address: {
        recipient: "TEST buyer", street: "TEST address", city: "Hyderabad", state: "Telangana",
        countryCode: "IN", countryName: "India", postalCode: "500007",
      } },
    }).returning();
    await db.insert(database.checkoutShipmentPackagesTable).values({
      checkoutOrderId: checkout.id, packageIndex: 0, courierId: "TEST", courierName: "TEST",
      shiprocketOrderId: seed, shiprocketShipmentId: seed,
      quotedAmount: "0", status: "delivered", awbCode: `TEST-${seed}`,
      trackingEvents: [{ occurredAt: new Date().toISOString(), status: "Delivered", description: "TEST", location: null, statusCode: "7" }],
    });
    const submit = { requestKey: randomUUID(), reason: "damaged_in_transit", items: [{ shopifyLineItemId: state.order.lineItems.nodes[0].id, quantity: 1 }] };
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, submit, "other")).status, 404);
    state.order.displayFinancialStatus = "PENDING";
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, submit, "shopper")).status, 409, "unpaid orders cannot be claimed");
    state.order.displayFinancialStatus = "PAID";
    await db.update(database.checkoutShipmentPackagesTable).set({ status: "in_transit" })
      .where(eq(database.checkoutShipmentPackagesTable.checkoutOrderId, checkout.id));
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, submit, "shopper")).status, 409, "undelivered orders cannot be claimed");
    await db.update(database.checkoutShipmentPackagesTable).set({
      status: "delivered",
      trackingEvents: [{ occurredAt: "2020-01-01T00:00:00Z", status: "Delivered", description: "TEST", location: null, statusCode: "7" }],
    }).where(eq(database.checkoutShipmentPackagesTable.checkoutOrderId, checkout.id));
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, submit, "shopper")).status, 409, "expired claims cannot be submitted");
    await db.update(database.checkoutShipmentPackagesTable).set({
      trackingEvents: [{ occurredAt: new Date().toISOString(), status: "Delivered", description: "TEST", location: null, statusCode: "7" }],
    }).where(eq(database.checkoutShipmentPackagesTable.checkoutOrderId, checkout.id));
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, { ...submit, reason: "changed_mind" }, "shopper")).status, 400);
    const created = await call("POST", `/shopify/orders/${orderRef}/returns`, submit, "shopper");
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.return.id;
    assert.equal(created.body.return.evidenceStatus, "awaiting");
    assert.ok(created.body.return.requestCode.startsWith("RET-"));
    const adminClaim = await call("GET", `/shopify/admin/returns/${id}`);
    assert.equal(adminClaim.body.return.items[0].customProductId, `CUSTOM-${seed}`);
    assert.equal(created.body.return.items[0].customProductId, undefined, "shopper submit response must not expose merchant custom IDs");
    const listedClaim = await call("GET", `/shopify/admin/returns?search=${encodeURIComponent(state.order.name)}`);
    assert.equal(listedClaim.body.returns[0].items[0].customProductId, `CUSTOM-${seed}`);
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, submit, "shopper")).body.return.id, id);
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, { ...submit, requestKey: randomUUID() }, "shopper")).status, 409);
    assert.equal((await call("GET", "/shopper/returns", null, "other")).body.returns.length, 0);
    assert.equal((await call("GET", `/shopify/admin/returns/${id}`, null, "shopper")).status, 403);
    assert.equal((await call("PATCH", `/shopify/admin/returns/${id}/decision`, { decision: "approve" })).status, 409);
    const confirmed = await call("PATCH", `/shopify/admin/returns/${id}/evidence`, { receivedVia: "whatsapp", note: "TEST video reviewed" });
    assert.equal(confirmed.body.return.status, "under_review");
    assert.equal((await call("PATCH", `/shopify/admin/returns/${id}/decision`, { decision: "reject" })).status, 400);
    const approved = await call("PATCH", `/shopify/admin/returns/${id}/decision`, { decision: "approve" });
    assert.equal(approved.body.return.status, "approved");
    assert.equal((await call("POST", `/shopify/admin/returns/${id}/refund`, { amount: 500 })).status, 409);
    const pickup = await call("POST", `/shopify/admin/returns/${id}/reverse-shipment`, { confirmed: true });
    assert.equal(pickup.status, 200, JSON.stringify(pickup.body));
    assert.equal(pickup.body.return.status, "pickup_scheduled");
    await call("POST", `/shopify/admin/returns/${id}/reverse-shipment`, { confirmed: true });
    assert.equal(state.calls.filter((c) => c.type === "reverse").length, 1);
    assert.equal(state.calls[0].input.items[0].units, 1);
    assert.equal(state.calls[0].input.weightKg, 0.6);
    const webhook = async (token) => {
      const r = await fetch(root + "/events/delivery", {
        method: "POST", headers: { "content-type": "application/json", "x-api-key": token },
        body: JSON.stringify({ awb: "RETTEST123", current_status: "Delivered", current_status_id: 7, current_timestamp: new Date().toISOString() }),
      });
      return r.status;
    };
    assert.equal(await webhook("wrong"), 401);
    assert.equal(await webhook("fixture-only-token"), 200);
    assert.equal(await webhook("fixture-only-token"), 200);
    assert.equal((await call("GET", `/shopify/admin/returns/${id}`)).body.return.status, "carrier_delivered");
    assert.equal((await call("PATCH", `/shopify/admin/returns/${id}/checklist`, { itemKey: "inspection_passed", note: "TEST inspected" })).status, 409);
    assert.equal((await call("PATCH", `/shopify/admin/returns/${id}/checklist`, { itemKey: "warehouse_received", note: "TEST received manually at warehouse" })).status, 200);
    assert.equal((await call("PATCH", `/shopify/admin/returns/${id}/checklist`, { itemKey: "inspection_passed", note: "TEST verified product and damage" })).status, 200);
    const refunds = await Promise.all([
      call("POST", `/shopify/admin/returns/${id}/refund`, { amount: 500 }),
      call("POST", `/shopify/admin/returns/${id}/refund`, { amount: 500 }),
    ]);
    assert.ok(refunds.some((r) => r.status === 200), JSON.stringify(refunds));
    assert.equal(state.calls.filter((c) => c.type === "refund").length, 1, "concurrent refund requests must reserve once");
    const detail = await call("GET", `/shopify/admin/returns/${id}`);
    assert.equal(detail.body.return.status, "refund_pending");
    const refund = detail.body.return.adminRefunds[0];
    assert.ok(refund.cashfreeRefundId);
    assert.equal((await call("PATCH", `/shopify/admin/returns/${id}/checklist`, { itemKey: "close_return", note: "TEST closing" })).status, 409);
    state.providerRefunds[0].refund_status = "SUCCESS";
    const success = await call("POST", `/shopify/admin/returns/${id}/refunds/${refund.id}/refresh`);
    assert.equal(success.body.return.status, "refunded");
    await call("PATCH", `/shopify/admin/returns/${id}/checklist`, { itemKey: "customer_notified", note: "TEST customer called" });
    const closed = await call("PATCH", `/shopify/admin/returns/${id}/checklist`, { itemKey: "close_return", note: "TEST closed after contact and verified refund" });
    assert.equal(closed.body.return.status, "closed");
    assert.equal((await call("POST", `/shopify/admin/returns/${id}/refund`, { amount: 500, exceptionReason: "should never bypass closed" })).status, 409);
    const privateView = await call("GET", `/shopify/orders/${orderRef}/returns`, null, "shopper");
    assert.equal(privateView.body.returns[0].timeline.some((e) => e.action === "internal_note"), false);
    assert.equal(privateView.body.returns[0].adminRefunds, undefined);
    assert.equal(privateView.body.returns[0].items[0].customProductId, undefined, "shopper return APIs must not expose merchant custom IDs");
    assert.equal(privateView.body.returns[0].status, "closed");
    state.order.lineItems.nodes[0].product.customProductIdMetafield = null;
    const second = await call("POST", `/shopify/orders/${orderRef}/returns`, {
      ...submit, requestKey: randomUUID(),
    }, "shopper");
    assert.equal(second.status, 201, "one remaining unrefunded unit can be claimed after the first claim settles");
    const secondId = second.body.return.id;
    const legacyAdminClaim = await call("GET", `/shopify/admin/returns/${secondId}`);
    assert.equal(legacyAdminClaim.status, 200, "claims without a product custom ID still load");
    assert.equal(legacyAdminClaim.body.return.items[0].customProductId, null);
    await call("PATCH", `/shopify/admin/returns/${secondId}/evidence`, { receivedVia: "whatsapp" });
    await call("PATCH", `/shopify/admin/returns/${secondId}/decision`, { decision: "approve" });
    state.failShipment = true;
    const failed = await call("POST", `/shopify/admin/returns/${secondId}/reverse-shipment`, { confirmed: true });
    assert.equal(failed.status, 409);
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/reverse-shipment`, { confirmed: true })).status, 409);
    assert.equal(state.calls.filter((c) => c.type === "reverse").length, 2, "ambiguous bookings cannot be repeated");
    await call("PATCH", `/shopify/admin/returns/${secondId}/checklist`, { itemKey: "warehouse_received", note: "TEST manually returned to warehouse" });
    await call("PATCH", `/shopify/admin/returns/${secondId}/checklist`, { itemKey: "inspection_failed", note: "TEST inspection needs merchant exception" });
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/refund`, { amount: 100 })).status, 409);
    state.paymentAmount = 999;
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/refund`, { amount: 100, exceptionReason: "TEST merchant partial remedy" })).status, 409);
    state.paymentAmount = 1000;
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/refund`, { amount: 999, exceptionReason: "TEST exceeds remaining balance" })).status, 409);
    const partial = await call("POST", `/shopify/admin/returns/${secondId}/refund`, { amount: 100, exceptionReason: "TEST partial damage allowance approved" });
    assert.equal(partial.status, 200, JSON.stringify(partial.body));
    assert.equal(partial.body.return.status, "refund_pending");
    const partialId = partial.body.return.adminRefunds[0].id;
    state.providerRefunds[1].refund_status = "REJECTED";
    const rejected = await call("POST", `/shopify/admin/returns/${secondId}/refunds/${partialId}/refresh`);
    assert.equal(rejected.body.return.status, "ready_for_refund");
    const retried = await call("POST", `/shopify/admin/returns/${secondId}/refund`, { amount: 400, exceptionReason: "TEST revised partial damage allowance" });
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    const retryId = retried.body.return.adminRefunds.find((r) => r.status !== "rejected").id;
    state.providerRefunds[2].refund_status = "SUCCESS";
    state.providerRefunds[2].refund_amount = 999;
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/refunds/${retryId}/refresh`)).status, 503);
    state.providerRefunds[2].refund_amount = 400;
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/refunds/${retryId}/refresh`)).body.return.status, "refunded");
    state.providerRefunds[2].refund_status = "PENDING";
    assert.equal((await call("POST", `/shopify/admin/returns/${secondId}/refunds/${retryId}/refresh`)).body.return.status, "refunded", "late pending must not reverse success");
    assert.equal((await call("POST", `/shopify/orders/${orderRef}/returns`, { ...submit, requestKey: randomUUID() }, "shopper")).status, 409, "settled quantities still count against the purchased quantity");

    // More than the old 100-claim cap; tied timestamps plus a sub-millisecond boundary.
    const [template] = await db.select().from(database.returnRequestsTable).where(eq(database.returnRequestsTable.id, id));
    const [itemTemplate] = await db.select().from(database.returnRequestItemsTable).where(eq(database.returnRequestItemsTable.requestId, id));
    const queueName = `TEST-${seed}-QUEUE%_`;
    const fixtures = Array.from({ length: 105 }, (_, i) => ({
      ...template, id: randomUUID(), requestKey: randomUUID(),
      shopifyOrderName: queueName,
      status: i === 104 ? "rejected" : "approved",
      createdAt: sql`${i === 104 ? "2020-01-01T00:00:00.123455Z" : "2020-01-01T00:00:00.123456Z"}::timestamptz`,
    }));
    await db.insert(database.returnRequestsTable).values(fixtures);
    await db.insert(database.returnRequestItemsTable).values(fixtures.map((claim) => ({
      ...itemTemplate, id: randomUUID(), requestId: claim.id, activeDeduplicationKey: null,
    })));
    const searchQuery = `search=${encodeURIComponent(queueName.toLowerCase())}`;
    const firstPage = await call("GET", `/shopify/admin/returns?${searchQuery}`);
    assert.equal(firstPage.status, 200, JSON.stringify({ body: firstPage.body, logs: state.logs }, (_, value) => value instanceof Error ? { message: value.message, cause: value.cause, stack: value.stack } : value));
    assert.match(firstPage.headers.get("cache-control"), /no-store/);
    assert.equal(firstPage.body.returns.length, 100);
    assert.ok(firstPage.body.nextCursor);
    const lastPage = await call("GET", `/shopify/admin/returns?${searchQuery}&cursor=${firstPage.body.nextCursor}`);
    assert.equal(lastPage.status, 200, JSON.stringify(lastPage.body));
    assert.equal(lastPage.body.returns.length, 5);
    assert.equal(lastPage.body.nextCursor, null);
    const allIds = [...firstPage.body.returns, ...lastPage.body.returns].map((r) => r.id);
    assert.equal(new Set(allIds).size, 105, "tied timestamps must neither skip nor duplicate claims");
    const oldest = fixtures.at(-1);
    assert.equal(lastPage.body.returns.at(-1).id, oldest.id, "claim older by one microsecond remains reachable");
    const claimCode = `ret-${oldest.id.slice(0, 8)}`;
    const found = await call("GET", `/shopify/admin/returns?search=${claimCode}&status=rejected&limit=1`);
    assert.deepEqual(found.body.returns.map((r) => r.id), [oldest.id]);
    assert.equal(found.body.nextCursor, null);
    assert.equal((await call("GET", `/shopify/admin/returns?search=${claimCode}&status=approved`)).body.returns.length, 0);
    assert.equal((await call("GET", `/shopify/admin/returns?search=${oldest.id}`)).body.returns[0].id, oldest.id);
    assert.equal((await call("GET", `/shopify/admin/returns?search=${encodeURIComponent(shopifyOrderId)}&status=rejected`)).body.returns[0].id, oldest.id);
    assert.equal((await call("GET", "/shopify/admin/returns?search=NO-SUCH-CLAIM")).body.returns.length, 0);
    for (const query of ["cursor=bad", "cursor=", "limit=0", "limit=101", "limit=1.5", "status=wrong", `search=${"x".repeat(201)}`]) {
      const invalid = await call("GET", `/shopify/admin/returns?${query}`);
      assert.equal(invalid.status, 400, query);
      assert.match(invalid.headers.get("cache-control"), /no-store/);
    }
    const unauthorized = await call("GET", `/shopify/admin/returns?${searchQuery}&cursor=${firstPage.body.nextCursor}`, null, "shopper");
    assert.equal(unauthorized.status, 403);
    assert.match(unauthorized.headers.get("cache-control"), /no-store/);
  } finally {
    await db.delete(database.returnRequestsTable).where(eq(database.returnRequestsTable.shopifyOrderId, shopifyOrderId));
    if (checkout) await db.delete(database.cashfreeCheckoutOrdersTable).where(eq(database.cashfreeCheckoutOrdersTable.id, checkout.id));
    await new Promise((r) => server.close(r));
    await pool.end();
    if (oldBooking === undefined) delete process.env.RETURN_LIVE_SHIPMENTS_ENABLED; else process.env.RETURN_LIVE_SHIPMENTS_ENABLED = oldBooking;
    if (oldCashfree === undefined) delete process.env.CASHFREE_ENVIRONMENT; else process.env.CASHFREE_ENVIRONMENT = oldCashfree;
    if (oldWebhook === undefined) delete process.env.SHIPROCKET_WEBHOOK_SECRET; else process.env.SHIPROCKET_WEBHOOK_SECRET = oldWebhook;
    if (oldNode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNode;
    delete globalThis.__returnClaimsTest;
  }
});
