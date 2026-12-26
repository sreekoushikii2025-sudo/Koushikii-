import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMetaPurchaseServerEvent,
  createMetaPurchaseEventData,
  metaPurchaseEventId,
  sendMetaPurchaseEvent,
} from "../src/lib/metaConversions.ts";

test("creates a stable Purchase event with line quantities and server-verified totals", () => {
  const event = createMetaPurchaseEventData({
    orderId: "chenetha_order-123",
    value: "1250.00",
    currencyCode: "INR",
    lines: [
      { productId: "gid://shopify/Product/1", quantity: 2, totalAmount: "1000.00" },
      { productId: "gid://shopify/Product/2", quantity: 1, totalAmount: "250.00" },
    ],
  });

  assert.equal(event.eventId, "purchase_chenetha_order-123");
  assert.equal(metaPurchaseEventId("chenetha_order-123"), event.eventId);
  assert.equal(event.value, "1250.00");
  assert.deepEqual(event.contentIds, ["gid://shopify/Product/1", "gid://shopify/Product/2"]);
  assert.deepEqual(event.contents, [
    { id: "gid://shopify/Product/1", quantity: 2, itemPrice: 500 },
    { id: "gid://shopify/Product/2", quantity: 1, itemPrice: 250 },
  ]);
});

test("server Purchase event hashes consented contact details and excludes delivery and payment fields", () => {
  const eventData = createMetaPurchaseEventData({
    orderId: "chenetha_order-456",
    value: "120.00",
    currencyCode: "INR",
    lines: [{ productId: "gid://shopify/Product/4", quantity: 1, totalAmount: "100.00" }],
  });
  const payload = buildMetaPurchaseServerEvent({
    event: eventData,
    snapshot: {
      marketingConsent: true,
      email: " Buyer@Example.com ",
      phone: "+91 98765 43210",
      address: { street: "Not for Meta" },
      metaTracking: {
        clientIpAddress: "203.0.113.8",
        clientUserAgent: "Test browser",
        fbp: "fb.1.1700000000.123",
      },
    },
    eventTime: new Date("2026-12-26T10:00:00.000Z"),
  });

  assert.equal(payload.event_name, "Purchase");
  assert.equal(payload.event_id, eventData.eventId);
  assert.equal(payload.action_source, "website");
  assert.equal(payload.event_source_url, "https://koushikii.com/Confirmation");
  assert.equal(payload.custom_data.value, 120);
  assert.equal(payload.custom_data.currency, "INR");
  assert.equal(payload.custom_data.num_items, 1);
  assert.equal(payload.user_data.client_ip_address, "203.0.113.8");
  assert.equal(payload.user_data.fbp, "fb.1.1700000000.123");
  assert.doesNotMatch(JSON.stringify(payload), /Not for Meta|payment_session|card_number/i);
  assert.notEqual(payload.user_data.em[0], "buyer@example.com");
  assert.notEqual(payload.user_data.ph[0], "919876543210");
  assert.throws(() => buildMetaPurchaseServerEvent({
    event: eventData,
    snapshot: { marketingConsent: false },
    eventTime: new Date(),
  }), /consent/i);
});

test("posts a Purchase to the configured Pixel using the stable event ID", async () => {
  const originalEnv = {
    pixel: process.env.META_PIXEL_ID,
    token: process.env.META_CONVERSIONS_API_ACCESS_TOKEN,
    version: process.env.META_GRAPH_API_VERSION,
    testCode: process.env.META_TEST_EVENT_CODE,
  };
  const originalFetch = globalThis.fetch;
  let request;
  try {
    process.env.META_PIXEL_ID = "123456789012345";
    process.env.META_CONVERSIONS_API_ACCESS_TOKEN = "test-token";
    process.env.META_GRAPH_API_VERSION = "v27.0";
    process.env.META_TEST_EVENT_CODE = "TEST123";
    globalThis.fetch = async (url, init) => {
      request = { url: new URL(url), init };
      return Response.json({ events_received: 1 });
    };
    const eventData = createMetaPurchaseEventData({
      orderId: "chenetha_order-789",
      value: "20.00",
      currencyCode: "INR",
      lines: [{ productId: "gid://shopify/Product/9", quantity: 1, totalAmount: "20.00" }],
    });
    const event = buildMetaPurchaseServerEvent({
      event: eventData,
      snapshot: { marketingConsent: true, email: "buyer@example.com" },
      eventTime: new Date(),
    });
    await sendMetaPurchaseEvent(event);

    assert.equal(request.url.pathname, "/v27.0/123456789012345/events");
    assert.equal(request.url.searchParams.get("access_token"), "test-token");
    assert.equal(JSON.parse(request.init.body).data[0].event_id, "purchase_chenetha_order-789");
    assert.equal(JSON.parse(request.init.body).test_event_code, "TEST123");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of [
      ["META_PIXEL_ID", originalEnv.pixel],
      ["META_CONVERSIONS_API_ACCESS_TOKEN", originalEnv.token],
      ["META_GRAPH_API_VERSION", originalEnv.version],
      ["META_TEST_EVENT_CODE", originalEnv.testCode],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
