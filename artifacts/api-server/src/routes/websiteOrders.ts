import { and, desc, eq, exists, ilike, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  GetShopifyAdminWebsiteOrdersQueryParams,
  GetShopifyAdminWebsiteOrdersResponse,
  RefreshShopifyAdminWebsiteOrderShipmentTrackingParams,
  RefreshShopifyAdminWebsiteOrderShipmentTrackingResponse,
  type ShopifyAdminWebsiteOrderShipment,
} from "@workspace/api-zod";
import {
  cashfreeCheckoutOrdersTable,
  checkoutShipmentPackagesTable,
  db,
} from "@workspace/db";
import { requireMerchantAdmin } from "../middlewares/merchantAdminAuth";
import { shopifyAdminRequest } from "../lib/shopifyAdminClient";
import {
  isRefreshableShipmentStatus,
  refreshStoredShipmentTracking,
} from "../lib/shiprocketStoredTracking";
import { shipmentLifecycleLabel } from "../lib/shipmentLifecycle";

type MoneySet = { shopMoney?: { amount?: string | null; currencyCode?: string | null } | null } | null;
type ShopifyOrderLine = {
  id: string;
  title: string;
  variantTitle?: string | null;
  sku?: string | null;
  quantity: number;
  originalUnitPriceSet?: MoneySet;
  discountedTotalSet?: MoneySet;
};
type ShopifyAdminOrder = {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  createdAt?: string | null;
  displayFinancialStatus?: string | null;
  displayFulfillmentStatus?: string | null;
  totalPriceSet?: MoneySet;
  currentTotalPriceSet?: MoneySet;
  customer?: { displayName?: string | null; email?: string | null; phone?: string | null } | null;
  shippingAddress?: {
    name?: string | null;
    phone?: string | null;
    address1?: string | null;
    address2?: string | null;
    city?: string | null;
    province?: string | null;
    provinceCode?: string | null;
    zip?: string | null;
    country?: string | null;
    countryCodeV2?: string | null;
  } | null;
  lineItems?: { nodes: ShopifyOrderLine[] } | null;
  fulfillments?: Array<{
    status?: string | null;
    estimatedDeliveryAt?: string | null;
    trackingInfo?: Array<{ company?: string | null; number?: string | null; url?: string | null }> | null;
  }> | null;
};
type ShopifyOrdersByIds = { nodes: Array<ShopifyAdminOrder | null> };

const router: IRouter = Router();
const WEBSITE_ORDER_QUERY = `#graphql
  query MerchantWebsiteOrders($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Order {
        id
        name
        email
        phone
        createdAt
        displayFinancialStatus
        displayFulfillmentStatus
        totalPriceSet { shopMoney { amount currencyCode } }
        currentTotalPriceSet { shopMoney { amount currencyCode } }
        customer { displayName email phone }
        shippingAddress {
          name phone address1 address2 city province provinceCode zip country countryCodeV2
        }
        lineItems(first: 100) {
          nodes {
            id title variantTitle sku quantity
            originalUnitPriceSet { shopMoney { amount currencyCode } }
            discountedTotalSet { shopMoney { amount currencyCode } }
          }
        }
        fulfillments {
          status estimatedDeliveryAt
          trackingInfo { company number url }
        }
      }
    }
  }
`;

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

