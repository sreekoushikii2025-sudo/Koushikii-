import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import express from "express";

const routePath = new URL("../src/routes/cashfreeCheckout.ts", import.meta.url).pathname;
const compiled = await build({
  entryPoints: [routePath],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["express"],
  plugins: [{
    name: "cashfree-checkout-route-fixtures",
    setup(builder) {
      const stubs = {
        db: `
          const state = globalThis.__checkoutRouteTest;
          const columns = (names) => Object.fromEntries(names.map((name) => [name, { key: name }]));
          export const cashfreeCheckoutOrdersTable = columns(["id","cashfreeOrderId","status","paymentStatus","quoteHash","cartId","purchasedCartLines","cartCleanupStatus","destinationCountryCode","currencyCode","itemSubtotal","discountAmount","shippingAmount","taxAmount","totalAmount","quoteExpiresAt","checkoutSnapshot","paymentSessionId","paymentReference","paidAt","shopifyOrderId","shopifyOrderName","metaMarketingConsent","metaPurchaseStatus","metaPurchaseUpdatedAt","metaPurchaseEvent","lastError","createdAt","updatedAt"]);
          export const checkoutShipmentPackagesTable = columns(["id","checkoutOrderId","packageIndex","isActive","shiprocketOrderId","shiprocketShipmentId","courierId","courierName","quotedAmount","quoteInputs","confirmedCourierId","confirmedCourierName","reconciliationRequired","reconciliationMessage","status","awbCode","trackingUrl","trackingStatus","trackingEvents","estimatedDeliveryAt","trackingUpdatedAt","shopifyTrackingSyncStatus","shopifyTrackingSyncedAt","shopifyTrackingFingerprint","shopifyTrackingSyncError","lastError","createdAt","updatedAt"]);
          export const returnRefundsTable = columns(["id","refundId","cashfreeOrderId"]);
          export const returnRequestsTable = columns(["id","status"]);
          export const returnRequestItemsTable = columns(["id","requestId","activeDeduplicationKey"]);
          export const returnTimelineTable = columns(["id"]);
          function tableRows(table) { return table === cashfreeCheckoutOrdersTable ? state.orders : table === checkoutShipmentPackagesTable ? state.shipments : []; }
          function matches(expression, row) {
            if (!expression) return true;
            if (expression.op === "and") return expression.items.every((item) => matches(item, row));
            if (expression.op === "or") return expression.items.some((item) => matches(item, row));
            const actual = row[expression.column.key];
            if (expression.op === "eq") return actual === expression.value;
            if (expression.op === "lt") return new Date(actual).getTime() < new Date(expression.value).getTime();
            if (expression.op === "gt") return new Date(actual).getTime() > new Date(expression.value).getTime();
            if (expression.op === "inArray") return expression.values.includes(actual);
            if (expression.op === "isNotNull") return actual != null;
            return false;
          }
          export const db = {
            select() {
              let table, condition, max = Infinity;
              const query = {
                from(value) { table = value; return this; },
                where(value) { condition = value; return this; },
                orderBy() { return this; },
                limit(value) { max = value; return Promise.resolve(tableRows(table).filter((row) => matches(condition, row)).slice(0, max)); },
                for() { return this; },
                then(resolve, reject) { return Promise.resolve(tableRows(table).filter((row) => matches(condition, row)).slice(0, max)).then(resolve, reject); },
              };
              return query;
            },
            update(table) {
              let values, condition;
              const run = () => {
                const changed = tableRows(table).filter((row) => matches(condition, row));
                for (const row of changed) Object.assign(row, values);
                return changed;
              };
              const query = {
                set(value) { values = value; return this; },
                where(value) { condition = value; return this; },
                returning() {
                  if (values?.metaPurchaseStatus === "processing") {
                    state.metaPurchaseClaimAttempts += 1;
                  }
                  const changed = run();
                  if (values?.metaPurchaseStatus === "processing") {
                    state.metaPurchaseClaimWinners += changed.length;
                  }
                  return Promise.resolve(changed);
                },
                then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
              };
              return query;
            },
            insert(table) {
              let values;
              const query = {
                values(value) { values = value; return this; },
                returning() {
                  const rows = Array.isArray(values) ? values : [values];
                  tableRows(table).push(...rows);
                  return Promise.resolve(rows);
                },
                then(resolve, reject) {
                  const rows = Array.isArray(values) ? values : [values];
                  tableRows(table).push(...rows);
                  return Promise.resolve(rows).then(resolve, reject);
                },
              };
              return query;
            },
            async transaction(callback) { return callback(this); },
          };
        `,
        clerk: `
          const state = globalThis.__checkoutRouteTest;
          export const getAuth = (req) => {
            const requestedUser = req.get("x-test-user");
            return { userId: requestedUser === "anonymous" ? null : requestedUser || "shopper-1" };
          };
          export const clerkClient = {
            users: {
              getUser: async (userId) => ({
                emailAddresses: [{
                  emailAddress: userId === "shopper-2" ? "other@example.com" : "buyer@example.com",
                  verification: { status: "verified" },
                }],
              }),
            },
          };
        `,
        drizzle: `
          const expression = (op, column, value) => ({ op, column, value });
          export const eq = (column, value) => expression("eq", column, value);
          export const lt = (column, value) => expression("lt", column, value);
          export const gt = (column, value) => expression("gt", column, value);
          export const and = (...items) => ({ op: "and", items });
          export const or = (...items) => ({ op: "or", items });
          export const desc = () => ({});
          export const notInArray = (column, value) => expression("notInArray", column, value);
          export const inArray = (column, values) => ({ op: "inArray", column, values });
          export const isNotNull = (column) => ({ op: "isNotNull", column });
        `,
        apiZod: `
          const schema = { safeParse: (data) => ({ success: true, data }), parse: (data) => data };
          export const CreateShopifyCheckoutPaymentSessionBody = schema;
          export const CreateShopifyCheckoutPaymentSessionResponse = schema;
          export const CreateShopifyCheckoutQuoteBody = schema;
          export const CreateShopifyCheckoutQuoteResponse = schema;
          export const SelectShopifyCheckoutShippingOptionBody = schema;
          export const GetShopifyCheckoutPaymentStatusQueryParams = schema;
          export const GetShopifyCheckoutPaymentStatusResponse = schema;
          export const UpdateShopifyCheckoutTrackingConsentBody = schema;
          export const UpdateShopifyCheckoutTrackingConsentResponse = schema;
          export const GetShopifyAdminMetaPurchaseDeliveriesResponse = schema;
          export const RetryShopifyAdminMetaPurchaseDeliveryParams = schema;
          export const RetryShopifyAdminMetaPurchaseDeliveryResponse = schema;
        `,
        cashfree: `
          const state = globalThis.__checkoutRouteTest;
          export class CashfreeError extends Error {
            constructor(message, details = {}) {
              super(message);
              Object.assign(this, details);
            }
          }
          export const assertCashfreeLiveReadiness = (currencyCode, isInternational) => {
            state.cashfreeReadinessCheck = { currencyCode, isInternational };
            if (state.cashfreeReadinessError) throw new CashfreeError(state.cashfreeReadinessError);
          };
          export const getCashfreeEnvironment = () => state.environment;
          export const createCashfreeOrder = async (input) => {
            state.cashfreeCreateInput = input;
            if (state.cashfreeCreateError) {
              throw new CashfreeError(state.cashfreeCreateError.message, state.cashfreeCreateError.details);
            }
            return { order_id: input.orderId, order_amount: Number(input.amount), order_currency: input.currencyCode, order_status: "ACTIVE", payment_session_id: "sandbox-session" };
          };
          export const getCashfreeOrder = async (orderId) => {
            state.cashfreeReads += 1;
            return state.remoteOrder ?? { order_id: orderId, order_amount: state.order.totalAmount, order_currency: state.order.currencyCode, order_status: state.providerStatus, cf_order_id: "cf-order-ref" };
          };
          export const getCashfreePaymentReference = async () => state.paymentReference;
          export const getCashfreePaymentOutcome = async () => state.paymentOutcome ?? null;
          export const getCashfreeRefund = async () => null;
          export const verifyCashfreeWebhookSignature = () => state.signatureValid;
        `,
        pricing: `
          export const addMoney = (amounts) => amounts.reduce((sum, amount) => sum + Number(amount), 0).toFixed(2);
          export const checkoutCartFingerprint = () => "hash";
          export const getShopperQuoteHash = (shopperUserId, fingerprint) => shopperUserId + ":" + fingerprint;
           export const getCartDiscountAmount = (cart) => (
             cart.lines.nodes.reduce((sum, line) =>
               sum + Number(line.cost.subtotalAmount.amount) - Number(line.cost.totalAmount.amount), 0
             ).toFixed(2)
           );
           export const getCheckoutItemSubtotal = (cart) => (
             cart.lines.nodes.reduce((sum, line) => sum + Number(line.cost.subtotalAmount.amount), 0).toFixed(2)
           );
          export const getCheckoutItemTotal = (cart) => cart.lines.nodes.reduce((sum, line) => sum + Number(line.cost.totalAmount.amount), 0).toFixed(2);
          export const getCheckoutLineTotals = (cart) => cart.lines.nodes.map((line) => line.cost.totalAmount.amount);
          export const minimalCartSnapshot = (cart) => cart;
          export const splitMoney = (amount, count) => Array(count).fill((Number(amount) / count).toFixed(2));
          export const weightToKilograms = (weight, unit) => {
            if (!Number.isFinite(weight) || weight <= 0) return null;
            const factor = { GRAMS: 0.001, KILOGRAMS: 1, OUNCES: 0.028349523125, POUNDS: 0.45359237 }[unit];
            return factor ? Math.round(weight * factor * 1000) / 1000 : null;
          };
          export const getCartWeightKg = (cart) => {
            let grams = 0;
            for (const line of cart.lines.nodes) {
              const unit = weightToKilograms(line.merchandise?.weight, line.merchandise?.weightUnit);
              if (unit === null) return null;
              grams += Math.round(unit * 1000) * line.quantity;
            }
            return grams ? grams / 1000 : null;
          };
        `,
        shiprocket: `
          const state = globalThis.__checkoutRouteTest;
          export const getShiprocketModeForProductTags = (tags) =>
            tags?.some((tag) => tag.trim().toLowerCase() === "shiprocket-surface-only")
              ? "Surface"
              : undefined;
          export class ShiprocketError extends Error {
            constructor(message, diagnostics = {}) {
              super(message);
              this.diagnostics = diagnostics;
            }
          }
          export const bookShiprocketPackage = async (input) => {
            state.awbCalls += 1;
            state.awbInputs.push(input);
            if (state.awbErrorStatus) throw new ShiprocketError("test booking rejected", { httpStatus: state.awbErrorStatus });
            if (state.awbBodyRejected) throw new ShiprocketError("test booking rejected", {
              httpStatus: 200, bookingRejected: true,
              errorCode: "AWB_ASSIGNMENT_REJECTED", message: "Courier rejected assignment",
            });
            if (state.awbError) throw new Error("test ambiguous network failure");
            return state.bookedCourier ?? { awbCode: "awb-test" };
          };
          export const getShiprocketShipmentDetails = async (shipmentId) => {
            state.shipmentDetailsCalls.push(shipmentId);
            if (state.shipmentDetailsError) throw new Error("test provider read failed");
            return state.shipmentDetails ?? { awbCode: null };
          };
          export const quoteShiprocketPackageOptions = async (input) => {
            state.rateCalls += 1;
            state.quoteInputs.push(input);
            if (state.noSurfaceCourier && input.mode === "Surface") {
              throw new ShiprocketError(
                "Shiprocket has no serviceable Surface courier for this address. Verify Surface serviceability for the pickup and delivery postcodes; this product cannot fall back to Air.",
              );
            }
            const options = input.mode === "Surface"
              ? [
                  { courierId: "44", courierName: "Surface Economy", amount: "20.00", currencyCode: "INR" },
                  { courierId: "45", courierName: "Surface Priority", amount: "35.00", currencyCode: "INR" },
                ]
              : [
                  { courierId: "10", courierName: "Economy", amount: "20.00", currencyCode: "INR" },
                  { courierId: "20", courierName: "Priority", amount: "35.00", currencyCode: "INR" },
                ];
            return options.map((option) => ({
              ...option,
              quoteInputs: {
                pickupPostcode: "500007",
                destinationPostcode: input.destination.postalCode,
                destinationCountryCode: input.destination.countryCode,
                currencyCode: "INR",
                cod: 0,
                weightKg: input.weightKg,
                lengthCm: input.lengthCm,
                breadthCm: input.breadthCm,
                heightCm: input.heightCm,
                declaredValue: input.sellingPrice,
                ...(input.mode ? { mode: input.mode } : {}),
                items: input.orderItems.map(({ sku, units, sellingPrice }) => ({ sku, units, sellingPrice })),
              },
            }));
          };
          export const createShiprocketPackage = async (input) => {
            state.carrierCreateCalls.push(input);
            if (state.carrierCreateFailure) throw new ShiprocketError("test unavailable");
            return { orderId: "sr-paid-1", shipmentId: "sr-shipment-1" };
          };
          export const getConfiguredParcel = () => ({ weightKg: 1, lengthCm: 33, breadthCm: 37.5, heightCm: 5 });
        `,
        shopifyOrder: `
          const state = globalThis.__checkoutRouteTest;
          export class ShopifyCheckoutSyncError extends Error {}
          export const assertShopifyCheckoutCapabilities = async () => {};
          export const createOrFindShopifyPaidOrder = async (input) => {
            state.shopifySyncAttempts += 1;
            state.shopifySyncInput = input;
            if (state.shopifyFailures > 0) {
              state.shopifyFailures -= 1;
              throw new ShopifyCheckoutSyncError("temporary test failure");
            }
            return { id: "gid://shopify/Order/100", name: "#1001" };
          };
        `,
        shopifyRoute: `
          export class ShopifyCheckoutInputError extends Error {
            constructor(message, statusCode) { super(message); this.statusCode = statusCode; }
          }
          export const getAvailableCountries = async () => [{ isoCode: "IN", name: "India" }, { isoCode: "US", name: "United States" }];
          export const removePurchasedCartQuantities = async (input) => {
            globalThis.__checkoutRouteTest.cartCleanupCalls.push(input);
          };
          export const prepareShopifyCheckoutCart = async () => globalThis.__checkoutRouteTest.cart;
        `,
        storefrontClient: `export const getShopifyStorefrontDomain = async () => "gtnbsw-x3.myshopify.com";`,
        logger: `
          const state = globalThis.__checkoutRouteTest;
          export const logger = {
            error(fields, message) { state.logs.push({ level: "error", fields, message }); },
            warn(fields, message) { state.logs.push({ level: "warn", fields, message }); },
          };
        `,
        shopifyTracking: `export const syncShopifyShipmentTracking = async () => ({ status: "synced", error: null });`,
        merchantAdminAuth: `
          export const requireMerchantAdmin = (req, res, next) => {
            const state = globalThis.__checkoutRouteTest;
            const user = req.get("x-test-user");
            if (!user || user === "anonymous") {
              res.status(401).json({ error: "Sign in to manage this store." });
              return;
            }
            if (!state.merchantAuthorized) {
              res.status(403).json({ error: "This account is not authorized to manage this store." });
              return;
            }
            next();
          };
        `,
      };
      const routes = [
        [/@workspace\/db$/, "db"],
        [/@clerk\/express$/, "clerk"],
        [/drizzle-orm$/, "drizzle"],
        [/@workspace\/api-zod$/, "apiZod"],
        [/cashfreeClient$/, "cashfree"],
        [/checkoutPricing$/, "pricing"],
        [/shiprocketClient$/, "shiprocket"],
        [/shopifyCheckoutOrder$/, "shopifyOrder"],
        [/^\.\/shopify$/, "shopifyRoute"],
        [/shopifyStorefrontClient$/, "storefrontClient"],
        [/shopifyShipmentTracking$/, "shopifyTracking"],
        [/merchantAdminAuth$/, "merchantAdminAuth"],
        [/logger$/, "logger"],
      ];
      for (const [filter, key] of routes) {
        builder.onResolve({ filter }, () => ({ path: key, namespace: "checkout-test" }));
      }
      builder.onLoad({ filter: /.*/, namespace: "checkout-test" }, ({ path }) => ({
        contents: stubs[path],
        loader: "js",
      }));
    },
  }],
});

