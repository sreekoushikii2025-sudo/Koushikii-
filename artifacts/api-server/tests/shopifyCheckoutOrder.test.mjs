import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const compiled = await build({
  entryPoints: [new URL("../src/lib/shopifyCheckoutOrder.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  plugins: [{
    name: "shopify-checkout-order-boundaries",
    setup(builder) {
      builder.onResolve({ filter: /shopifyAdminClient$/ }, () => ({
        path: "shopify-admin",
        namespace: "test",
      }));
      builder.onResolve({ filter: /shopifyStorefrontClient$/ }, () => ({
        path: "shopify-storefront",
        namespace: "test",
      }));
      builder.onResolve({ filter: /cashfreeClient$/ }, () => ({
        path: "cashfree",
        namespace: "test",
      }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({
        contents: {
          "shopify-admin": [
            "export class ShopifyAdminError extends Error {}",
            "export async function shopifyAdminRequest(query, variables) { return globalThis.__checkoutTest.adminRequest(query, variables); }",
            "export function assertNoUserErrors(errors) { if (errors?.[0]?.message) throw new Error(errors[0].message); }",
          ].join("\n"),
          "shopify-storefront": "export const getShopifyStorefrontDomain = async () => globalThis.__checkoutTest.storefrontDomain ?? 'gtnbsw-x3.myshopify.com';",
          cashfree: "export const getCashfreeEnvironment = () => globalThis.__checkoutTest.environment;",
        }[path],
      }));
    },
  }],
});

function loadModule(state) {
  globalThis.__checkoutTest = state;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports;
}

function savedOrder(overrides = {}) {
  return {
    id: "gid://shopify/Order/999",
    name: "#1001",
    test: true,
    currencyCode: "INR",
    totalPriceSet: { shopMoney: { amount: "120.00", currencyCode: "INR" } },
    totalShippingPriceSet: { shopMoney: { amount: "20.00", currencyCode: "INR" } },
    totalTaxSet: { shopMoney: { amount: "0.00", currencyCode: "INR" } },
    taxLines: [],
    lineItems: {
      nodes: [{
        quantity: 2,
        variant: { id: "gid://shopify/ProductVariant/55" },
        originalUnitPriceSet: { shopMoney: { amount: "50.00", currencyCode: "INR" } },
        taxLines: [],
      }],
    },
    shippingLines: {
      nodes: [{
        title: "Shiprocket · Economy",
        source: "Shiprocket",
        code: "SHIPROCKET_QUOTE",
        originalPriceSet: { shopMoney: { amount: "20.00", currencyCode: "INR" } },
      }],
    },
    transactions: [{
      kind: "SALE",
      status: "SUCCESS",
      gateway: "Cashfree",
      authorizationCode: "cf_payment_123",
      test: true,
      amountSet: { shopMoney: { amount: "120.00", currencyCode: "INR" } },
    }],
    ...overrides,
  };
}

function fixtureState(overrides = {}) {
  const state = {
    environment: "sandbox",
    domain: "gtnbsw-x3.myshopify.com",
    storefrontDomain: "gtnbsw-x3.myshopify.com",
    scopes: ["read_orders", "write_orders"],
    existing: null,
    savedOrder: savedOrder(),
    calls: [],
    adminRequest: async (query, variables) => {
      state.calls.push({ query, variables });
      if (query.includes("CashfreeCheckoutCapabilities")) {
        return {
          shop: { myshopifyDomain: state.domain },
          currentAppInstallation: { accessScopes: state.scopes.map((handle) => ({ handle })) },
        };
      }
      if (query.includes("FindCashfreeOrder")) {
        return { orders: { nodes: state.existing ? [state.existing] : [] } };
      }
      if (query.includes("ReadCashfreeTestOrderPayment")) {
        return { order: state.savedOrder };
      }
      if (query.includes("CreateCashfreePaidOrder")) {
        state.createdOrderInput = variables.order;
        state.createdOptions = variables.options;
        return {
          orderCreate: {
            order: { id: "gid://shopify/Order/999", name: "#1001" },
            userErrors: [],
          },
        };
      }
      throw new Error(`Unexpected Shopify operation: ${query}`);
    },
    ...overrides,
  };
  return state;
}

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

function orderInput(overrides = {}) {
  return {
    orderId: "chenetha_test-123",
    paymentReference: "cf_payment_123",
    snapshot: {
      cart: {
        id: "gid://shopify/Cart/cart-1",
        totalQuantity: 2,
        cost: {
          subtotalAmount: { amount: "100.00", currencyCode: "INR" },
          totalAmount: { amount: "100.00", currencyCode: "INR" },
          totalTaxAmount: { amount: "0.00", currencyCode: "INR" },
        },
        lines: {
          nodes: [{
            id: "gid://shopify/CartLine/line-1",
            quantity: 2,
            cost: {
              subtotalAmount: { amount: "100.00", currencyCode: "INR" },
              totalAmount: { amount: "100.00", currencyCode: "INR" },
            },
            merchandise: {
              id: "gid://shopify/ProductVariant/55",
              title: "Blue",
              sku: "SAREE-55",
              availableForSale: true,
              product: { title: "Handwoven saree" },
            },
          }],
        },
      },
      email: "buyer@example.com",
      phone: "+919876543210",
      address: {
        recipient: "Asha Rao",
        street: "12 Example Road",
        city: "Hyderabad",
        state: "Telangana",
        pin: "500008",
        countryCode: "IN",
      },
      shippingAmount: "20.00",
      shippingCurrencyCode: "INR",
      courierName: "Economy",
      totalAmount: "120.00",
      taxAmount: "0.00",
      itemSubtotal: "100.00",
      discountAmount: "0.00",
    },
    ...overrides,
  };
}

test("verifies the Railway store and both order scopes before synchronizing", async () => {
  const state = fixtureState({ scopes: ["read_orders"] });
  const { assertShopifyCheckoutCapabilities } = loadModule(state);
  await assert.rejects(assertShopifyCheckoutCapabilities(), /write_orders/);
  assert.equal(state.calls.length, 1);
});

test("creates an idempotent Shopify test order with the external payment reference", async () => {
  const state = fixtureState();
  const { createOrFindShopifyPaidOrder } = loadModule(state);
  const result = await createOrFindShopifyPaidOrder(orderInput());
  assert.equal(result.name, "#1001");
  assert.equal(state.createdOrderInput.sourceIdentifier, "chenetha_test-123");
  assert.equal(state.createdOrderInput.test, true);
  assert.equal(state.createdOrderInput.currency, "INR");
  assert.equal(state.createdOrderInput.presentmentCurrency, "INR");
  assert.equal(state.createdOrderInput.transactions[0].test, true);
  assert.equal(state.createdOrderInput.transactions[0].authorizationCode, "cf_payment_123");
  assert.deepEqual(state.createdOrderInput.transactions[0].amountSet.shopMoney, {
    amount: "120.00",
    currencyCode: "INR",
  });
  assert.deepEqual(state.createdOrderInput.transactions[0].receiptJson, {
    cashfree_order_id: "chenetha_test-123",
    cashfree_payment_reference: "cf_payment_123",
  });
  assert.equal(state.createdOrderInput.customAttributes[0].value, "chenetha_test-123");
  assert.equal(state.createdOrderInput.customAttributes[1].value, "cf_payment_123");
  assert.equal(state.createdOrderInput.lineItems.length, 2);
  assert.equal(state.createdOrderInput.lineItems[0].priceSet.shopMoney.amount, "50.00");
  assert.equal(state.createdOrderInput.lineItems[0].taxable, false);
  assert.equal(state.createdOrderInput.taxesIncluded, false);
  assert.equal(state.createdOrderInput.taxLines, undefined);
  assert.match(state.createdOrderInput.note, /Catalog prices are final; checkout adds shipping only/);
  assert.match(state.calls.find((call) => call.query.includes("ReadCashfreeTestOrderPayment")).query, /totalShippingPriceSet/);
  assert.match(state.calls.find((call) => call.query.includes("ReadCashfreeTestOrderPayment")).query, /originalUnitPriceSet/);
  assert.match(state.calls.find((call) => call.query.includes("ReadCashfreeTestOrderPayment")).query, /shippingLines/);
  assert.match(state.calls.find((call) => call.query.includes("ReadCashfreeTestOrderPayment")).query, /taxLines/);
  assert.equal(state.createdOptions.inventoryBehaviour, "BYPASS");
  assert.equal(
    state.calls.some((call) =>
      call.query.includes("ReadCashfreeTestOrderPayment") &&
      call.variables.id === "gid://shopify/Order/999"
    ),
    true,
  );

  state.existing = { id: "gid://shopify/Order/999", name: "#1001" };
  state.calls.length = 0;
  const recovered = await createOrFindShopifyPaidOrder(orderInput());
  assert.equal(recovered.id, "gid://shopify/Order/999");
  assert.equal(state.calls.some((call) => call.query.includes("CreateCashfreePaidOrder")), false);
});

test("saves the selected courier ID, name, amount, and currency in Shopify metadata", async () => {
  const state = fixtureState();
  const input = orderInput();
  input.snapshot.shippingQuotes = [{
    courierId: "44",
    courierName: "Surface Economy",
    amount: "20.00",
    currencyCode: "INR",
    quoteInputs: null,
  }];
  const { createOrFindShopifyPaidOrder } = loadModule(state);

  await createOrFindShopifyPaidOrder(input);

  const quote = state.createdOrderInput.customAttributes.find((item) =>
    item.key === "Website courier quote 1",
  );
  assert.deepEqual(JSON.parse(quote.value), {
    courierId: "44",
    courierName: "Surface Economy",
    amount: "20.00",
    currencyCode: "INR",
  });
  assert.match(state.createdOrderInput.note, /Surface Economy \(44\).*20\.00 INR/);
});

test("recovers an existing sandbox order when database amounts have trailing zero decimals", async () => {
  const state = fixtureState({
    existing: { id: "gid://shopify/Order/999", name: "#1001" },
  });
  const input = orderInput();
  input.snapshot.totalAmount = "120.0000";
  input.snapshot.shippingAmount = "20.0000";
  const { createOrFindShopifyPaidOrder } = loadModule(state);

  const recovered = await createOrFindShopifyPaidOrder(input);

  assert.equal(recovered.id, "gid://shopify/Order/999");
  assert.equal(state.calls.some((call) => call.query.includes("CreateCashfreePaidOrder")), false);
  assert.equal(state.calls.some((call) => call.query.includes("ReadCashfreeTestOrderPayment")), true);
});

test("syncs final item prices when Shopify omits its cart tax total", async () => {
  const state = fixtureState();
  const input = orderInput();
  input.snapshot.cart.cost.totalTaxAmount = null;
  const { createOrFindShopifyPaidOrder } = loadModule(state);

  const result = await createOrFindShopifyPaidOrder(input);

  assert.equal(result.name, "#1001");
  assert.equal(state.createdOrderInput.transactions[0].amountSet.shopMoney.amount, "120.00");
  assert.equal(state.createdOrderInput.lineItems[0].taxable, false);
  assert.equal(state.createdOrderInput.taxLines, undefined);
});

test("paid order creation and reconciliation preserve an order-level coupon", async () => {
  const state = fixtureState();
  const input = orderInput();
  // Shopify keeps the 10% order discount separate from the unchanged line cost.
  input.snapshot.cart.lines.nodes[0].cost.subtotalAmount.amount = "111.10";
  input.snapshot.cart.lines.nodes[0].cost.totalAmount.amount = "111.10";
  input.snapshot.cart.discountAllocations = [{
    discountedAmount: { amount: "11.10", currencyCode: "INR" },
    targetType: "LINE_ITEM",
  }];
  const { createOrFindShopifyPaidOrder } = loadModule(state);
  const result = await createOrFindShopifyPaidOrder(input);
  assert.equal(result.name, "#1001");
  assert.deepEqual(
    state.createdOrderInput.lineItems.map((line) => line.priceSet.shopMoney.amount),
    ["50.00", "50.00"],
  );
  assert.equal(state.createdOrderInput.transactions[0].amountSet.shopMoney.amount, "120.00");
});

test("rejects sandbox orders when Shopify did not retain the quoted payment details", async () => {
  const mismatches = [
    ["amount", (transaction) => {
      transaction.amountSet.shopMoney.amount = "121.00";
    }],
    ["currency", (transaction) => {
      transaction.amountSet.shopMoney.currencyCode = "USD";
    }],
    ["payment reference", (transaction) => {
      transaction.authorizationCode = "cf_payment_other";
    }],
  ];

  for (const [label, alterTransaction] of mismatches) {
    const savedOrderFixture = savedOrder();
    alterTransaction(savedOrderFixture.transactions[0]);
    const state = fixtureState({
      existing: { id: "gid://shopify/Order/999", name: "#1001" },
      savedOrder: savedOrderFixture,
    });
    const { createOrFindShopifyPaidOrder } = loadModule(state);
    await assert.rejects(
      createOrFindShopifyPaidOrder(orderInput()),
      /did not retain the quoted item, shipping, tax, total, and Cashfree payment details/,
      label,
    );
    assert.equal(state.calls.some((call) => call.query.includes("CreateCashfreePaidOrder")), false);
  }
});

test("retries a created sandbox order by reading it back without creating a duplicate", async () => {
  const state = fixtureState({
    savedOrder: savedOrder({
      transactions: [{
        kind: "SALE",
        status: "SUCCESS",
        gateway: "Cashfree",
        authorizationCode: "cf_payment_123",
        test: true,
        amountSet: { shopMoney: { amount: "121.00", currencyCode: "INR" } },
      }],
    }),
  });
  const { createOrFindShopifyPaidOrder } = loadModule(state);

  await assert.rejects(
    createOrFindShopifyPaidOrder(orderInput()),
    /did not retain the quoted item, shipping, tax, total, and Cashfree payment details/,
  );
  assert.equal(state.calls.filter((call) => call.query.includes("CreateCashfreePaidOrder")).length, 1);

  state.existing = { id: "gid://shopify/Order/999", name: "#1001" };
  state.savedOrder.transactions[0].amountSet.shopMoney.amount = "120.00";
  state.calls.length = 0;
  const recovered = await createOrFindShopifyPaidOrder(orderInput());

  assert.equal(recovered.id, "gid://shopify/Order/999");
  assert.equal(state.calls.some((call) => call.query.includes("CreateCashfreePaidOrder")), false);
  assert.equal(state.calls.some((call) => call.query.includes("ReadCashfreeTestOrderPayment")), true);
});

test("rejects sandbox orders when Shopify saved incorrect item, shipping, tax, or total values", async (t) => {
  const mismatches = [
    ["final item price", (order) => {
      order.lineItems.nodes[0].originalUnitPriceSet.shopMoney.amount = "51.00";
    }],
    ["separate tax line", (order) => {
      order.taxLines.push({ priceSet: { shopMoney: { amount: "1.00", currencyCode: "INR" } } });
    }],
    ["shipping quote", (order) => {
      order.shippingLines.nodes[0].originalPriceSet.shopMoney.amount = "21.00";
    }],
    ["order tax total", (order) => {
      order.totalTaxSet.shopMoney.amount = "1.00";
    }],
    ["order total", (order) => {
      order.totalPriceSet.shopMoney.amount = "121.00";
    }],
  ];

  for (const [label, alterOrder] of mismatches) {
    await t.test(`rejects a mismatched ${label}`, async () => {
      const savedOrderFixture = savedOrder();
      alterOrder(savedOrderFixture);
      const state = fixtureState({
        existing: { id: "gid://shopify/Order/999", name: "#1001" },
        savedOrder: savedOrderFixture,
      });
      const { createOrFindShopifyPaidOrder } = loadModule(state);

      await assert.rejects(
        createOrFindShopifyPaidOrder(orderInput()),
        /did not retain the quoted item, shipping, tax, total, and Cashfree payment details/,
      );
      assert.equal(state.calls.some((call) => call.query.includes("CreateCashfreePaidOrder")), false);
    });
  }
});

test("refuses to synchronize against a different Shopify store outside preview", async () => {
  await withEnvironment({
    NODE_ENV: "production",
    SHOPIFY_DEV_STORE_PREVIEW: "true",
    CASHFREE_ENVIRONMENT: "sandbox",
    CHECKOUT_LIVE_ENABLED: "false",
    SHOPIFY_CONNECTION_MODE: "replit",
  }, async () => {
    const state = fixtureState({ domain: "dev-store.myshopify.com" });
    const { assertShopifyCheckoutCapabilities } = loadModule(state);
    await assert.rejects(
      assertShopifyCheckoutCapabilities(),
      /do not target the same approved store/,
    );
  });
});

test("allows the matching Replit dev Shopify store only in Cashfree sandbox preview", async () => {
  await withEnvironment({
    NODE_ENV: "development",
    SHOPIFY_DEV_STORE_PREVIEW: "true",
    CASHFREE_ENVIRONMENT: "sandbox",
    CHECKOUT_LIVE_ENABLED: "false",
    SHOPIFY_CONNECTION_MODE: "replit",
  }, async () => {
    const state = fixtureState({
      domain: "dev-store.myshopify.com",
      storefrontDomain: "dev-store.myshopify.com",
    });
    const { assertShopifyCheckoutCapabilities } = loadModule(state);
    await assertShopifyCheckoutCapabilities();
    assert.equal(state.calls.length, 1);
  });
});

test("rejects mismatched dev Storefront and Admin connectors", async () => {
  await withEnvironment({
    NODE_ENV: "development",
    SHOPIFY_DEV_STORE_PREVIEW: "true",
    CASHFREE_ENVIRONMENT: "sandbox",
    CHECKOUT_LIVE_ENABLED: "false",
    SHOPIFY_CONNECTION_MODE: "replit",
  }, async () => {
    const state = fixtureState({
      domain: "admin-dev-store.myshopify.com",
      storefrontDomain: "storefront-dev-store.myshopify.com",
    });
    const { assertShopifyCheckoutCapabilities } = loadModule(state);
    await assert.rejects(
      assertShopifyCheckoutCapabilities(),
      /do not target the same approved store/,
    );
  });
});

test("production order records are not marked as Shopify test orders", async () => {
  const state = fixtureState({ environment: "production" });
  const { createOrFindShopifyPaidOrder } = loadModule(state);
  await createOrFindShopifyPaidOrder(orderInput());
  assert.equal(state.createdOrderInput.test, false);
  assert.equal(state.createdOrderInput.transactions[0].test, false);
  assert.equal(state.createdOptions.inventoryBehaviour, "DECREMENT_IGNORING_POLICY");
  assert.equal(state.calls.some((call) => call.query.includes("ReadCashfreeTestOrderPayment")), false);
});