function decodeCursor(value: string | undefined): { createdAt: Date; id: string } | null {
  if (!value) return null;
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const separator = decoded.lastIndexOf("|");
    if (separator < 1) return null;
    const dateText = decoded.slice(0, separator);
    const createdAt = new Date(dateText);
    const id = decoded.slice(separator + 1);
    if (
      Number.isNaN(createdAt.getTime())
      || createdAt.toISOString() !== dateText
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
    ) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function moneyValue(set: MoneySet): string | null {
  const amount = set?.shopMoney?.amount;
  return typeof amount === "string" && Number.isFinite(Number(amount)) ? amount : null;
}

function moneyCurrency(set: MoneySet, fallback: string): string {
  const currency = set?.shopMoney?.currencyCode;
  return typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : fallback;
}

function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function snapshotDetails(value: unknown) {
  const snapshot = record(value);
  const address = record(snapshot.address);
  const cart = record(snapshot.cart);
  const lines = record(cart.lines).nodes;
  const lineItems = Array.isArray(lines) ? lines.map((value, index) => {
    const line = record(value);
    const merchandise = record(line.merchandise);
    const product = record(merchandise.product);
    const cost = record(line.cost);
    const totalAmount = record(cost.totalAmount);
    const unitPrice = record(merchandise.price);
    const quantity = Number(line.quantity);
    const amount = text(totalAmount.amount);
    return {
      id: text(line.id) ?? `snapshot-line-${index}`,
      title: text(product.title) ?? text(merchandise.title) ?? "Product",
      variantTitle: text(merchandise.title),
      sku: text(merchandise.sku),
      quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : 1,
      unitPrice: text(unitPrice.amount) ?? "0.00",
      totalPrice: amount ?? "0.00",
      currencyCode: text(totalAmount.currencyCode) ?? text(unitPrice.currencyCode) ?? "INR",
    };
  }) : [];
  return {
    email: text(snapshot.email),
    phone: text(snapshot.phone),
    address: {
      name: text(address.recipient),
      phone: null,
      address1: text(address.street),
      address2: text(address.address2),
      city: text(address.city),
      province: text(address.state),
      provinceCode: null,
      zip: text(address.pin),
      country: text(address.countryName),
      countryCode: text(address.countryCode),
    },
    lineItems,
  };
}

function mapOrder(row: typeof cashfreeCheckoutOrdersTable.$inferSelect, order: ShopifyAdminOrder | null, shipments: Array<typeof checkoutShipmentPackagesTable.$inferSelect>) {
  const fallback = snapshotDetails(row.checkoutSnapshot);
  const shippingAddress = order?.shippingAddress;
  const totalSet = order?.currentTotalPriceSet ?? order?.totalPriceSet;
  const currencyCode = moneyCurrency(totalSet ?? null, row.currencyCode);
  const lineItems = order?.lineItems?.nodes.map((line) => {
    const unitPrice = moneyValue(line.originalUnitPriceSet ?? null) ?? "0.00";
    const totalPrice = moneyValue(line.discountedTotalSet ?? null) ??
      (Number(unitPrice) * Math.max(1, line.quantity)).toFixed(2);
    return {
      id: line.id,
      title: line.title,
      variantTitle: line.variantTitle ?? null,
      sku: line.sku ?? null,
      quantity: Math.max(1, line.quantity),
      unitPrice,
      totalPrice,
      currencyCode: moneyCurrency(line.originalUnitPriceSet ?? null, currencyCode),
    };
  }) ?? fallback.lineItems;
  const orderId = order?.id ?? row.shopifyOrderId;
  const packageTrackingNumbers = new Set<string>();
  const mappedShipments: ShopifyAdminWebsiteOrderShipment[] = shipments.map((shipment) => {
    if (shipment.awbCode) packageTrackingNumbers.add(shipment.awbCode);
    const events = Array.isArray(shipment.trackingEvents)
      ? shipment.trackingEvents.map((event) => ({
          occurredAt: validDate(event.occurredAt),
          status: event.status,
          description: event.description,
          location: event.location,
        }))
      : [];
    return {
      id: shipment.id,
      isActive: shipment.isActive,
      status: shipment.trackingStatus || shipment.status.replaceAll("_", " "),
      shipmentStatus: shipment.status,
      awbCode: shipment.awbCode,
      courierName: shipment.confirmedCourierName ?? shipment.courierName,
      trackingUrl: safeHttpsUrl(shipment.trackingUrl),
      estimatedDeliveryAt: shipment.estimatedDeliveryAt,
      quotedCourierId: shipment.courierId ?? null,
      quotedCourierName: shipment.courierName ?? null,
      quotedAmount: shipment.quotedAmount ?? null,
      quoteCurrencyCode: shipment.quoteInputs?.currencyCode ?? row.currencyCode,
      confirmedCourierId: shipment.confirmedCourierId ?? null,
      confirmedCourierName: shipment.confirmedCourierName ?? null,
      reconciliationRequired: shipment.reconciliationRequired === true ||
        ["booking_failed", "failed"].includes(shipment.status) ||
        (shipment.status === "booking_pending" && row.status === "reconciliation_required"),
      reconciliationMessage: shipment.reconciliationMessage ?? shipment.lastError ??
        (shipment.status === "booking_pending" && row.status === "reconciliation_required"
          ? row.lastError
          : null),
      shopifyTrackingSyncStatus: (shipment.shopifyTrackingSyncStatus ?? "not_started") as
        ShopifyAdminWebsiteOrderShipment["shopifyTrackingSyncStatus"],
      shopifyTrackingSyncError: shipment.shopifyTrackingSyncError ?? null,
      events,
    };
  });
  for (const fulfillment of order?.fulfillments ?? []) {
    for (const tracking of fulfillment.trackingInfo ?? []) {
      if (!tracking.number || packageTrackingNumbers.has(tracking.number)) continue;
      mappedShipments.push({
        id: `shopify-${tracking.number}`,
        isActive: true,
        status: fulfillment.status ?? "Tracking information available",
        shipmentStatus: null,
        awbCode: tracking.number,
        courierName: tracking.company ?? null,
        trackingUrl: safeHttpsUrl(tracking.url),
        estimatedDeliveryAt: validDate(fulfillment.estimatedDeliveryAt),
        quotedCourierId: null,
        quotedCourierName: null,
        quotedAmount: null,
        quoteCurrencyCode: null,
        confirmedCourierId: null,
        confirmedCourierName: tracking.company ?? null,
        reconciliationRequired: false,
        reconciliationMessage: null,
        shopifyTrackingSyncStatus: "not_started",
        shopifyTrackingSyncError: null,
        events: [],
      });
    }
  }
  return {
    id: row.id,
    orderName: order?.name ?? row.shopifyOrderName,
    shopifyOrderId: orderId,
    createdAt: validDate(order?.createdAt) ?? row.createdAt,
    paidAt: row.paidAt,
    checkoutStatus: row.status,
    paymentStatus: row.paymentStatus,
    financialStatus: order?.displayFinancialStatus ?? row.paymentStatus.toUpperCase(),
    fulfillmentStatus: order?.displayFulfillmentStatus ?? null,
    customer: {
      name: text(shippingAddress?.name) ?? text(order?.customer?.displayName) ?? fallback.address.name,
      email: text(order?.email) ?? text(order?.customer?.email) ?? fallback.email,
      phone: text(order?.phone) ?? text(shippingAddress?.phone) ?? text(order?.customer?.phone) ?? fallback.phone,
    },
    address: {
      name: text(shippingAddress?.name) ?? fallback.address.name,
      phone: text(shippingAddress?.phone) ?? text(order?.phone) ?? fallback.phone,
      address1: text(shippingAddress?.address1) ?? fallback.address.address1,
      address2: text(shippingAddress?.address2) ?? fallback.address.address2,
      city: text(shippingAddress?.city) ?? fallback.address.city,
      province: text(shippingAddress?.province) ?? fallback.address.province,
      provinceCode: text(shippingAddress?.provinceCode) ?? fallback.address.provinceCode,
      zip: text(shippingAddress?.zip) ?? fallback.address.zip,
      country: text(shippingAddress?.country) ?? fallback.address.country,
      countryCode: text(shippingAddress?.countryCodeV2) ?? fallback.address.countryCode,
    },
    lineItems,
    itemSubtotal: row.itemSubtotal,
    discountAmount: row.discountAmount,
    shippingAmount: row.shippingAmount,
    totalAmount: row.totalAmount,
    currencyCode: row.currencyCode,
    shipments: mappedShipments,
  };
}

router.use("/shopify/admin/orders", requireMerchantAdmin);

router.get("/shopify/admin/orders", async (req, res): Promise<void> => {
  const parsed = GetShopifyAdminWebsiteOrdersQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Order page settings are invalid." });
    return;
  }
  const { limit = 50, cursor: rawCursor } = parsed.data;
  const search = parsed.data.search?.trim();
  const cursor = decodeCursor(rawCursor);
  if (rawCursor && !cursor) {
    res.status(400).json({ error: "The order list cursor is invalid. Refresh the page and try again." });
    return;
  }

  try {
    const orderFilter = or(
      isNotNull(cashfreeCheckoutOrdersTable.shopifyOrderId),
      eq(cashfreeCheckoutOrdersTable.paymentStatus, "paid"),
      eq(cashfreeCheckoutOrdersTable.paymentStatus, "refund_pending"),
      eq(cashfreeCheckoutOrdersTable.paymentStatus, "refunded"),
      eq(cashfreeCheckoutOrdersTable.paymentStatus, "reconciliation_required"),
    );
    const searchFilter = search
      ? (() => {
          const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
          return or(
            ilike(cashfreeCheckoutOrdersTable.shopifyOrderName, pattern),
            sql`${cashfreeCheckoutOrdersTable.checkoutSnapshot}->>'email' ILIKE ${pattern}`,
            sql`${cashfreeCheckoutOrdersTable.checkoutSnapshot}->>'phone' ILIKE ${pattern}`,
            sql`${cashfreeCheckoutOrdersTable.checkoutSnapshot}->'address'->>'recipient' ILIKE ${pattern}`,
            exists(
              db.select({ id: checkoutShipmentPackagesTable.id })
                .from(checkoutShipmentPackagesTable)
                .where(and(
                  eq(checkoutShipmentPackagesTable.checkoutOrderId, cashfreeCheckoutOrdersTable.id),
                  ilike(checkoutShipmentPackagesTable.awbCode, pattern),
                )),
            ),
          );
        })()
      : null;
    const conditions = [
      orderFilter,
      ...(searchFilter ? [searchFilter] : []),
      ...(cursor ? [or(
        lt(cashfreeCheckoutOrdersTable.createdAt, cursor.createdAt),
        and(
          eq(cashfreeCheckoutOrdersTable.createdAt, cursor.createdAt),
          lt(cashfreeCheckoutOrdersTable.id, cursor.id),
        ),
      )!] : []),
    ];
    const rows = await db.select()
      .from(cashfreeCheckoutOrdersTable)
      .where(and(...conditions))
      .orderBy(desc(cashfreeCheckoutOrdersTable.createdAt), desc(cashfreeCheckoutOrdersTable.id))
      .limit(limit + 1);
    const hasNextPage = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const checkoutIds = pageRows.map((row) => row.id);
    const shopifyIds = pageRows
      .map((row) => row.shopifyOrderId)
      .filter((id): id is string => Boolean(id));
    const [shipments, shopifyOrders] = await Promise.all([
      checkoutIds.length
        ? db.select().from(checkoutShipmentPackagesTable)
            .where(inArray(checkoutShipmentPackagesTable.checkoutOrderId, checkoutIds))
        : Promise.resolve([]),
      shopifyIds.length
        ? shopifyAdminRequest<ShopifyOrdersByIds>(WEBSITE_ORDER_QUERY, { ids: shopifyIds })
        : Promise.resolve({ nodes: [] }),
    ]);
    const orderById = new Map(shopifyOrders.nodes.filter((order): order is ShopifyAdminOrder => Boolean(order)).map((order) => [order.id, order]));
    const shipmentsByCheckout = new Map<string, typeof shipments>();
    for (const shipment of shipments) {
      const existing = shipmentsByCheckout.get(shipment.checkoutOrderId) ?? [];
      existing.push(shipment);
      shipmentsByCheckout.set(shipment.checkoutOrderId, existing);
    }
    const orders = pageRows.map((row) => mapOrder(
      row,
      row.shopifyOrderId ? orderById.get(row.shopifyOrderId) ?? null : null,
      shipmentsByCheckout.get(row.id) ?? [],
    ));
    res.json(GetShopifyAdminWebsiteOrdersResponse.parse({
      orders,
      nextCursor: hasNextPage && pageRows.length
        ? encodeCursor(pageRows.at(-1)!.createdAt, pageRows.at(-1)!.id)
        : null,
    }));
  } catch (error) {
    req.log.error({
      errorName: error instanceof Error ? error.name : "UnknownError",
    }, "Merchant website orders could not be loaded");
    res.status(502).json({ error: "Website orders could not be loaded. Please try again." });
  }
});