function makeOrder(overrides = {}) {
  const cart = {
    id: "gid://shopify/Cart/1",
    totalQuantity: 1,
    cost: {
      subtotalAmount: { amount: "100.00", currencyCode: "INR" },
      totalAmount: { amount: "100.00", currencyCode: "INR" },
      totalTaxAmount: { amount: "0.00", currencyCode: "INR" },
    },
    discountCodes: [],
    lines: {
      nodes: [{
        id: "gid://shopify/CartLine/1",
        quantity: 1,
        cost: {
          subtotalAmount: { amount: "100.00", currencyCode: "INR" },
          totalAmount: { amount: "100.00", currencyCode: "INR" },
        },
        merchandise: {
          id: "gid://shopify/ProductVariant/1",
          title: "Default",
          sku: "TEST-1",
          availableForSale: true,
          product: { id: "gid://shopify/Product/1", title: "Handwoven saree", description: "Silk saree", tags: ["saree"] },
          weight: 1.5,
          weightUnit: "KILOGRAMS",
        },
      }],
    },
  };
  return {
    id: "f991fda7-d46f-4113-a93a-64020aab037a",
    cashfreeOrderId: "chenetha_test-order",
    status: "payment_pending",
    paymentStatus: "pending",
    quoteHash: "shopper-1:hash",
    cartId: "gid://shopify/Cart/1",
    purchasedCartLines: [],
    cartCleanupStatus: "not_started",
    destinationCountryCode: "IN",
    currencyCode: "INR",
    itemSubtotal: "100.00",
    discountAmount: "0.00",
    shippingAmount: "20.00",
    taxAmount: "0.00",
    totalAmount: "120.00",
    quoteExpiresAt: new Date(Date.now() + 30 * 60_000),
    checkoutSnapshot: {
      shopperUserId: "shopper-1",
      email: "buyer@example.com",
      phone: "+919876543210",
      address: { recipient: "Asha Rao", street: "12 Example Road", city: "Hyderabad", pin: "500008", countryCode: "IN" },
      cart,
      providerPackages: [],
      providerPackageInputs: [{
        orderId: "cfq_f991fda7d46f4113a93a64020aab037a_p0",
        packageIndex: 0,
        destination: {
          recipient: "Asha Rao",
          street: "12 Example Road",
          city: "Hyderabad",
          postalCode: "500008",
          countryCode: "IN",
          countryName: "India",
        },
        email: "buyer@example.com",
        phone: "+919876543210",
        productName: "Chenetha cart",
        sku: "TEST-1",
        sellingPrice: "100.00",
        currencyCode: "INR",
        orderItems: [{ name: "Handwoven saree - Default", sku: "TEST-1", units: 1, sellingPrice: "100.00" }],
        weightKg: 1.5,
        lengthCm: 33,
        breadthCm: 37.5,
        heightCm: 5,
      }],
      courierName: "Economy",
      parcelCount: 1,
    },
    paymentSessionId: "session-test",
    paymentReference: null,
    paidAt: null,
    shopifyOrderId: null,
    shopifyOrderName: null,
    metaMarketingConsent: false,
    metaPurchaseStatus: "not_eligible",
    metaPurchaseUpdatedAt: null,
    metaPurchaseEvent: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function harness(run, options = {}) {
  const state = {
    environment: "sandbox",
    providerStatus: "PAID",
    paymentReference: options.paymentReference ?? "cf-payment-1",
    remoteOrder: options.remoteOrder ?? null,
    signatureValid: true,
    cashfreeReads: 0,
    cashfreeCreateInput: null,
    cashfreeCreateError: null,
    cashfreeReadinessCheck: null,
    cashfreeReadinessError: null,
    logs: [],
    shopifySyncAttempts: 0,
    shopifySyncInput: null,
    shopifyFailures: 0,
    cartCleanupCalls: [],
    metaPurchaseClaimAttempts: 0,
    metaPurchaseClaimWinners: 0,
    rateCalls: 0,
    quoteInputs: [],
    noSurfaceCourier: false,
    carrierCreateCalls: [],
    awbCalls: 0,
    awbInputs: [],
    awbError: false,
    awbErrorStatus: null,
    awbBodyRejected: false,
    shipmentDetailsCalls: [],
    shipmentDetails: null,
    shipmentDetailsError: false,
    bookedCourier: null,
    merchantAuthorized: options.merchantAuthorized ?? true,
    orders: [makeOrder(options.order)],
    shipments: [],
  };
  state.order = state.orders[0];
  state.cart = state.order.checkoutSnapshot.cart;
  globalThis.__checkoutRouteTest = state;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  const app = express();
  app.use("/api/cashfree/webhook", express.raw({ type: "application/json" }));
  app.use(express.json());
  app.use("/api", module.exports.default);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const getStatus = async (headers = {}) => {
    const response = await fetch(`${base}/shopify/checkout/payment-status?orderId=${encodeURIComponent(state.order.cashfreeOrderId)}`, {
      headers: { "x-test-user": "shopper-1", ...headers },
    });
    return { status: response.status, body: await response.json() };
  };
  const getMetaDeliveries = async (headers = {}) => {
    const response = await fetch(`${base}/shopify/admin/meta-purchase-deliveries`, {
      headers: { "x-test-user": "merchant-1", ...headers },
    });
    return { status: response.status, body: await response.json() };
  };
  const postMetaRetry = async (deliveryId, headers = {}) => {
    const response = await fetch(`${base}/shopify/admin/meta-purchase-deliveries/${encodeURIComponent(deliveryId)}/retry`, {
      method: "POST",
      headers: { "x-test-user": "merchant-1", ...headers },
    });
    return { status: response.status, body: await response.json() };
  };
  const postSession = async (body, headers = {}) => {
    const response = await fetch(`${base}/shopify/checkout/payment-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-user": "shopper-1", ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const patchConsent = async (body, headers = {}) => {
    const response = await fetch(`${base}/shopify/checkout/tracking-consent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-test-user": "shopper-1", ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const postQuote = async (body, headers = {}) => {
    const response = await fetch(`${base}/shopify/checkout/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-user": "shopper-1", ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const postShippingOption = async (body, headers = {}) => {
    const response = await fetch(`${base}/shopify/checkout/shipping-option`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-user": "shopper-1", ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const sendWebhook = async (event) => {
    const response = await fetch(`${base}/cashfree/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-signature": "valid-test-signature",
        "x-webhook-timestamp": "1762516800",
      },
      body: JSON.stringify(event),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    await run({ state, getStatus, getMetaDeliveries, postMetaRetry, postQuote, postShippingOption, postSession, patchConsent, sendWebhook });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    delete globalThis.__checkoutRouteTest;
  }
}

async function waitForMetaPurchaseClaimAttempts(state, count) {
  const deadline = Date.now() + 2_000;
  while (state.metaPurchaseClaimAttempts < count) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${count} Meta Purchase claim attempts.`);
    }
    await new Promise(setImmediate);
  }
}

async function waitForMetaRequestStarted(started) {
  let timeout;
  try {
    await Promise.race([
      started,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Timed out waiting for Meta Purchase delivery to start.")), 2_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function withMetaDeliveryFetch(run, { providerFailure = false, beforeResponse } = {}) {
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    pixelId: process.env.META_PIXEL_ID,
    token: process.env.META_CONVERSIONS_API_ACCESS_TOKEN,
    version: process.env.META_GRAPH_API_VERSION,
  };
  const requests = [];
  process.env.META_PIXEL_ID = "123456789012345";
  process.env.META_CONVERSIONS_API_ACCESS_TOKEN = "test-meta-access-token";
  process.env.META_GRAPH_API_VERSION = "v27.0";
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.hostname === "graph.facebook.com") {
      requests.push({
        url,
        event: JSON.parse(String(init?.body)).data[0],
      });
      if (beforeResponse) await beforeResponse(requests.at(-1), requests);
      return providerFailure
        ? Response.json({ error: { message: "private provider error" } }, { status: 400 })
        : Response.json({ events_received: 1 });
    }
    return originalFetch(input, init);
  };
  try {
    await run(requests);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of [
      ["META_PIXEL_ID", originalEnv.pixelId],
      ["META_CONVERSIONS_API_ACCESS_TOKEN", originalEnv.token],
      ["META_GRAPH_API_VERSION", originalEnv.version],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withLiveAwbBooking(callback) {
  const previous = process.env.SHIPROCKET_LIVE_BOOKING_ENABLED;
  process.env.SHIPROCKET_LIVE_BOOKING_ENABLED = "true";
  try {
    await callback();
  } finally {
    if (previous === undefined) delete process.env.SHIPROCKET_LIVE_BOOKING_ENABLED;
    else process.env.SHIPROCKET_LIVE_BOOKING_ENABLED = previous;
  }
}

async function withoutLiveAwbBooking(callback) {
  const previous = process.env.SHIPROCKET_LIVE_BOOKING_ENABLED;
  process.env.SHIPROCKET_LIVE_BOOKING_ENABLED = "false";
  try {
    await callback();
  } finally {
    if (previous === undefined) delete process.env.SHIPROCKET_LIVE_BOOKING_ENABLED;
    else process.env.SHIPROCKET_LIVE_BOOKING_ENABLED = previous;
  }
}

test("checkout quote, payment session, and status require Clerk sign-in", async () => {
  await harness(async ({ state, getStatus, postQuote, postSession }) => {
    const quote = await postQuote({}, { "x-test-user": "anonymous" });
    const session = await postSession(
      { quoteId: state.order.id },
      { "x-test-user": "anonymous" },
    );
    const status = await getStatus({ "x-test-user": "anonymous" });

    assert.equal(quote.status, 401);
    assert.equal(session.status, 401);
    assert.equal(status.status, 401);
    assert.equal(state.cashfreeCreateInput, null);
    assert.equal(state.cashfreeReads, 0);
    assert.equal(state.shopifySyncAttempts, 0);
  });
});

test("a shopper cannot use another account's quote or payment status", async () => {
  await harness(async ({ state, getStatus, postSession }) => {
    const session = await postSession(
      { quoteId: state.order.id },
      { "x-test-user": "shopper-2", Origin: "https://preview.replit.dev" },
    );
    const status = await getStatus({ "x-test-user": "shopper-2" });

    assert.equal(session.status, 404);
    assert.equal(status.status, 404);
    assert.equal(state.cashfreeCreateInput, null);
    assert.equal(state.cashfreeReads, 0);
  });
});

test("legacy quote ownership is bound only to a matching verified account email", async () => {
  await harness(async ({ state, postSession }) => {
    delete state.order.checkoutSnapshot.shopperUserId;
    const result = await postSession(
      { quoteId: state.order.id },
      { Origin: "https://preview.replit.dev" },
    );

    assert.equal(result.status, 200);
    assert.equal(state.order.checkoutSnapshot.shopperUserId, "shopper-1");
  });
});

test("legacy quotes cannot be claimed with another account's email", async () => {
  await harness(async ({ state, postSession }) => {
    delete state.order.checkoutSnapshot.shopperUserId;
    const result = await postSession(
      { quoteId: state.order.id },
      { "x-test-user": "shopper-2", Origin: "https://preview.replit.dev" },
    );

    assert.equal(result.status, 404);
    assert.equal(state.cashfreeCreateInput, null);
  });
});

test("shipping quotes stay unbooked and lock checkout to the lowest courier rate", async () => {
  await harness(async ({ state, postQuote, postShippingOption, postSession }) => {
    state.order.quoteHash = "old-hash";
    const result = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });
    assert.equal(result.status, 200);
    assert.equal(state.rateCalls, 1);
    assert.equal(state.quoteInputs[0].weightKg, 1.5);
    assert.equal(state.quoteInputs[0].lengthCm, 33);
    assert.equal(state.quoteInputs[0].breadthCm, 37.5);
    assert.equal(state.quoteInputs[0].heightCm, 5);
    assert.equal(result.body.parcelCount, 1);
    assert.deepEqual(result.body.deliveryOptions, [
      { id: "10", amount: "20.00", currencyCode: "INR" },
    ]);
    assert.equal(result.body.selectedDeliveryOptionId, "10");
    assert.equal(state.shipments.length, 1);
    assert.equal(state.shipments.at(-1).courierId, "10");
    assert.equal(state.quoteInputs[0].mode, undefined);
    assert.equal(state.carrierCreateCalls.length, 0);
    assert.equal(state.awbCalls, 0);
    const createdQuote = state.orders.find((order) => order.id === result.body.quoteId);
    assert.ok(createdQuote.quoteExpiresAt.getTime() - Date.now() > 29 * 60_000);
    assert.equal(state.shipments.at(-1).shiprocketOrderId, undefined);
    assert.equal(state.shipments.at(-1).shiprocketShipmentId, undefined);
    const alternate = await postShippingOption({
      quoteId: result.body.quoteId,
      deliveryOptionId: "20",
    });
    assert.equal(alternate.status, 409);
    assert.match(alternate.body.error, /one delivery quote/i);
    assert.equal(state.orders.find((order) => order.id === result.body.quoteId).shippingAmount, "20.00");
    assert.equal(state.shipments.at(-1).courierId, "10");
    const session = await postSession(
      { quoteId: result.body.quoteId },
      { Origin: "https://preview.replit.dev" },
    );
    assert.equal(session.status, 200);
    assert.equal(session.body.amount, "120.00");
    assert.equal(state.cashfreeCreateInput.amount, "120.00");
    assert.equal(state.rateCalls, 1);
  });
});

test("checkout refuses an inapplicable saved discount before requesting delivery rates", async () => {
  await harness(async ({ state, postQuote }) => {
    state.order.quoteHash = "old-hash";
    state.cart.discountCodes = [{ code: "NEW26", applicable: false }];
    const result = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });
    assert.equal(result.status, 409);
    assert.match(result.body.error, /NEW26.*no longer applies/i);
    assert.equal(state.rateCalls, 0);
    assert.equal(state.carrierCreateCalls.length, 0);
  });
});

test("checkout adds delivery once to the discounted merchandise total", async () => {
  await harness(async ({ state, postQuote }) => {
    state.order.quoteHash = "old-hash";
    state.cart.cost.subtotalAmount.amount = "1250.00";
    state.cart.cost.totalAmount.amount = "1500.00";
    state.cart.lines.nodes[0].cost.subtotalAmount.amount = "1250.00";
    state.cart.lines.nodes[0].cost.totalAmount.amount = "1125.00";
    state.cart.discountCodes = [{ code: "NEW26", applicable: true }];
    const result = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.itemSubtotal, "1250.00");
    assert.equal(result.body.discountAmount, "125.00");
    assert.equal(result.body.shippingAmount, "20.00");
    assert.equal(result.body.totalAmount, "1145.00");
  });
});

test("multiple cart lines are quoted and saved as one parcel with summed variant weights", async () => {
  await withoutLiveAwbBooking(() => harness(async ({ state, postQuote, getStatus }) => {
    state.cart.totalQuantity = 3;
    state.cart.cost.subtotalAmount.amount = "480.00";
    state.cart.cost.totalAmount.amount = "480.00";
    state.cart.lines.nodes[0].quantity = 2;
    state.cart.lines.nodes[0].cost.subtotalAmount.amount = "300.00";
    state.cart.lines.nodes[0].cost.totalAmount.amount = "300.00";
    state.cart.lines.nodes[0].merchandise.weight = 0.75;
    state.cart.lines.nodes.push({
      id: "gid://shopify/CartLine/2",
      quantity: 1,
      cost: {
        subtotalAmount: { amount: "180.00", currencyCode: "INR" },
        totalAmount: { amount: "180.00", currencyCode: "INR" },
      },
      merchandise: {
        id: "gid://shopify/ProductVariant/2",
        title: "Indigo",
        sku: "TEST-2",
        availableForSale: true,
        weight: 1.5,
        weightUnit: "KILOGRAMS",
        product: { title: "Cotton saree", description: "", tags: ["saree", "shiprocket-surface-only"] },
      },
    });
    state.order.quoteHash = "old-hash";

    const result = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });

    assert.equal(result.status, 200);
    assert.equal(result.body.parcelCount, 1);
    assert.equal(state.rateCalls, 1);
    assert.equal(state.quoteInputs[0].weightKg, 3);
    assert.equal(state.quoteInputs[0].sellingPrice, "480.00");
    assert.equal(state.quoteInputs[0].mode, "Surface");
    assert.equal(state.quoteInputs[0].lengthCm, 33);
    assert.equal(state.quoteInputs[0].breadthCm, 37.5);
    assert.equal(state.quoteInputs[0].heightCm, 15);
    assert.deepEqual(state.quoteInputs[0].orderItems, [
      { name: "Handwoven saree - Default", sku: "TEST-1", units: 2, sellingPrice: "150.00" },
      { name: "Cotton saree - Indigo", sku: "TEST-2", units: 1, sellingPrice: "180.00" },
    ]);
    assert.equal(state.shipments.length, 1);
    assert.equal(state.shipments[0].packageIndex, 0);
    const savedQuote = state.orders.find((order) => order.id === result.body.quoteId);
    assert.equal(savedQuote.checkoutSnapshot.packageStrategy, "combined_cart");
    assert.equal(savedQuote.checkoutSnapshot.parcelCount, 1);
    assert.equal(savedQuote.checkoutSnapshot.providerPackageInputs[0].mode, "Surface");
    assert.equal(state.shipments.at(-1).quoteInputs.mode, "Surface");
    state.order = savedQuote;
    state.environment = "production";
    await getStatus();
    assert.equal(state.carrierCreateCalls.length, 1);
    assert.equal(state.carrierCreateCalls[0].weightKg, 3);
    assert.equal(state.carrierCreateCalls[0].lengthCm, 33);
    assert.equal(state.carrierCreateCalls[0].breadthCm, 37.5);
    assert.equal(state.carrierCreateCalls[0].heightCm, 15);
    assert.equal(state.carrierCreateCalls[0].sellingPrice, "480.00");
    assert.equal(state.carrierCreateCalls[0].orderItems.length, 2);
    assert.equal(state.awbCalls, 0, "the test confirms package creation only, not live AWB assignment");
  }));
});

test("checkout quote fails without a variant shipping weight instead of using the fixed parcel weight", async () => {
  await harness(async ({ state, postQuote }) => {
    state.cart.lines.nodes[0].merchandise.weight = 0;
    state.order.quoteHash = "old-hash";
    const result = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });
    assert.equal(result.status, 422);
    assert.match(result.body.error, /weight is missing/i);
    assert.equal(state.rateCalls, 0);
    assert.equal(state.shipments.length, 0);
  });
});

test("Surface-only Shopify tag saves and books the courier selected by the Surface quote", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, postQuote, postSession, getStatus }) => {
    state.cart.lines.nodes[0].merchandise.product.tags.push("shiprocket-surface-only");
    state.order.quoteHash = "prior-untagged-quote";
    const quote = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });

    assert.equal(quote.status, 200);
    assert.equal(state.quoteInputs.at(-1).mode, "Surface");
    const savedPackage = state.shipments.at(-1);
    assert.equal(savedPackage.courierId, "44");
    assert.equal(savedPackage.courierName, "Surface Economy");
    assert.equal(savedPackage.status, "quoted");

    state.order = state.orders.find((order) => order.id === quote.body.quoteId);
    state.environment = "production";
    const session = await postSession(
      { quoteId: quote.body.quoteId },
      { Origin: "https://preview.replit.dev" },
    );
    assert.equal(session.status, 200);
    const paidStatus = await getStatus();
    assert.equal(paidStatus.status, 200);
    assert.equal(state.carrierCreateCalls.length, 1);
    assert.equal(state.awbCalls, 1);
    assert.equal(state.awbInputs[0].courierId, "44");
    assert.equal(state.awbInputs[0].shipmentId, "sr-shipment-1");
    assert.equal(state.shipments.at(-1).courierId, "44");
  }), {
    order: {
      quoteHash: "existing-quote-hash",
    },
  });
});

test("a confirmed courier mismatch preserves the paid quote and enters merchant review", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, postQuote, postSession, getStatus }) => {
    state.cart.lines.nodes[0].merchandise.product.tags.push("shiprocket-surface-only");
    state.order.quoteHash = "prior-mismatch-test-quote";
    state.bookedCourier = {
      awbCode: "awb-confirmed-different",
      courierId: "45",
      courierName: "Surface Priority",
      trackingUrl: "https://shiprocket.co/tracking/awb-confirmed-different",
    };
    const quote = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });
    state.order = state.orders.find((order) => order.id === quote.body.quoteId);
    state.environment = "production";
    await postSession({ quoteId: quote.body.quoteId }, { Origin: "https://preview.replit.dev" });
    const result = await getStatus();

    assert.equal(result.body.status, "reconciliation_required");
    assert.equal(state.order.shippingAmount, "20.00");
    assert.equal(state.shipments.at(-1).courierId, "44");
    assert.equal(state.shipments.at(-1).courierName, "Surface Economy");
    assert.equal(state.shipments.at(-1).quotedAmount, "20.00");
    assert.equal(state.shipments.at(-1).confirmedCourierId, "45");
    assert.equal(state.shipments.at(-1).awbCode, "awb-confirmed-different");
    assert.equal(state.shipments.at(-1).reconciliationRequired, true);
    assert.equal(state.awbInputs[0].courierId, "44");
  }));
});

test("missing saved quote inputs block provider order creation for a paid shipment", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.order.checkoutSnapshot.providerPackageInputs = undefined;
    state.shipments = [{
      id: "paid-package-without-quote-input",
      checkoutOrderId: state.order.id,
      packageIndex: 0,
      shiprocketOrderId: null,
      shiprocketShipmentId: null,
      courierId: "10",
      courierName: "Economy",
      quotedAmount: "20.00",
      status: "quoted",
      updatedAt: new Date(),
    }];

    const result = await getStatus();
    assert.equal(result.body.status, "reconciliation_required");
    assert.equal(state.shipments[0].status, "booking_failed");
    assert.match(state.shipments[0].lastError, /saved Shiprocket quote inputs are unavailable/i);
    assert.equal(state.carrierCreateCalls.length, 0);
    assert.equal(state.awbCalls, 0);
  }));
});

test("Surface-only quote failure stays actionable and does not fall back to Air", async () => {
  await harness(async ({ state, postQuote }) => {
    state.cart.lines.nodes[0].merchandise.product.tags.push("shiprocket-surface-only");
    state.order.quoteHash = "prior-quote";
    state.noSurfaceCourier = true;

    const result = await postQuote({
      cartId: state.order.cartId,
      email: "buyer@example.com",
      phone: "+919876543210",
      deliveryAddress: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
    });

    assert.equal(result.status, 409);
    assert.match(result.body.error, /compatible delivery option is unavailable/i);
    assert.doesNotMatch(result.body.error, /Shiprocket|Surface|Air/i);
    assert.equal(state.quoteInputs.at(-1).mode, "Surface");
    assert.equal(state.shipments.length, 0);
    assert.equal(state.carrierCreateCalls.length, 0);
    assert.equal(state.awbCalls, 0);
  });
});

test("duplicate Cashfree success notifications create only one Shopify order", async () => {
  await harness(async ({ state, sendWebhook, getStatus }) => {
    const event = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: { order: { order_id: state.order.cashfreeOrderId }, payment: { cf_payment_id: "cf-payment-1" } },
    };
    assert.equal((await sendWebhook(event)).status, 200);
    assert.equal((await sendWebhook(event)).status, 200);
    assert.equal(state.shopifySyncAttempts, 1);
    assert.equal(state.order.status, "shopify_synced");
    assert.equal(state.order.paymentStatus, "paid");
    assert.equal(state.order.cartCleanupStatus, "completed");
    assert.deepEqual(state.order.purchasedCartLines, [{
      id: "gid://shopify/CartLine/1",
      quantity: 1,
    }]);
    assert.equal(state.cartCleanupCalls.length, 1);
    assert.equal(state.order.shopifyOrderName, "#1001");
    assert.deepEqual(state.order.checkoutSnapshot, { shopperUserId: "shopper-1" });
    const status = await getStatus();
    assert.equal(status.status, 200);
    assert.equal(status.body.status, "shopify_synced");
  });
});

test("a paid international-destination sandbox checkout matches the quote and syncs its payment reference", async () => {
  await harness(async ({ state, getStatus }) => {
    const result = await getStatus();
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "shopify_synced");
    assert.equal(state.cashfreeReads, 1);
    assert.equal(state.shopifySyncAttempts, 1);
    assert.equal(state.order.paymentReference, "cf-intl-payment-42");
    assert.equal(state.shopifySyncInput.paymentReference, "cf-intl-payment-42");
    assert.equal(state.shopifySyncInput.snapshot.totalAmount, "120.00");
    assert.equal(state.shopifySyncInput.snapshot.shippingCurrencyCode, "INR");
    assert.equal(state.shopifySyncInput.snapshot.cart.cost.totalAmount.amount, "100.00");
    assert.equal(state.shopifySyncInput.snapshot.cart.cost.totalAmount.currencyCode, "INR");
  }, {
    order: {
      status: "payment_pending",
      destinationCountryCode: "US",
      currencyCode: "INR",
      checkoutSnapshot: {
        ...makeOrder().checkoutSnapshot,
        address: {
          ...makeOrder().checkoutSnapshot.address,
          countryCode: "US",
        },
      },
    },
    remoteOrder: {
      order_id: "chenetha_test-order",
      order_amount: 120,
      order_currency: "INR",
      order_status: "PAID",
      cf_order_id: "cf-order-reference",
    },
    paymentReference: "cf-intl-payment-42",
  });
});

test("a paid Cashfree order with a different amount or currency is not synced to Shopify", async (t) => {
  for (const [label, remoteOrder] of [
    ["amount", {
      order_id: "chenetha_test-order",
      order_amount: 121,
      order_currency: "INR",
      order_status: "PAID",
    }],
    ["currency", {
      order_id: "chenetha_test-order",
      order_amount: 120,
      order_currency: "USD",
      order_status: "PAID",
    }],
  ]) {
    await t.test(`rejects a mismatched ${label}`, async () => {
      await harness(async ({ state, getStatus }) => {
        const result = await getStatus();
        assert.equal(result.body.status, "reconciliation_required");
        assert.match(state.order.lastError, /amount or currency does not match/i);
        assert.equal(state.shopifySyncAttempts, 0);
      }, { remoteOrder });
    });
  }
});

test("an expired or failed Cashfree payment never creates a paid Shopify order", async () => {
  await harness(async ({ state, getStatus }) => {
    state.providerStatus = "EXPIRED";
    const result = await getStatus();
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "payment_failed");
    assert.equal(result.body.paymentStatus, "FAILED");
    assert.equal(state.shopifySyncAttempts, 0);
    assert.equal(state.carrierCreateCalls.length, 0);
    assert.equal(state.awbCalls, 0);
  });
});

test("failed and pending payment attempts never create Shiprocket orders or AWBs", async () => {
  for (const [orderStatus, paymentOutcome, expectedStatus] of [
    ["ACTIVE", "USER_DROPPED", "payment_failed"],
    ["ACTIVE", "PENDING", "payment_pending"],
  ]) {
    await harness(async ({ state, getStatus, sendWebhook }) => {
      state.environment = "production";
      state.providerStatus = orderStatus;
      state.paymentOutcome = paymentOutcome;
      state.shipments = [{
        id: "package-before-payment",
        checkoutOrderId: state.order.id,
        packageIndex: 0,
        shiprocketOrderId: null,
        shiprocketShipmentId: null,
        courierId: "10",
        courierName: "Economy",
        quotedAmount: "20.00",
        status: "quoted",
        updatedAt: new Date(),
      }];
      const result = await getStatus();
      assert.equal(result.body.status, expectedStatus);
      assert.equal(state.shopifySyncAttempts, 0);
      assert.equal(state.carrierCreateCalls.length, 0);
      assert.equal(state.awbCalls, 0);
    });
  }
});

test("verified payment creates exactly one Shiprocket order; AWB stays gated", async () => {
  await harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.providerStatus = "PAID";
    state.shipments = [{
      id: "paid-package",
      checkoutOrderId: state.order.id,
      packageIndex: 0,
      shiprocketOrderId: null,
      shiprocketShipmentId: null,
      courierId: "10",
      courierName: "Economy",
      quotedAmount: "20.00",
      status: "quoted",
      updatedAt: new Date(),
    }];
    const result = await getStatus();
    assert.equal(result.body.paymentStatus, "PAID");
    assert.equal(state.shopifySyncAttempts, 1);
    assert.equal(state.carrierCreateCalls.length, 1);
    assert.equal(state.shipments[0].shiprocketOrderId, "sr-paid-1");
    assert.equal(state.shipments[0].shiprocketShipmentId, "sr-shipment-1");
    assert.equal(state.awbCalls, 0);
    assert.equal(state.order.status, "shipment_booking_pending");
    assert.deepEqual(state.order.checkoutSnapshot, { shopperUserId: "shopper-1" });
    await getStatus();
    assert.equal(state.carrierCreateCalls.length, 1);
    assert.equal(state.awbCalls, 0);
  });
});

test("Meta Purchase waits for verified order recording and retries do not duplicate it", async () => {
  const env = {
    pixelId: process.env.META_PIXEL_ID,
    token: process.env.META_CONVERSIONS_API_ACCESS_TOKEN,
    version: process.env.META_GRAPH_API_VERSION,
  };
  const originalFetch = globalThis.fetch;
  let metaRequests = 0;
  try {
    process.env.META_PIXEL_ID = "123456789012345";
    process.env.META_CONVERSIONS_API_ACCESS_TOKEN = "route-test-token";
    process.env.META_GRAPH_API_VERSION = "v27.0";
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      if (url.hostname === "graph.facebook.com") {
        metaRequests += 1;
        const event = JSON.parse(init.body).data[0];
        assert.equal(event.event_name, "Purchase");
        assert.equal(event.event_id, "purchase_chenetha_test-order");
        assert.equal(event.custom_data.currency, "INR");
        assert.equal(event.custom_data.value, 120);
        assert.equal(event.custom_data.num_items, 1);
        assert.equal(event.user_data.client_ip_address, "203.0.113.8");
        assert.doesNotMatch(JSON.stringify(event), /12 Example Road|payment_session_id/i);
        return Response.json({ events_received: 1 });
      }
      return originalFetch(input, init);
    };
    await harness(async ({ state, getStatus, sendWebhook }) => {
      state.order.metaMarketingConsent = true;
      state.order.metaPurchaseStatus = "pending";
      state.order.checkoutSnapshot.metaTracking = {
        clientIpAddress: "203.0.113.8",
        clientUserAgent: "Meta conversion test",
      };
      const result = await getStatus();
      assert.equal(result.status, 200);
      assert.equal(result.body.paymentStatus, "PAID");
      assert.equal(result.body.purchaseTrackingStatus, "sent");
      assert.equal(result.body.purchaseEvent.eventId, `purchase_${state.order.cashfreeOrderId}`);
      assert.equal(state.order.shopifyOrderId, "gid://shopify/Order/100");
      assert.equal(metaRequests, 1);

      await getStatus();
      assert.equal(metaRequests, 1);
      await sendWebhook({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: state.order.cashfreeOrderId }, payment: { cf_payment_id: "cf-payment-1" } },
      });
      await sendWebhook({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: { order: { order_id: state.order.cashfreeOrderId }, payment: { cf_payment_id: "cf-payment-1" } },
      });
      assert.equal(metaRequests, 1);
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of [
      ["META_PIXEL_ID", env.pixelId],
      ["META_CONVERSIONS_API_ACCESS_TOKEN", env.token],
      ["META_GRAPH_API_VERSION", env.version],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("concurrent status checks and Cashfree webhooks claim one recorded Purchase", async () => {
  let releaseMetaRequest;
  let signalMetaRequestStarted;
  const metaRequestGate = new Promise((resolve) => {
    releaseMetaRequest = resolve;
  });
  const metaRequestStarted = new Promise((resolve) => {
    signalMetaRequestStarted = resolve;
  });

  await withMetaDeliveryFetch(async (requests) => {
    await harness(async ({ state, getStatus, sendWebhook }) => {
      Object.assign(state.order, {
        status: "shopify_synced",
        paymentStatus: "paid",
        paidAt: new Date(),
        shopifyOrderId: "gid://shopify/Order/100",
        shopifyOrderName: "#1001",
        metaMarketingConsent: true,
        metaPurchaseStatus: "pending",
      });

      const statusPromise = getStatus();
      const webhookPromise = sendWebhook({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        data: {
          order: { order_id: state.order.cashfreeOrderId },
          payment: { cf_payment_id: "cf-payment-1" },
        },
      });
      try {
        await waitForMetaPurchaseClaimAttempts(state, 2);
        await waitForMetaRequestStarted(metaRequestStarted);
        assert.equal(state.metaPurchaseClaimWinners, 1);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].event.event_name, "Purchase");
        assert.equal(requests[0].event.event_id, "purchase_chenetha_test-order");
      } finally {
        releaseMetaRequest();
        await Promise.allSettled([statusPromise, webhookPromise]);
      }

      const [status, webhook] = await Promise.all([statusPromise, webhookPromise]);
      assert.equal(status.status, 200);
      assert.equal(webhook.status, 200);
      assert.equal(requests.length, 1);
      assert.equal(state.order.metaPurchaseStatus, "sent");
      assert.equal(state.order.metaPurchaseEvent.eventId, "purchase_chenetha_test-order");
    });
  }, {
    beforeResponse: async () => {
      signalMetaRequestStarted();
      await metaRequestGate;
    },
  });
});

test("a stale Meta Purchase processing lease can be reclaimed after a sender crash", async () => {
  await withMetaDeliveryFetch(async (requests) => {
    await harness(async ({ state, getStatus }) => {
      Object.assign(state.order, {
        status: "shopify_synced",
        paymentStatus: "paid",
        paidAt: new Date(),
        shopifyOrderId: "gid://shopify/Order/100",
        shopifyOrderName: "#1001",
        metaMarketingConsent: true,
        metaPurchaseStatus: "processing",
        metaPurchaseUpdatedAt: new Date(Date.now() - 6 * 60_000),
        metaPurchaseEvent: {
          eventId: "purchase_chenetha_test-order",
          value: "120.00",
          currencyCode: "INR",
          contentIds: ["gid://shopify/Product/1"],
          contents: [{ id: "gid://shopify/Product/1", quantity: 1, itemPrice: 120 }],
        },
      });

      const result = await getStatus();

      assert.equal(result.status, 200);
      assert.equal(state.metaPurchaseClaimAttempts, 1);
      assert.equal(state.metaPurchaseClaimWinners, 1);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].event.event_name, "Purchase");
      assert.equal(requests[0].event.event_id, "purchase_chenetha_test-order");
      assert.equal(state.order.metaPurchaseStatus, "sent");
    });
  });
});

test("an existing AWB is reconciled instead of assigning or creating another Shiprocket order", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.providerStatus = "PAID";
    state.shipments = [{
      id: "existing-package",
      checkoutOrderId: state.order.id,
      packageIndex: 0,
      shiprocketOrderId: "1716900471",
      shiprocketShipmentId: "1712529624",
      courierId: "44",
      courierName: "Delhivery Surface 2 Kgs",
      quotedAmount: "116.72",
      status: "quoted",
      awbCode: null,
      trackingUrl: null,
      updatedAt: new Date(),
    }];
    state.shipmentDetails = {
      orderId: "1716900471",
      shipmentId: "1712529624",
      awbCode: "awb-existing",
      courierId: "44",
      courierName: "Delhivery Surface 2 Kgs",
      trackingUrl: "https://shiprocket.co/tracking/awb-existing",
      status: "PENDING",
    };

    await getStatus();
    assert.equal(state.awbCalls, 0);
    assert.equal(state.carrierCreateCalls.length, 0);
    assert.equal(state.shipments[0].shiprocketOrderId, "1716900471");
    assert.equal(state.shipments[0].shiprocketShipmentId, "1712529624");
    assert.equal(state.shipments[0].status, "booked");
    assert.equal(state.shipments[0].awbCode, "awb-existing");
    assert.equal(state.shipments[0].courierId, "44");
    assert.equal(state.shipments[0].courierName, "Delhivery Surface 2 Kgs");
    assert.equal(state.shipments[0].trackingUrl, "https://shiprocket.co/tracking/awb-existing");
  }));
});

test("an inactive failed original is preserved but excluded from booking and completion checks", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.providerStatus = "PAID";
    state.order.status = "shipment_booking_pending";
    state.order.paymentStatus = "paid";
    state.order.shopifyOrderId = "gid://shopify/Order/19012994302172";
    state.shipments = [
      {
        id: "original-failed-package",
        checkoutOrderId: state.order.id,
        packageIndex: 0,
        isActive: false,
        shiprocketOrderId: "original-shiprocket-order",
        shiprocketShipmentId: "original-shipment",
        courierId: "43",
        courierName: "Delhivery Surface",
        quotedAmount: "116.72",
        status: "booking_failed",
        awbCode: null,
        lastError: "Original rejection retained for audit.",
        updatedAt: new Date(),
      },
      {
        id: "active-clone-package",
        checkoutOrderId: state.order.id,
        packageIndex: 1,
        isActive: true,
        shiprocketOrderId: "cloned-shiprocket-order",
        shiprocketShipmentId: "cloned-shipment",
        courierId: "44",
        courierName: "Surface Courier",
        quotedAmount: "116.72",
        status: "booked",
        awbCode: "99887766554433",
        trackingUrl: "https://shiprocket.co/tracking/99887766554433",
        updatedAt: new Date(),
      },
    ];

    const result = await getStatus();
    assert.equal(result.status, 200);
    assert.equal(state.awbCalls, 0);
    assert.equal(state.carrierCreateCalls.length, 0);
    assert.deepEqual(state.shipmentDetailsCalls, []);
    assert.equal(state.shipments[0].status, "booking_failed");
    assert.equal(state.shipments[0].lastError, "Original rejection retained for audit.");
    assert.equal(state.shipments[1].status, "booked");
    assert.equal(state.order.status, "completed");
  }));
});

test("ambiguous AWB responses are reconciled but never blindly retried", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.providerStatus = "PAID";
    state.shipments = [{
      id: "existing-package",
      checkoutOrderId: state.order.id,
      packageIndex: 0,
      shiprocketOrderId: "1716900471",
      shiprocketShipmentId: "1712529624",
      courierId: "44",
      courierName: "Delhivery Surface 2 Kgs",
      quotedAmount: "116.72",
      status: "quoted",
      awbCode: null,
      trackingUrl: null,
      updatedAt: new Date(),
    }];
    state.awbError = true;

    await getStatus();
    assert.equal(state.awbCalls, 1);
    assert.equal(state.shipments[0].status, "booking_pending");
    assert.equal(state.shipments[0].shiprocketOrderId, "1716900471");
    assert.equal(state.shipments[0].shiprocketShipmentId, "1712529624");

    const preflightReads = state.shipmentDetailsCalls.length;
    await getStatus();
    assert.equal(state.awbCalls, 1);
    assert.equal(state.shipmentDetailsCalls.length, preflightReads);
    state.shipments[0].updatedAt = new Date(Date.now() - 61_000);
    state.shipmentDetails = {
      orderId: "1716900471",
      shipmentId: "1712529624",
      awbCode: "awb-after-timeout",
      courierId: "44",
      courierName: "Delhivery Surface 2 Kgs",
      trackingUrl: "https://shiprocket.co/tracking/awb-after-timeout",
      status: "Pickup Scheduled",
    };
    await getStatus();
    assert.equal(state.awbCalls, 1);
    assert.equal(state.shipments[0].status, "pickup_scheduled");
    assert.equal(state.shipments[0].awbCode, "awb-after-timeout");
    assert.equal(state.shipments[0].trackingUrl, "https://shiprocket.co/tracking/awb-after-timeout");
  }));
});

test("a definite provider rejection records booking_failed and does not auto-retry", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.providerStatus = "PAID";
    state.shipments = [{
      id: "existing-package",
      checkoutOrderId: state.order.id,
      packageIndex: 0,
      shiprocketOrderId: "1716900471",
      shiprocketShipmentId: "1712529624",
      courierId: "44",
      courierName: "Delhivery Surface 2 Kgs",
      quotedAmount: "116.72",
      status: "quoted",
      awbCode: null,
      updatedAt: new Date(),
    }];
    state.awbErrorStatus = 422;

    await getStatus();
    assert.equal(state.awbCalls, 1);
    assert.equal(state.shipments[0].status, "booking_failed");
    await getStatus();
    assert.equal(state.awbCalls, 1);
  }));
});

test("an HTTP 200 courier rejection records booking_failed without losing paid order references", async () => {
  await withLiveAwbBooking(() => harness(async ({ state, getStatus }) => {
    state.environment = "production";
    state.providerStatus = "PAID";
    state.awbBodyRejected = true;
    state.shipments = [{
      id: "existing-package", checkoutOrderId: state.order.id, packageIndex: 0,
      shiprocketOrderId: "1716900471", shiprocketShipmentId: "1712529624",
      courierId: "44", courierName: "Delhivery Surface 2 Kgs", quotedAmount: "116.72",
      status: "quoted", awbCode: null, updatedAt: new Date(),
    }];
    await getStatus();
    assert.equal(state.shipments[0].status, "booking_failed");
    assert.match(state.shipments[0].lastError, /Courier rejected assignment/);
    assert.equal(state.order.paymentStatus, "paid");
    assert.equal(state.order.status, "reconciliation_required");
    assert.equal(state.shipments[0].shiprocketOrderId, "1716900471");
    assert.equal(state.shipments[0].shiprocketShipmentId, "1712529624");
    await getStatus();
    assert.equal(state.awbCalls, 1);
    assert.equal(state.carrierCreateCalls.length, 0);
  }));
});

test("an unauthenticated Cashfree webhook cannot change payment state", async () => {
  await harness(async ({ state, sendWebhook }) => {
    state.signatureValid = false;
    const result = await sendWebhook({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: { order: { order_id: state.order.cashfreeOrderId }, payment: { cf_payment_id: "fake-payment" } },
    });
    assert.equal(result.status, 401);
    assert.equal(state.order.status, "payment_pending");
    assert.equal(state.shopifySyncAttempts, 0);
  });
});

test("a failed Shopify synchronization remains recoverable without asking for another payment", async () => {
  await harness(async ({ state, getStatus }) => {
    state.shopifyFailures = 1;
    const first = await getStatus();
    assert.equal(first.body.status, "shopify_sync_pending");
    assert.match(first.body.message, /do not pay again/i);
    assert.equal(state.shopifySyncAttempts, 1);

    state.order.updatedAt = new Date(Date.now() - 61_000);
    const recovered = await getStatus();
    assert.equal(recovered.body.status, "shopify_synced");
    assert.equal(recovered.body.shopifyOrderName, "#1001");
    assert.equal(state.shopifySyncAttempts, 2);
  });
});

test("signed refund notifications stop subsequent payment callbacks from creating an order", async () => {
  await harness(async ({ state, sendWebhook }) => {
    const refund = await sendWebhook({
      type: "REFUND_STATUS_WEBHOOK",
      data: { order: { order_id: state.order.cashfreeOrderId }, refund: { refund_status: "SUCCESS" } },
    });
    assert.equal(refund.status, 200);
    assert.equal(state.order.status, "refunded");
    const paid = await sendWebhook({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: { order: { order_id: state.order.cashfreeOrderId }, payment: { cf_payment_id: "cf-payment-1" } },
    });
    assert.equal(paid.status, 200);
    assert.equal(state.shopifySyncAttempts, 0);
    assert.equal(state.order.status, "refunded");
  });
});

test("payment sessions use the validated quote and return to the same Replit preview origin", async () => {
  await harness(async ({ state, postSession }) => {
    const origin = "https://preview.replit.dev";
    const result = await postSession(
      { quoteId: state.order.id },
      { Origin: origin, Referer: `${origin}/chenetha-storefront/Checkout` },
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.paymentSessionId, "sandbox-session");
    assert.equal(result.body.environment, "sandbox");
    assert.equal(state.cashfreeCreateInput.amount, "120.00");
    assert.deepEqual(state.cashfreeReadinessCheck, { currencyCode: "INR", isInternational: false });
    assert.equal(state.cashfreeCreateInput.isInternational, false);
    const cashfreeExpiryMs = Date.parse(state.cashfreeCreateInput.expiresAt) - Date.now();
    assert.ok(cashfreeExpiryMs > 19 * 60 * 1000 && cashfreeExpiryMs <= 20 * 60 * 1000);
    assert.ok(Date.parse(state.cashfreeCreateInput.expiresAt) <= state.order.quoteExpiresAt.getTime());
    assert.equal(
      state.cashfreeCreateInput.returnUrl,
      `${origin}/chenetha-storefront/Confirmation?cashfree_order_id=${state.order.cashfreeOrderId}`,
    );
    assert.equal(state.order.status, "payment_pending");
  }, {
    order: {
      status: "quote_ready",
      paymentSessionId: null,
    },
  });
});

test("international payment sessions identify their destination when checking Cashfree readiness", async () => {
  await harness(async ({ state, postSession }) => {
    state.order.destinationCountryCode = "US";
    const result = await postSession(
      { quoteId: state.order.id },
      { Origin: "https://preview.replit.dev" },
    );
    assert.equal(result.status, 200);
    assert.deepEqual(state.cashfreeReadinessCheck, { currencyCode: "INR", isInternational: true });
    assert.equal(state.cashfreeCreateInput.isInternational, true);
  }, {
    order: {
      status: "quote_ready",
      paymentSessionId: null,
      destinationCountryCode: "US",
    },
  });
});

test("Cashfree provider errors are logged privately and frontend receives a sanitized message", async () => {
  await harness(async ({ state, postSession }) => {
    state.cashfreeCreateError = {
      message: "Secure payment could not be prepared. Your bag has not been charged. Please try again.",
      details: {
        upstreamStatus: 400,
        providerCode: "request_invalid",
        providerType: "invalid_request_error",
        providerMessage: "The order request was rejected.",
        createOrderRequest: { orderCurrency: "INR", orderAmount: 120 },
      },
    };
    const result = await postSession(
      { quoteId: state.order.id },
      { Origin: "https://preview.replit.dev" },
    );
    assert.equal(result.status, 503);
    assert.match(result.body.error, /Your bag has not been charged/);
    assert.doesNotMatch(result.body.error, /request_invalid|rejected/);
    const providerLog = state.logs.find((entry) => entry.message ===
      "Cashfree Create Order API rejected the checkout request");
    assert.equal(providerLog.fields.cashfreeHttpStatus, 400);
    assert.equal(providerLog.fields.cashfreeErrorCode, "request_invalid");
    assert.equal(providerLog.fields.cashfreeErrorType, "invalid_request_error");
    assert.equal(providerLog.fields.cashfreeErrorMessage, "The order request was rejected.");
    assert.deepEqual(providerLog.fields.createOrderRequest, { orderCurrency: "INR", orderAmount: 120 });
  }, {
    order: {
      status: "quote_ready",
      paymentSessionId: null,
    },
  });
});

test("unconfirmed Cashfree account setup blocks payment with a clear message", async () => {
  await harness(async ({ state, postSession }) => {
    state.cashfreeReadinessError =
      "Live checkout is paused until Cashfree confirms international payments are enabled for this account.";
    const result = await postSession(
      { quoteId: state.order.id },
      { Origin: "https://preview.replit.dev" },
    );
    assert.equal(result.status, 503);
    assert.match(result.body.error, /Cashfree confirms international payments/);
    assert.equal(state.cashfreeCreateInput, null);
  }, {
    order: {
      status: "quote_ready",
      paymentSessionId: null,
    },
  });
});

test("expired quotes cannot create Cashfree payment sessions", async () => {
  await harness(async ({ state, postSession }) => {
    state.order.quoteExpiresAt = new Date(Date.now() - 1_000);
    const result = await postSession(
      { quoteId: state.order.id },
      { Origin: "https://preview.replit.dev" },
    );
    assert.equal(result.status, 409);
    assert.equal(state.cashfreeCreateInput, null);
  }, {
    order: {
      status: "quote_ready",
      paymentSessionId: null,
    },
  });
});

test("merchant delivery list contains only safe fields for eligible consented purchases", async () => {
  await harness(async ({ state, getMetaDeliveries }) => {
    state.orders[0] = makeOrder({
      status: "shopify_synced",
      paymentStatus: "paid",
      shopifyOrderId: "gid://shopify/Order/100",
      shopifyOrderName: "#1001",
      metaMarketingConsent: true,
      metaPurchaseStatus: "failed",
      metaPurchaseUpdatedAt: new Date("2026-12-28T10:00:00.000Z"),
      metaPurchaseEvent: {
        eventId: "purchase_private-event",
        value: "120.00",
        currencyCode: "INR",
        contentIds: ["gid://shopify/Product/1"],
        contents: [{ id: "gid://shopify/Product/1", quantity: 1, itemPrice: 120 }],
      },
    });
    state.order = state.orders[0];
    state.orders.push(makeOrder({
      id: "b1d21f5c-ced7-4e4b-a89c-20b81197a035",
      status: "shopify_synced",
      paymentStatus: "paid",
      shopifyOrderId: "gid://shopify/Order/101",
      shopifyOrderName: "#1002",
      metaMarketingConsent: false,
      metaPurchaseStatus: "failed",
    }));

    const result = await getMetaDeliveries();
    assert.equal(result.status, 200);
    assert.equal(result.body.deliveries.length, 1);
    assert.deepEqual(result.body.deliveries[0], {
      id: state.order.id,
      orderName: "#1001",
      status: "failed",
      createdAt: state.order.createdAt.toISOString(),
      updatedAt: state.order.metaPurchaseUpdatedAt.toISOString(),
    });
    const serialized = JSON.stringify(result.body);
    assert.doesNotMatch(serialized, /buyer@example\.com|9876543210|Asha Rao|purchase_private-event|gid:\/\/shopify\/Order|access_token|120\.00/i);
  });
});

test("Meta Purchase delivery status and retry require merchant authorization", async () => {
  await harness(async ({ getMetaDeliveries, postMetaRetry }) => {
    assert.equal((await getMetaDeliveries({ "x-test-user": "anonymous" })).status, 401);
    assert.equal((await postMetaRetry("f991fda7-d46f-4113-a93a-64020aab037a", { "x-test-user": "anonymous" })).status, 401);
  });
  await harness(async ({ getMetaDeliveries, postMetaRetry }) => {
    assert.equal((await getMetaDeliveries()).status, 403);
    assert.equal((await postMetaRetry("f991fda7-d46f-4113-a93a-64020aab037a")).status, 403);
  }, { merchantAuthorized: false });
});

test("a merchant retry sends only a failed eligible Purchase with its stable event ID", async () => {
  await withMetaDeliveryFetch(async (requests) => {
    await harness(async ({ state, postMetaRetry }) => {
      Object.assign(state.order, {
        status: "shopify_synced",
        paymentStatus: "paid",
        shopifyOrderId: "gid://shopify/Order/100",
        shopifyOrderName: "#1001",
        metaMarketingConsent: true,
        metaPurchaseStatus: "failed",
        metaPurchaseUpdatedAt: new Date("2026-12-27T10:00:00.000Z"),
        metaPurchaseEvent: {
          eventId: "purchase_stable-order-event",
          value: "120.00",
          currencyCode: "INR",
          contentIds: ["gid://shopify/Product/1"],
          contents: [{ id: "gid://shopify/Product/1", quantity: 1, itemPrice: 120 }],
        },
      });

      const result = await postMetaRetry(state.order.id);
      assert.equal(result.status, 200);
      assert.equal(result.body.delivery.status, "sent");
      assert.equal(result.body.delivery.orderName, "#1001");
      assert.equal(requests.length, 1);
      assert.equal(requests[0].event.event_id, "purchase_stable-order-event");
      assert.equal(state.order.metaPurchaseStatus, "sent");
    });
  });
});

test("a failed manual Meta retry keeps failure visible without exposing provider details", async () => {
  await withMetaDeliveryFetch(async (requests) => {
    await harness(async ({ state, postMetaRetry }) => {
      Object.assign(state.order, {
        status: "shopify_synced",
        paymentStatus: "paid",
        shopifyOrderId: "gid://shopify/Order/100",
        metaMarketingConsent: true,
        metaPurchaseStatus: "failed",
        metaPurchaseUpdatedAt: new Date("2026-12-27T10:00:00.000Z"),
        metaPurchaseEvent: {
          eventId: "purchase_retry-order-event",
          value: "120.00",
          currencyCode: "INR",
          contentIds: [],
          contents: [],
        },
      });

      const result = await postMetaRetry(state.order.id);
      assert.equal(result.status, 200);
      assert.equal(result.body.delivery.status, "failed");
      assert.doesNotMatch(JSON.stringify(result.body), /private provider error|token|buyer@example\.com/i);
      assert.equal(requests.length, 1);
      assert.equal(state.order.metaPurchaseStatus, "failed");
    });
  }, { providerFailure: true });
});

test("a merchant cannot manually retry a delivery that is not failed", async () => {
  await harness(async ({ state, postMetaRetry }) => {
    Object.assign(state.order, {
      status: "shopify_synced",
      paymentStatus: "paid",
      shopifyOrderId: "gid://shopify/Order/100",
      metaMarketingConsent: true,
      metaPurchaseStatus: "pending",
    });
    const result = await postMetaRetry(state.order.id);
    assert.equal(result.status, 409);
  });
});
