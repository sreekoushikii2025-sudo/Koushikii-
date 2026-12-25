import { createHash } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import {
  cashfreeCheckoutOrdersTable,
  checkoutShipmentPackagesTable,
  db,
} from "@workspace/db";
import { shopifyAdminRequest, assertNoUserErrors } from "./shopifyAdminClient";

const CHECKOUT_SHOP = "gtnbsw-x3.myshopify.com";
const RETRY_AFTER_MS = 60_000;
const ORDER_TRACKING_QUERY = `#graphql
  query ReadWebsiteOrderTrackingState($id: ID!) {
    order(id: $id) {
      id
      customAttributes { key value }
      fulfillments {
        id
        trackingInfo { number company url }
      }
    }
  }
`;
const FULFILLMENT_ORDERS_QUERY = `#graphql
  query ReadWebsiteFulfillmentOrders($id: ID!) {
    order(id: $id) {
      id
      fulfillmentOrders(first: 100) {
        nodes {
          id
          status
          lineItems(first: 100) {
            nodes { id sku remainingQuantity }
          }
        }
        pageInfo { hasNextPage }
      }
    }
  }
`;
const FULFILLMENT_SCOPES_QUERY = `#graphql
  query WebsiteFulfillmentCapabilities {
    shop { myshopifyDomain }
    currentAppInstallation { accessScopes { handle } }
  }
`;
const TRACKING_STORE_QUERY = `#graphql
  query WebsiteOrderTrackingStore {
    shop { myshopifyDomain }
  }
`;
const ORDER_UPDATE_MUTATION = `#graphql
  mutation UpdateWebsiteOrderTrackingAttributes($input: OrderInput!) {
    orderUpdate(input: $input) {
      order { id }
      userErrors { field message }
    }
  }
`;
const FULFILLMENT_TRACKING_UPDATE_MUTATION = `#graphql
  mutation UpdateWebsiteFulfillmentTracking(
    $fulfillmentId: ID!
    $trackingInfoInput: FulfillmentTrackingInput!
    $notifyCustomer: Boolean
  ) {
    fulfillmentTrackingInfoUpdate(
      fulfillmentId: $fulfillmentId
      trackingInfoInput: $trackingInfoInput
      notifyCustomer: $notifyCustomer
    ) {
      fulfillment { id }
      userErrors { field message }
    }
  }
`;
const FULFILLMENT_CREATE_MUTATION = `#graphql
  mutation CreateWebsiteFulfillment($fulfillment: FulfillmentInput!, $message: String) {
    fulfillmentCreate(fulfillment: $fulfillment, message: $message) {
      fulfillment { id status trackingInfo { number company url } }
      userErrors { field message }
    }
  }
`;

type ShipmentRow = typeof checkoutShipmentPackagesTable.$inferSelect;
type TrackingOrderState = {
  order: {
    id: string;
    customAttributes: Array<{ key: string; value: string }>;
    fulfillments: Array<{
      id: string;
      trackingInfo: Array<{ number: string | null; company: string | null; url: string | null }>;
    }>;
  } | null;
};
type FulfillmentOrderState = {
  order: {
    id: string;
    fulfillmentOrders: {
      nodes: Array<{
        id: string;
        status: string;
        lineItems: {
          nodes: Array<{ id: string; sku: string | null; remainingQuantity: number }>;
        };
      }>;
      pageInfo: { hasNextPage: boolean };
    };
  } | null;
};

export type ShopifyTrackingSyncResult = {
  status: "not_started" | "processing" | "synced" | "failed";
  error: string | null;
};

function knownSyncStatus(value: string | null | undefined): ShopifyTrackingSyncResult["status"] {
  return value === "processing" || value === "synced" || value === "failed"
    ? value
    : "not_started";
}

function trackingFingerprint(shipment: ShipmentRow): string {
  const payload = JSON.stringify({
    awbCode: shipment.awbCode,
    courierId: shipment.confirmedCourierId ?? shipment.courierId,
    courierName: shipment.confirmedCourierName ?? shipment.courierName,
    trackingUrl: shipment.trackingUrl,
    shipmentStatus: shipment.status,
    trackingStatus: shipment.trackingStatus,
    trackingEvents: shipment.trackingEvents,
    quoteInputs: shipment.quoteInputs,
  });
  return createHash("sha256").update(payload).digest("hex");
}

function safeTrackingUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function trackingAttributes(shipment: ShipmentRow): Array<{ key: string; value: string }> {
  const index = shipment.packageIndex + 1;
  const quote = {
    courierId: shipment.courierId,
    courierName: shipment.courierName,
    amount: shipment.quotedAmount,
    currencyCode: shipment.quoteInputs?.currencyCode ?? "INR",
  };
  const tracking = {
    awbCode: shipment.awbCode,
    courierName: shipment.confirmedCourierName ?? shipment.courierName,
    trackingUrl: safeTrackingUrl(shipment.trackingUrl),
    shipmentStatus: shipment.trackingStatus ?? shipment.status,
  };
  return [
    { key: `Website courier quote ${index}`, value: JSON.stringify(quote) },
    { key: `Website parcel tracking ${index}`, value: JSON.stringify(tracking) },
  ];
}

function trackingInput(shipment: ShipmentRow) {
  const courierName = shipment.confirmedCourierName ?? shipment.courierName;
  const trackingUrl = safeTrackingUrl(shipment.trackingUrl);
  return {
    number: shipment.awbCode!,
    company: courierName,
    ...(trackingUrl ? { url: trackingUrl } : {}),
  };
}

function shouldCreateFulfillment(shipment: ShipmentRow): boolean {
  return ["picked_up", "in_transit", "out_for_delivery", "delivered", "returned"]
    .includes(shipment.status);
}

async function assertFulfillmentScopes(): Promise<void> {
  const data = await shopifyAdminRequest<{
    shop: { myshopifyDomain: string };
    currentAppInstallation: { accessScopes: Array<{ handle: string }> };
  }>(FULFILLMENT_SCOPES_QUERY);
  if (data.shop?.myshopifyDomain?.toLowerCase() !== CHECKOUT_SHOP) {
    throw new Error(`Shopify fulfillment sync is paused because the connected store is not ${CHECKOUT_SHOP}.`);
  }
  const scopes = new Set(data.currentAppInstallation?.accessScopes?.map(({ handle }) => handle) ?? []);
  const missing = [
    "read_merchant_managed_fulfillment_orders",
    "write_merchant_managed_fulfillment_orders",
  ]
    .filter((scope) => !scopes.has(scope));
  if (missing.length) {
    throw new Error(`Shopify fulfillment sync requires ${missing.join(" and ")} access scopes.`);
  }
}

async function assertTrackingStore(): Promise<void> {
  const data = await shopifyAdminRequest<{ shop: { myshopifyDomain: string } }>(
    TRACKING_STORE_QUERY,
  );
  if (data.shop?.myshopifyDomain?.toLowerCase() !== CHECKOUT_SHOP) {
    throw new Error(`Shopify tracking sync is paused because the connected store is not ${CHECKOUT_SHOP}.`);
  }
}

async function updateOrderTrackingAttributes(
  orderId: string,
  shipment: ShipmentRow,
  current: TrackingOrderState["order"],
): Promise<void> {
  const desired = trackingAttributes(shipment);
  const attributes = new Map((current?.customAttributes ?? []).map(({ key, value }) => [key, value]));
  let changed = false;
  for (const attribute of desired) {
    if (attributes.get(attribute.key) !== attribute.value) {
      attributes.set(attribute.key, attribute.value);
      changed = true;
    }
  }
  if (!changed) return;
  const result = await shopifyAdminRequest<{
    orderUpdate: { userErrors: Array<{ field: string[] | null; message: string }> };
  }>(ORDER_UPDATE_MUTATION, {
    input: {
      id: orderId,
      customAttributes: [...attributes].map(([key, value]) => ({ key, value })),
    },
  });
  assertNoUserErrors(result.orderUpdate.userErrors);
}