router.post(
  "/shopify/admin/orders/:orderId/shipments/:shipmentId/tracking/refresh",
  async (req, res): Promise<void> => {
    const parsed = RefreshShopifyAdminWebsiteOrderShipmentTrackingParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: "The order or shipment reference is invalid." });
      return;
    }

    try {
      const [checkout] = await db.select()
        .from(cashfreeCheckoutOrdersTable)
        .where(eq(cashfreeCheckoutOrdersTable.id, parsed.data.orderId))
        .limit(1);
      const [shipment] = await db.select()
        .from(checkoutShipmentPackagesTable)
        .where(and(
          eq(checkoutShipmentPackagesTable.id, parsed.data.shipmentId),
          eq(checkoutShipmentPackagesTable.checkoutOrderId, parsed.data.orderId),
        ))
        .limit(1);
      if (!checkout || !shipment) {
        res.status(404).json({ error: "This shipment could not be found for the order." });
        return;
      }
      if (
        shipment.isActive !== true ||
        !shipment.awbCode ||
        !isRefreshableShipmentStatus(shipment.status)
      ) {
        res.status(409).json({ error: "Only an active, booked shipment can be refreshed." });
        return;
      }

      const tracking = await refreshStoredShipmentTracking(shipment.id, shipment.awbCode);
      if (!tracking) {
        res.status(409).json({ error: "This shipment is no longer eligible for a tracking refresh." });
        return;
      }

      const [latestShipment] = await db.select()
        .from(checkoutShipmentPackagesTable)
        .where(eq(checkoutShipmentPackagesTable.id, shipment.id))
        .limit(1);
      const savedShipment = latestShipment ?? shipment;
      res.setHeader("Cache-Control", "no-store");
      res.json(RefreshShopifyAdminWebsiteOrderShipmentTrackingResponse.parse({
        id: shipment.id,
        isActive: true,
        status: shipmentLifecycleLabel(tracking.shipmentStatus),
        shipmentStatus: tracking.shipmentStatus,
        awbCode: tracking.awbCode,
        courierName: savedShipment.confirmedCourierName ?? tracking.courierName,
        trackingUrl: tracking.trackingUrl,
        estimatedDeliveryAt: tracking.estimatedDeliveryAt,
        quotedCourierId: savedShipment.courierId ?? null,
        quotedCourierName: savedShipment.courierName ?? null,
        quotedAmount: savedShipment.quotedAmount ?? null,
        quoteCurrencyCode: savedShipment.quoteInputs?.currencyCode ?? checkout.currencyCode,
        confirmedCourierId: savedShipment.confirmedCourierId ?? null,
        confirmedCourierName: savedShipment.confirmedCourierName ?? null,
        reconciliationRequired: savedShipment.reconciliationRequired === true ||
          ["booking_failed", "failed"].includes(savedShipment.status) ||
          (savedShipment.status === "booking_pending" && checkout.status === "reconciliation_required"),
        reconciliationMessage: savedShipment.reconciliationMessage ?? savedShipment.lastError ??
          (savedShipment.status === "booking_pending" && checkout.status === "reconciliation_required"
            ? checkout.lastError
            : null),
        shopifyTrackingSyncStatus: (savedShipment.shopifyTrackingSyncStatus ?? "not_started") as
          ShopifyAdminWebsiteOrderShipment["shopifyTrackingSyncStatus"],
        shopifyTrackingSyncError: savedShipment.shopifyTrackingSyncError ?? null,
        events: tracking.events.map((event) => ({
          occurredAt: event.occurredAt,
          status: event.status,
          description: event.description,
          location: event.location,
        })),
      }));
    } catch (error) {
      req.log.warn({
        shipmentPackageId: parsed.data.shipmentId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }, "Merchant shipment tracking refresh failed");
      res.status(502).json({ error: "Carrier tracking could not be refreshed. Try again shortly." });
    }
  },
);

export default router;