function buildFulfillmentLines(
  shipment: ShipmentRow,
  orders: FulfillmentOrderState["order"],
): Array<{ fulfillmentOrderId: string; fulfillmentOrderLineItems: Array<{ id: string; quantity: number }> }> {
  const savedItems = shipment.quoteInputs?.items ?? [];
  if (!savedItems.length) {
    throw new Error("The saved parcel item list is unavailable; Shopify fulfillment needs merchant review.");
  }
  const required = new Map<string, number>();
  for (const item of savedItems) {
    if (!item.sku || !Number.isInteger(item.units) || item.units < 1) {
      throw new Error("The saved parcel item list is incomplete; Shopify fulfillment needs merchant review.");
    }
    required.set(item.sku, (required.get(item.sku) ?? 0) + item.units);
  }
  const allocations = new Map<string, Array<{ id: string; quantity: number }>>();
  for (const item of required.keys()) allocations.set(item, []);

  for (const fulfillmentOrder of orders?.fulfillmentOrders.nodes ?? []) {
    if (!["OPEN", "IN_PROGRESS"].includes(fulfillmentOrder.status)) continue;
    for (const line of fulfillmentOrder.lineItems.nodes) {
      if (!line.sku || line.remainingQuantity < 1 || !required.has(line.sku)) continue;
      const remaining = required.get(line.sku)!;
      const quantity = Math.min(remaining, line.remainingQuantity);
      if (quantity < 1) continue;
      allocations.get(line.sku)!.push({ id: line.id, quantity });
      required.set(line.sku, remaining - quantity);
    }
  }
  if ([...required.values()].some((quantity) => quantity > 0)) {
    throw new Error("Shopify has no matching open fulfillment quantities for this parcel; merchant review is required.");
  }
  const result = new Map<string, Array<{ id: string; quantity: number }>>();
  for (const fulfillmentOrder of orders?.fulfillmentOrders.nodes ?? []) {
    for (const [sku, lines] of allocations) {
      const allocated = lines.filter((line) =>
        fulfillmentOrder.lineItems.nodes.some((item) => item.id === line.id),
      );
      if (!allocated.length) continue;
      const current = result.get(fulfillmentOrder.id) ?? [];
      current.push(...allocated);
      result.set(fulfillmentOrder.id, current);
    }
  }
  return [...result].map(([fulfillmentOrderId, fulfillmentOrderLineItems]) => ({
    fulfillmentOrderId,
    fulfillmentOrderLineItems,
  }));
}

async function syncFulfillmentIfNeeded(
  orderId: string,
  shipment: ShipmentRow,
  current: TrackingOrderState["order"],
): Promise<void> {
  const matchingFulfillment = current?.fulfillments.find((fulfillment) =>
    fulfillment.trackingInfo.some((tracking) => tracking.number === shipment.awbCode),
  );
  const trackingInfoInput = trackingInput(shipment);
  if (matchingFulfillment) {
    const existing = matchingFulfillment.trackingInfo.find((tracking) =>
      tracking.number === shipment.awbCode,
    );
    if (
      existing &&
      (existing.company !== trackingInfoInput.company || existing.url !== (trackingInfoInput.url ?? null))
    ) {
      await assertFulfillmentScopes();
      const updated = await shopifyAdminRequest<{
        fulfillmentTrackingInfoUpdate: { userErrors: Array<{ field: string[] | null; message: string }> };
      }>(FULFILLMENT_TRACKING_UPDATE_MUTATION, {
        fulfillmentId: matchingFulfillment.id,
        trackingInfoInput,
        notifyCustomer: false,
      });
      assertNoUserErrors(updated.fulfillmentTrackingInfoUpdate.userErrors);
    }
    return;
  }
  if (!shouldCreateFulfillment(shipment)) return;

  await assertFulfillmentScopes();
  const fulfillmentOrders = await shopifyAdminRequest<FulfillmentOrderState>(
    FULFILLMENT_ORDERS_QUERY,
    { id: orderId },
  );
  if (!fulfillmentOrders.order || fulfillmentOrders.order.fulfillmentOrders.pageInfo.hasNextPage) {
    throw new Error("Shopify fulfillment orders could not be completely reconciled.");
  }
  const lineItemsByFulfillmentOrder = buildFulfillmentLines(shipment, fulfillmentOrders.order);
  const created = await shopifyAdminRequest<{
    fulfillmentCreate: {
      fulfillment: { id: string } | null;
      userErrors: Array<{ field: string[] | null; message: string }>;
    };
  }>(FULFILLMENT_CREATE_MUTATION, {
    fulfillment: {
      lineItemsByFulfillmentOrder,
      trackingInfo: trackingInfoInput,
      notifyCustomer: false,
    },
    message: "Carrier handoff confirmed from website shipment tracking.",
  });
  assertNoUserErrors(created.fulfillmentCreate.userErrors);
  if (!created.fulfillmentCreate.fulfillment) {
    throw new Error("Shopify did not confirm the fulfillment record.");
  }
}

async function syncShopifyTracking(shipment: ShipmentRow, orderId: string): Promise<void> {
  if (!shipment.awbCode) return;
  await assertTrackingStore();
  const data = await shopifyAdminRequest<TrackingOrderState>(ORDER_TRACKING_QUERY, { id: orderId });
  if (!data.order || data.order.id !== orderId) {
    throw new Error("The Shopify order could not be read for tracking synchronization.");
  }
  await updateOrderTrackingAttributes(orderId, shipment, data.order);
  await syncFulfillmentIfNeeded(orderId, shipment, data.order);
}

export async function syncShopifyShipmentTracking(
  shipmentPackageId: string,
): Promise<ShopifyTrackingSyncResult> {
  const [shipment] = await db.select()
    .from(checkoutShipmentPackagesTable)
    .where(eq(checkoutShipmentPackagesTable.id, shipmentPackageId))
    .limit(1);
  if (!shipment?.awbCode) {
    return { status: knownSyncStatus(shipment?.shopifyTrackingSyncStatus), error: null };
  }
  const [checkout] = await db.select()
    .from(cashfreeCheckoutOrdersTable)
    .where(eq(cashfreeCheckoutOrdersTable.id, shipment.checkoutOrderId))
    .limit(1);
  if (
    !checkout?.shopifyOrderId ||
    checkout.paymentStatus !== "paid" ||
    ["refund_pending", "refunded"].includes(checkout.status)
  ) {
    return {
      status: knownSyncStatus(shipment.shopifyTrackingSyncStatus),
      error: shipment.shopifyTrackingSyncError,
    };
  }

  const fingerprint = trackingFingerprint(shipment);
  if (shipment.shopifyTrackingSyncStatus === "synced" && shipment.shopifyTrackingFingerprint === fingerprint) {
    return { status: "synced", error: null };
  }
  const retryAfter = new Date(Date.now() - RETRY_AFTER_MS);
  if (
    shipment.shopifyTrackingSyncStatus === "processing" &&
    shipment.updatedAt > retryAfter
  ) {
    return { status: "processing", error: null };
  }
  const [claimed] = await db.update(checkoutShipmentPackagesTable)
    .set({
      shopifyTrackingSyncStatus: "processing",
      shopifyTrackingSyncError: null,
      updatedAt: new Date(),
    })
    .where(and(
      eq(checkoutShipmentPackagesTable.id, shipment.id),
      eq(checkoutShipmentPackagesTable.shopifyTrackingSyncStatus, shipment.shopifyTrackingSyncStatus),
      eq(checkoutShipmentPackagesTable.updatedAt, shipment.updatedAt),
      ...(shipment.shopifyTrackingSyncStatus === "processing"
        ? [lt(checkoutShipmentPackagesTable.updatedAt, retryAfter)]
        : []),
    ))
    .returning();
  if (!claimed) {
    const [latest] = await db.select()
      .from(checkoutShipmentPackagesTable)
      .where(eq(checkoutShipmentPackagesTable.id, shipment.id))
      .limit(1);
    return {
      status: knownSyncStatus(latest?.shopifyTrackingSyncStatus),
      error: latest?.shopifyTrackingSyncError ?? null,
    };
  }

  try {
    await syncShopifyTracking(claimed, checkout.shopifyOrderId);
    await db.update(checkoutShipmentPackagesTable)
      .set({
        shopifyTrackingSyncStatus: "synced",
        shopifyTrackingSyncedAt: new Date(),
        shopifyTrackingFingerprint: fingerprint,
        shopifyTrackingSyncError: null,
        updatedAt: new Date(),
      })
      .where(eq(checkoutShipmentPackagesTable.id, shipment.id));
    return { status: "synced", error: null };
  } catch (error) {
    const message = (error instanceof Error ? error.message : "Shopify tracking sync failed.")
      .replace(/[\r\n\t]+/g, " ")
      .slice(0, 400);
    await db.update(checkoutShipmentPackagesTable)
      .set({
        shopifyTrackingSyncStatus: "failed",
        shopifyTrackingSyncError: message,
        updatedAt: new Date(),
      })
      .where(eq(checkoutShipmentPackagesTable.id, shipment.id));
    return { status: "failed", error: message };
  }
}
