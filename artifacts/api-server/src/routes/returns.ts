import { createHash, randomInt, randomUUID } from "node:crypto";
import { clerkClient, getAuth } from "@clerk/express";
import {
  and,
  desc,
  eq,
  inArray,
  notInArray,
  sql,
} from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  CreateShopifyAdminReturnRefundBody,
  CreateShopifyOrderReturnBody,
  CreateShopifyOrderReturnParams,
  CreateShopifyOrderReturnResponse,
  CreateShopifyAdminReturnShipmentBody,
  CreateShopifyAdminReturnShipmentParams,
  CreateShopifyAdminReturnShipmentResponse,
  CreateShopifyAdminReturnRefundParams,
  CreateShopifyAdminReturnRefundResponse,
  DecideShopifyAdminReturnBody,
  DecideShopifyAdminReturnParams,
  DecideShopifyAdminReturnResponse,
  GetShopifyAdminReturnParams,
  GetShopifyAdminReturnResponse,
  GetShopifyAdminReturnsQueryParams,
  GetShopifyAdminReturnsResponse,
  GetShopifyOrderReturnsParams,
  GetShopifyOrderReturnsResponse,
  RefreshShopifyAdminReturnRefundParams,
  RefreshShopifyAdminReturnRefundResponse,
  UpdateShopifyAdminReturnChecklistBody,
  UpdateShopifyAdminReturnChecklistParams,
  UpdateShopifyAdminReturnChecklistResponse,
  UpdateShopifyAdminReturnEvidenceBody,
  UpdateShopifyAdminReturnEvidenceParams,
  UpdateShopifyAdminReturnEvidenceResponse,
} from "@workspace/api-zod";
import {
  cashfreeCheckoutOrdersTable,
  checkoutShipmentPackagesTable,
  db,
  returnChecklistTable,
  returnEvidenceTable,
  returnInspectionsTable,
  returnRefundsTable,
  returnRequestItemsTable,
  returnRequestsTable,
  returnShipmentsTable,
  returnTimelineTable,
  storefrontReturnSettingsTable,
  type ReturnRequestStatus,
} from "@workspace/db";
import { requireMerchantAdmin } from "../middlewares/merchantAdminAuth";
import { claimSearchPattern, decodeClaimCursor, encodeClaimCursor } from "../lib/returnClaimsPagination";
import {
  CashfreeError,
  createCashfreeRefund,
  getCashfreeOrder,
  getCashfreePaymentReference,
  getCashfreeRefund,
  getCashfreeRefunds,
} from "../lib/cashfreeClient";
import { getConfiguredParcel, ShiprocketError, createShiprocketReturnOrder, bookShiprocketPackage, requestShiprocketPickup, findShiprocketOrdersByReference, getShiprocketShipmentDetails, getShiprocketTracking } from "../lib/shiprocketClient";
import { shipmentLifecycleFromTracking } from "../lib/shipmentLifecycle";
import { shopifyAdminRequest } from "../lib/shopifyAdminClient";
import { logger } from "../lib/logger";
import { reconcileReturnRefund } from "../lib/returnRefunds";
import { canInitiateReturnRefund, checklistTransition, remainingRefundBalance, refundMinorUnits } from "../lib/returnPolicy";

const router: IRouter = Router();
const claimChecklistKeys = [
  "evidence_received",
  "warehouse_received",
  "inspection_passed",
  "inspection_failed",
  "customer_notified",
  "close_return",
] as const;

type ShopifyLine = {
  id: string;
  title: string;
  variantTitle?: string | null;
  sku?: string | null;
  quantity: number;
  originalUnitPriceSet?: { shopMoney?: { amount?: string; currencyCode?: string } } | null;
  discountedTotalSet?: { shopMoney?: { amount?: string; currencyCode?: string } } | null;
  image?: { url?: string | null } | null;
  product?: {
    customProductIdMetafield?: { value?: string | null } | null;
  } | null;
  variant?: {
    inventoryItem?: {
      measurement?: {
        weight?: { value?: number; unit?: string } | null;
      } | null;
    } | null;
  } | null;
};

type ShopifyOrder = {
  id: string;
  name: string;
  email?: string | null;
  createdAt: string;
  displayFinancialStatus?: string | null;
  currentTotalPriceSet?: { shopMoney?: { amount?: string; currencyCode?: string } } | null;
  totalPriceSet?: { shopMoney?: { amount?: string; currencyCode?: string } } | null;
  lineItems: { nodes: ShopifyLine[] };
};

type CheckoutSnapshot = {
  email?: string;
  phone?: string;
  address?: {
    recipient?: string;
    street?: string;
    address2?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    countryCode?: string;
    countryName?: string;
  };
};

type ReturnEvidenceView = {
  id: string;
  evidenceType: string;
  status: string;
  receivedVia: string | null;
  note: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
};

const ORDER_FOR_RETURN_QUERY = `#graphql
  query ShopifyOrderForDamageClaim($id: ID!) {
    node(id: $id) {
      ... on Order {
        id
        name
        email
        createdAt
        displayFinancialStatus
        currentTotalPriceSet { shopMoney { amount currencyCode } }
        totalPriceSet { shopMoney { amount currencyCode } }
        lineItems(first: 100) {
          nodes {
            id
            title
            variantTitle
            sku
            quantity
            product {
              customProductIdMetafield: metafield(namespace: "chenetha", key: "custom_product_id") { value }
            }
            originalUnitPriceSet { shopMoney { amount currencyCode } }
            discountedTotalSet { shopMoney { amount currencyCode } }
            image { url }
            variant {
              inventoryItem {
                measurement { weight { value unit } }
              }
            }
          }
        }
      }
    }
  }
`;

function noStore(res: Response) {
  res.setHeader("Cache-Control", "no-store");
}

function userIdForRequest(req: Request, res: Response): string | null {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Sign in to view or manage a damage claim." });
    return null;
  }
  return userId;
}

function shopifyIdFromOrderRef(orderRef: string): string | null {
  try {
    const id = Buffer.from(orderRef, "base64url").toString("utf8");
    return /^gid:\/\/shopify\/Order\/\d+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function orderRefFromShopifyId(orderId: string): string {
  return Buffer.from(orderId, "utf8").toString("base64url");
}

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function cleanText(value: unknown, maxLength = 1000): string {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength)
    : "";
}

function dateIso(value: Date | null | undefined): string | null {
  return value && !Number.isNaN(value.getTime()) ? value.toISOString() : null;
}

function weightKgFromLine(line: ShopifyLine): number | null {
  const weight = line.variant?.inventoryItem?.measurement?.weight;
  if (!weight || !Number.isFinite(Number(weight.value)) || Number(weight.value) <= 0) return null;
  const value = Number(weight.value);
  const factors: Record<string, number> = {
    GRAMS: 0.001,
    KILOGRAMS: 1,
    OUNCES: 0.028349523125,
    POUNDS: 0.45359237,
  };
  const kg = value * (factors[weight.unit ?? ""] ?? 0);
  return kg > 0 && Number.isFinite(kg) ? kg : null;
}

function deliveredEventDate(events: unknown): Date | null {
  if (!Array.isArray(events)) return null;
  const dates = events.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const event = raw as Record<string, unknown>;
    const status = typeof event.status === "string" ? event.status.toLowerCase() : "";
    const statusCode = typeof event.statusCode === "string" ? event.statusCode : "";
    if (statusCode !== "7" && !/\b(delivered|delivery completed)\b/.test(status)) return [];
    const occurredAt = typeof event.occurredAt === "string" ? new Date(event.occurredAt) : null;
    return occurredAt && !Number.isNaN(occurredAt.getTime()) ? [occurredAt] : [];
  });
  return dates.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
}

async function getOwnedShopifyOrder(orderRef: string, emails: Set<string>): Promise<ShopifyOrder | null> {
  const shopifyOrderId = shopifyIdFromOrderRef(orderRef);
  if (!shopifyOrderId) return null;
  const result = await shopifyAdminRequest<{ node: ShopifyOrder | null }>(
    ORDER_FOR_RETURN_QUERY,
    { id: shopifyOrderId },
  );
  const order = result.node;
  return order?.email && emails.has(order.email.trim().toLowerCase()) ? order : null;
}

async function verifiedEmails(userId: string): Promise<Set<string>> {
  const user = await clerkClient.users.getUser(userId);
  return new Set(user.emailAddresses
    .filter((address) => address.verification?.status === "verified")
    .map((address) => address.emailAddress.trim().toLowerCase())
    .filter(Boolean));
}

function requestCode(id: string): string {
  return `RET-${id.slice(0, 8).toUpperCase()}`;
}

function publicShipment(row: typeof returnShipmentsTable.$inferSelect | undefined) {
  if (!row) return null;
  return {
    status: row.status,
    trackingStatus: row.trackingStatus ?? null,
    awbCode: row.awbCode ?? null,
    courierName: row.courierName ?? null,
    trackingUrl: isSafeHttpsUrl(row.trackingUrl) ? row.trackingUrl : null,
    manifestUrl: null,
    estimatedDeliveryAt: dateIso(row.estimatedDeliveryAt),
    events: row.trackingEvents ?? [],
    lastError: null,
  };
}

function claimItem(row: typeof returnRequestItemsTable.$inferSelect) {
  return {
    shopifyLineItemId: row.shopifyLineItemId,
    title: row.title,
    variantTitle: row.variantTitle ?? null,
    sku: row.sku ?? null,
    quantity: row.quantity,
    currencyCode: row.currencyCode,
    imageUrl: isSafeHttpsUrl(row.imageUrl) ? row.imageUrl : null,
  };
}

async function getShopperClaimView(requestId: string) {
  const [claim] = await db.select().from(returnRequestsTable)
    .where(eq(returnRequestsTable.id, requestId)).limit(1);
  if (!claim) return null;
  const [items, evidence, shipment, refunds, timeline] = await Promise.all([
    db.select().from(returnRequestItemsTable)
      .where(eq(returnRequestItemsTable.requestId, requestId)),
    db.select().from(returnEvidenceTable)
      .where(eq(returnEvidenceTable.requestId, requestId))
      .orderBy(desc(returnEvidenceTable.createdAt)),
    db.select().from(returnShipmentsTable)
      .where(eq(returnShipmentsTable.requestId, requestId)).limit(1),
    db.select().from(returnRefundsTable)
      .where(eq(returnRefundsTable.requestId, requestId))
      .orderBy(desc(returnRefundsTable.createdAt)),
    db.select().from(returnTimelineTable)
      .where(eq(returnTimelineTable.requestId, requestId))
      .orderBy(desc(returnTimelineTable.createdAt)),
  ]);
  const evidenceStatus = evidence.find((entry) => entry.status === "received")?.status ?? "awaiting";
  return {
    id: claim.id,
    requestCode: requestCode(claim.id),
    orderRef: claim.orderRef,
    shopifyOrderName: claim.shopifyOrderName,
    reason: claim.reason,
    details: claim.details,
    status: claim.status,
    createdAt: claim.createdAt.toISOString(),
    deliveryConfirmedAt: claim.deliveryConfirmedAt.toISOString(),
    evidenceDueAt: claim.evidenceDueAt.toISOString(),
    evidenceStatus,
    items: items.map(claimItem),
    shipment: publicShipment(shipment[0]),
    refunds: refunds.map((refund) => ({
      amount: refund.amount,
      currencyCode: refund.currencyCode,
      status: refund.status,
      createdAt: refund.createdAt.toISOString(),
    })),
    timeline: timeline.filter((event) => event.action !== "internal_note").map((event) => ({
      action: event.action,
      message: event.message,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

async function getAdminClaimView(requestId: string) {
  const [claim] = await db.select().from(returnRequestsTable)
    .where(eq(returnRequestsTable.id, requestId)).limit(1);
  if (!claim) return null;
  const [items, evidence, checklist, shipment, refunds, inspection, timeline, payments] = await Promise.all([
    db.select().from(returnRequestItemsTable)
      .where(eq(returnRequestItemsTable.requestId, requestId)),
    db.select().from(returnEvidenceTable)
      .where(eq(returnEvidenceTable.requestId, requestId))
      .orderBy(desc(returnEvidenceTable.createdAt)),
    db.select().from(returnChecklistTable)
      .where(eq(returnChecklistTable.requestId, requestId)),
    db.select().from(returnShipmentsTable)
      .where(eq(returnShipmentsTable.requestId, requestId)).limit(1),
    db.select().from(returnRefundsTable)
      .where(eq(returnRefundsTable.requestId, requestId))
      .orderBy(desc(returnRefundsTable.createdAt)),
    db.select().from(returnInspectionsTable)
      .where(eq(returnInspectionsTable.requestId, requestId)).limit(1),
    db.select().from(returnTimelineTable)
      .where(eq(returnTimelineTable.requestId, requestId))
      .orderBy(desc(returnTimelineTable.createdAt)),
    db.select().from(cashfreeCheckoutOrdersTable)
      .where(eq(cashfreeCheckoutOrdersTable.shopifyOrderId, claim.shopifyOrderId)).limit(1),
  ]);
  const providerShipment = shipment[0];
  const payment = payments[0];
  const derivedChecklist = [
    { itemKey: "request_approved", date: claim.decidedAt, actor: claim.decidedBy, done: Boolean(claim.decidedAt && claim.status !== "rejected") },
    { itemKey: "reverse_pickup_arranged", date: providerShipment?.pickupScheduledAt, actor: timeline.find((event) => event.action === "reverse_pickup_scheduled")?.actorId, done: Boolean(providerShipment?.pickupScheduledAt) },
    { itemKey: "awb_saved", date: providerShipment?.bookingAttemptedAt, actor: timeline.find((event) => event.action === "reverse_pickup_scheduled")?.actorId, done: Boolean(providerShipment?.awbCode) },
    { itemKey: "tracking_verified", date: timeline.find((event) => ["return_shipment_tracking", "reverse_tracking_verified"].includes(event.action))?.createdAt, actor: timeline.find((event) => event.action === "reverse_tracking_verified")?.actorId ?? "shiprocket", done: Boolean(providerShipment?.trackingEvents?.length) },
    { itemKey: "refund_initiated", date: refunds[0]?.initiatedAt, actor: refunds[0]?.initiatedBy, done: Boolean(refunds.length) },
    { itemKey: "refund_reference_saved", date: refunds.find((refund) => refund.cashfreeRefundId)?.lastCheckedAt, actor: refunds.find((refund) => refund.cashfreeRefundId)?.initiatedBy, done: refunds.some((refund) => Boolean(refund.cashfreeRefundId)) },
    { itemKey: "refund_success_verified", date: refunds.find((refund) => refund.status === "success")?.lastCheckedAt, actor: refunds.find((refund) => refund.status === "success")?.initiatedBy, done: refunds.some((refund) => refund.status === "success") },
  ].map((entry) => ({
    itemKey: entry.itemKey, completed: entry.done, note: null,
    completedBy: entry.done ? entry.actor ?? "system" : null,
    completedAt: entry.done ? dateIso(entry.date) : null,
  }));
  return {
    id: claim.id,
    requestCode: requestCode(claim.id),
    orderRef: claim.orderRef,
    shopifyOrderName: claim.shopifyOrderName,
    reason: claim.reason,
    details: claim.details,
    status: claim.status,
    createdAt: claim.createdAt.toISOString(),
    deliveryConfirmedAt: claim.deliveryConfirmedAt.toISOString(),
    evidenceDueAt: claim.evidenceDueAt.toISOString(),
    evidenceStatus: evidence.some((entry) => entry.status === "received") ? "received" : "awaiting",
    items: items.map((item) => ({
      ...claimItem(item),
      customProductId: item.customProductId ?? null,
    })),
    shipment: providerShipment ? {
      ...publicShipment(providerShipment)!,
      manifestUrl: isSafeHttpsUrl(providerShipment.manifestUrl) ? providerShipment.manifestUrl : null,
      lastError: providerShipment.lastError,
    } : null,
    refunds: refunds.map((refund) => ({
      amount: refund.amount,
      currencyCode: refund.currencyCode,
      status: refund.status,
      createdAt: refund.createdAt.toISOString(),
    })),
    timeline: timeline.filter((event) => event.action !== "internal_note").map((event) => ({
      action: event.action,
      message: event.message,
      createdAt: event.createdAt.toISOString(),
    })),
    customerEmail: claim.customerEmail,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    decisionReason: claim.decisionReason ?? null,
    decidedBy: claim.decidedBy ?? null,
    decidedAt: dateIso(claim.decidedAt),
    evidence: evidence.map((entry): ReturnEvidenceView => ({
      id: entry.id,
      evidenceType: entry.evidenceType,
      status: entry.status,
      receivedVia: entry.receivedVia ?? null,
      note: entry.note ?? null,
      receivedBy: entry.receivedBy ?? null,
      receivedAt: dateIso(entry.receivedAt),
    })),
    checklist: [...claimChecklistKeys.map((itemKey) => {
      const entry = checklist.find((candidate) => candidate.itemKey === itemKey);
      return {
        itemKey,
        completed: entry?.completed ?? false,
        note: entry?.note ?? null,
        completedBy: entry?.completedBy ?? null,
        completedAt: dateIso(entry?.completedAt),
      };
    }), ...derivedChecklist],
    adminRefunds: refunds.map((refund) => ({
      id: refund.id,
      cashfreePaymentReference: refund.cashfreePaymentReference,
      refundId: refund.refundId,
      cashfreeRefundId: refund.cashfreeRefundId ?? null,
      amount: refund.amount,
      currencyCode: refund.currencyCode,
      status: refund.status,
      providerStatus: refund.providerStatus ?? null,
      refundArn: refund.refundArn ?? null,
      exceptionReason: refund.exceptionReason ?? null,
      initiatedBy: refund.initiatedBy,
      initiatedAt: refund.initiatedAt.toISOString(),
      lastCheckedAt: dateIso(refund.lastCheckedAt),
    })),
    inspection: inspection[0] ? {
      outcome: inspection[0].outcome,
      notes: inspection[0].notes,
      inspectedBy: inspection[0].inspectedBy,
      inspectedAt: inspection[0].inspectedAt.toISOString(),
    } : null,
    adminTimeline: timeline.map((event) => ({
      action: event.action,
      message: event.message,
      createdAt: event.createdAt.toISOString(),
      actorType: event.actorType,
      actorId: event.actorId ?? null,
    })),
    adminShipment: providerShipment ? {
      externalReference: providerShipment.externalReference,
      shiprocketOrderId: providerShipment.shiprocketOrderId ?? null,
      shiprocketShipmentId: providerShipment.shiprocketShipmentId ?? null,
    } : null,
    originalPayment: payment ? {
      orderId: payment.cashfreeOrderId,
      paymentReference: payment.paymentReference,
      paidAmount: payment.totalAmount,
      currencyCode: payment.currencyCode,
      paymentStatus: payment.paymentStatus,
    } : null,
  };
}

async function getDeliveryConfirmedAt(shopifyOrderId: string): Promise<Date | null> {
  const [checkout] = await db.select().from(cashfreeCheckoutOrdersTable)
    .where(eq(cashfreeCheckoutOrdersTable.shopifyOrderId, shopifyOrderId)).limit(1);
  if (!checkout || checkout.paymentStatus !== "paid" || !checkout.shopifyOrderId) return null;
  const packages = await db.select().from(checkoutShipmentPackagesTable)
    .where(eq(checkoutShipmentPackagesTable.checkoutOrderId, checkout.id));
  const activePackages = packages.filter((item) => item.isActive !== false);
  if (!activePackages.length || activePackages.some((item) => item.status !== "delivered")) return null;
  const dates = activePackages.map((item) => deliveredEventDate(item.trackingEvents));
  if (dates.some((date) => !date)) return null;
  return dates.reduce<Date | null>((latest, date) =>
    !latest || (date && date > latest) ? date : latest, null);
}

async function loadClaimOrNotFound(returnId: string, res: Response) {
  const [claim] = await db.select().from(returnRequestsTable)
    .where(eq(returnRequestsTable.id, returnId)).limit(1);
  if (!claim) {
    res.status(404).json({ error: "The damage claim could not be found." });
    return null;
  }
  return claim;
}

async function timeline(
  requestId: string,
  actorType: "shopper" | "merchant" | "system" | "provider",
  actorId: string | null,
  action: string,
  message: string,
  eventKey?: string,
) {
  await db.insert(returnTimelineTable).values({
    requestId,
    actorType,
    actorId,
    action,
    message: cleanText(message, 2000),
    eventKey: eventKey ?? null,
  }).onConflictDoNothing();
}

router.use("/shopify/admin/returns", (_req, res, next) => { noStore(res); next(); });
router.use("/shopify/admin/returns", requireMerchantAdmin);

router.get("/shopper/returns", async (req, res): Promise<void> => {
  const userId = userIdForRequest(req, res);
  if (!userId) return;
  noStore(res);
  try {
    const emails = await verifiedEmails(userId);
    if (!emails.size) {
      res.status(403).json({ error: "Verify an email address to view your damage claims." });
      return;
    }
    const rows = await db.select().from(returnRequestsTable)
      .where(and(eq(returnRequestsTable.shopperUserId, userId), inArray(returnRequestsTable.customerEmail, [...emails])))
      .orderBy(desc(returnRequestsTable.createdAt)).limit(100);
    res.json(GetShopifyOrderReturnsResponse.parse({
      returns: (await Promise.all(rows.map((row) => getShopperClaimView(row.id)))).filter(Boolean),
    }));
  } catch {
    res.status(503).json({ error: "Your damage claims are temporarily unavailable." });
  }
});

router.get("/shopify/orders/:orderRef/returns", async (req, res): Promise<void> => {
  const userId = userIdForRequest(req, res);
  if (!userId) return;
  const params = GetShopifyOrderReturnsParams.safeParse(req.params);
  if (!params.success) {
    res.status(404).json({ error: "This order could not be found." });
    return;
  }
  try {
    const user = await clerkClient.users.getUser(userId);
    const emails = new Set(user.emailAddresses
      .filter((entry) => entry.verification?.status === "verified")
      .map((entry) => entry.emailAddress.trim().toLowerCase()));
    if (!emails.size) {
      res.status(403).json({ error: "Add and verify an email address to view your claims." });
      return;
    }
    const order = await getOwnedShopifyOrder(params.data.orderRef, emails);
    if (!order) {
      res.status(404).json({ error: "This order could not be found." });
      return;
    }
    const rows = await db.select().from(returnRequestsTable)
      .where(and(
        eq(returnRequestsTable.shopifyOrderId, order.id),
        eq(returnRequestsTable.shopperUserId, userId),
      ))
      .orderBy(desc(returnRequestsTable.createdAt));
    const returns = await Promise.all(rows.map((row) => getShopperClaimView(row.id)));
    const deliveredAt = await getDeliveryConfirmedAt(order.id);
    const [settings] = await db.select().from(storefrontReturnSettingsTable)
      .where(eq(storefrontReturnSettingsTable.id, "storefront")).limit(1);
    const windowDays = settings?.returnWindowDays ?? 4;
    const deadline = deliveredAt ? new Date(deliveredAt.getTime() + windowDays * 86400000) : null;
    const eligible = Boolean(order.displayFinancialStatus === "PAID" && windowDays > 0 &&
      deadline && deadline.getTime() >= Date.now());
    noStore(res);
    res.json(GetShopifyOrderReturnsResponse.parse({
      returns: returns.filter(Boolean),
      eligibility: {
        eligible, windowDays, deadline: dateIso(deadline),
        message: !deliveredAt ? "Delivery and its date must be confirmed before a claim can be submitted. Contact Chenetha if you need help."
          : windowDays <= 0 ? "Online damage claims are currently closed. Contact Chenetha for help."
            : !eligible ? "The damage-claim window has ended, or this payment is not eligible. Contact Chenetha for help."
              : `Send the unboxing video and damage claim within ${windowDays} days of delivery.`,
      },
    }));
  } catch (error) {
    logger.error({
      errorName: error instanceof Error ? error.name : "UnknownError",
    }, "Shopper return claims could not be loaded");
    res.status(502).json({ error: "Your damage claims are temporarily unavailable." });
  }
});

router.post("/shopify/orders/:orderRef/returns", async (req, res): Promise<void> => {
  const userId = userIdForRequest(req, res);
  if (!userId) return;
  const params = CreateShopifyOrderReturnParams.safeParse(req.params);
  const body = CreateShopifyOrderReturnBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.items.length === 0) {
    res.status(400).json({ error: "Enter the affected item and claim details." });
    return;
  }
  try {
    const emails = await verifiedEmails(userId);
    if (!emails.size) {
      res.status(403).json({ error: "Add and verify an email address before submitting a claim." });
      return;
    }
    const order = await getOwnedShopifyOrder(params.data.orderRef, emails);
    if (!order || !order.email) {
      res.status(404).json({ error: "This order could not be found." });
      return;
    }
    const [existingRequest] = await db.select().from(returnRequestsTable)
      .where(eq(returnRequestsTable.requestKey, body.data.requestKey)).limit(1);
    if (existingRequest) {
      if (existingRequest.shopperUserId !== userId || existingRequest.shopifyOrderId !== order.id) {
        res.status(409).json({ error: "This claim request key has already been used." });
        return;
      }
      const view = await getShopperClaimView(existingRequest.id);
      noStore(res);
      res.status(200).json(CreateShopifyOrderReturnResponse.parse({ return: view }));
      return;
    }
    if (order.displayFinancialStatus?.toUpperCase() !== "PAID") {
      res.status(409).json({ error: "Only paid orders can be reviewed for a damage claim." });
      return;
    }
    const deliveryConfirmedAt = await getDeliveryConfirmedAt(order.id);
    if (!deliveryConfirmedAt) {
      res.status(409).json({ error: "Delivery is not confirmed yet, or the delivery date could not be verified. Please contact Chenetha for help." });
      return;
    }
    const [settings] = await db.select()
      .from(storefrontReturnSettingsTable)
      .where(eq(storefrontReturnSettingsTable.id, "storefront"))
      .limit(1);
    const claimWindowDays = settings?.returnWindowDays ?? 4;
    if (claimWindowDays <= 0) {
      res.status(409).json({ error: "The damage-claim window is currently closed. Please contact Chenetha for help." });
      return;
    }
    const evidenceDueAt = new Date(deliveryConfirmedAt.getTime() + claimWindowDays * 24 * 60 * 60 * 1000);
    if (Date.now() > evidenceDueAt.getTime()) {
      res.status(409).json({ error: "The damage-claim window has ended. Please contact Chenetha for help." });
      return;
    }
    const requestedIds = body.data.items.map((item) => item.shopifyLineItemId);
    if (new Set(requestedIds).size !== requestedIds.length) {
      res.status(400).json({ error: "Choose each affected item only once." });
      return;
    }
    const orderLines = new Map(order.lineItems.nodes.map((line) => [line.id, line]));
    const selectedItems = body.data.items.map((requested) => {
      const line = orderLines.get(requested.shopifyLineItemId);
      if (!line || !Number.isInteger(requested.quantity) || requested.quantity > line.quantity) return null;
      const currencyCode =
        line.discountedTotalSet?.shopMoney?.currencyCode ??
        line.originalUnitPriceSet?.shopMoney?.currencyCode ??
        order.currentTotalPriceSet?.shopMoney?.currencyCode ??
        "INR";
      const lineTotal = Number(line.discountedTotalSet?.shopMoney?.amount ?? 0);
      const fallbackUnit = Number(line.originalUnitPriceSet?.shopMoney?.amount ?? 0);
      if (!Number.isFinite(lineTotal) || lineTotal < 0 || !Number.isFinite(fallbackUnit) || fallbackUnit < 0) return null;
      const unitPrice = line.quantity > 0 && line.discountedTotalSet?.shopMoney?.amount !== undefined
        ? lineTotal / line.quantity
        : fallbackUnit;
      return {
        shopifyLineItemId: line.id,
        title: cleanText(line.title, 500) || "Handloom piece",
        variantTitle: line.variantTitle && line.variantTitle !== "Default Title" ? cleanText(line.variantTitle, 300) : null,
        sku: cleanText(line.sku, 200) || null,
        customProductId: cleanText(line.product?.customProductIdMetafield?.value, 255) || null,
        quantity: requested.quantity,
        unitPrice: unitPrice.toFixed(4),
        totalPrice: (unitPrice * requested.quantity).toFixed(4),
        currencyCode,
        imageUrl: isSafeHttpsUrl(line.image?.url) ? line.image.url : null,
        weightKg: weightKgFromLine(line)?.toFixed(6) ?? null,
      };
    });
    if (selectedItems.some((item) => !item)) {
      res.status(400).json({ error: "One or more selected items do not match this order." });
      return;
    }

    const insertResult = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${order.id}, 0))`);
      const existing = await tx.select().from(returnRequestsTable)
        .where(eq(returnRequestsTable.requestKey, body.data.requestKey)).limit(1);
      if (existing[0]) return { duplicate: existing[0].id };
      const activeItems = await tx.select({
        shopifyLineItemId: returnRequestItemsTable.shopifyLineItemId,
        quantity: returnRequestItemsTable.quantity,
      })
        .from(returnRequestItemsTable)
        .innerJoin(returnRequestsTable, eq(returnRequestsTable.id, returnRequestItemsTable.requestId))
        .where(and(
          eq(returnRequestsTable.shopifyOrderId, order.id),
          notInArray(returnRequestsTable.status, ["rejected"]),
        ));
      for (const item of selectedItems) {
        const line = orderLines.get(item!.shopifyLineItemId)!;
        const alreadyRequested = activeItems
          .filter((active) => active.shopifyLineItemId === line.id)
          .reduce((sum, active) => sum + active.quantity, 0);
        if (alreadyRequested + item!.quantity > line.quantity) {
          throw new Error("CLAIM_QUANTITY_EXCEEDED");
        }
        const activeDeduplicationKey = createHash("sha256")
          .update(`${order.id}:${line.id}:${item!.quantity}`)
          .digest("hex");
        const [duplicateQuantity] = await tx.select({ id: returnRequestItemsTable.id })
          .from(returnRequestItemsTable)
          .innerJoin(returnRequestsTable, eq(returnRequestsTable.id, returnRequestItemsTable.requestId))
          .where(and(
            eq(returnRequestsTable.shopifyOrderId, order.id),
            notInArray(returnRequestsTable.status, ["rejected"]),
            eq(returnRequestItemsTable.activeDeduplicationKey, activeDeduplicationKey),
          ))
          .limit(1);
        if (duplicateQuantity) throw new Error("ACTIVE_CLAIM_DUPLICATE");
      }
      const [created] = await tx.insert(returnRequestsTable).values({
        requestKey: body.data.requestKey,
        shopifyOrderId: order.id,
        orderRef: params.data.orderRef,
        shopifyOrderName: order.name,
        shopperUserId: userId,
        customerEmail: order.email!.trim().toLowerCase(),
        reason: body.data.reason,
        details: cleanText(body.data.details, 3000) || null,
        status: "awaiting_evidence",
        deliveryConfirmedAt,
        evidenceDueAt,
      }).returning();
      await tx.insert(returnRequestItemsTable).values(selectedItems.map((item) => ({
        ...item!,
        requestId: created.id,
        activeDeduplicationKey: createHash("sha256")
          .update(`${order.id}:${item!.shopifyLineItemId}:${item!.quantity}`)
          .digest("hex"),
      })));
      await tx.insert(returnEvidenceTable).values({
        requestId: created.id,
        evidenceType: "unboxing_video",
        status: "awaiting",
      });
      await tx.insert(returnChecklistTable).values(claimChecklistKeys.map((itemKey) => ({
        requestId: created.id,
        itemKey,
      })));
      await tx.insert(returnTimelineTable).values({
        requestId: created.id,
        actorType: "shopper",
        actorId: userId,
        action: "claim_submitted",
        message: "Your damage or defect claim was received and is waiting for the unboxing video to be reviewed.",
        eventKey: `claim:${body.data.requestKey}`,
      });
      return { created: created.id };
    });
    const createdId = "created" in insertResult ? insertResult.created : insertResult.duplicate;
    if (!createdId) {
      res.status(409).json({ error: "This claim could not be saved. Please try again." });
      return;
    }
    if ("duplicate" in insertResult) {
      const [duplicate] = await db.select().from(returnRequestsTable)
        .where(eq(returnRequestsTable.id, createdId)).limit(1);
      if (!duplicate || duplicate.shopperUserId !== userId || duplicate.shopifyOrderId !== order.id) {
        res.status(409).json({ error: "This claim request key has already been used." });
        return;
      }
    }
    const view = await getShopperClaimView(createdId);
    noStore(res);
    res.status("created" in insertResult ? 201 : 200)
      .json(CreateShopifyOrderReturnResponse.parse({ return: view }));
  } catch (error) {
    if (error instanceof Error && error.message === "CLAIM_QUANTITY_EXCEEDED") {
      res.status(409).json({ error: "That quantity is already included in another active claim." });
      return;
    }
    if (error instanceof Error && error.message === "ACTIVE_CLAIM_DUPLICATE") {
      res.status(409).json({ error: "An active claim already includes this item and quantity." });
      return;
    }
    logger.error({
      errorName: error instanceof Error ? error.name : "UnknownError",
    }, "Damage claim could not be submitted");
    res.status(502).json({ error: "Your damage claim could not be submitted just now." });
  }
});

router.get("/shopify/admin/returns", async (req, res): Promise<void> => {
  const params = GetShopifyAdminReturnsQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: "The requested claim filter is invalid." });
    return;
  }
  const { status, search, cursor, limit = 100 } = params.data;
  const boundary = cursor ? decodeClaimCursor(cursor) : null;
  if (cursor !== undefined && !boundary) {
    res.status(400).json({ error: "The claim page cursor is invalid. Return to the first page." });
    return;
  }
  try {
    const pattern = search?.trim() ? claimSearchPattern(search) : null;
    const rows = await db.select({
      id: returnRequestsTable.id,
      cursorCreatedAt: sql<string>`to_char(${returnRequestsTable.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    }).from(returnRequestsTable)
      .where(and(
        status ? eq(returnRequestsTable.status, status) : undefined,
        pattern ? sql`(
          ${returnRequestsTable.shopifyOrderName} ilike ${pattern}
          or ${returnRequestsTable.shopifyOrderId} ilike ${pattern}
          or ${returnRequestsTable.orderRef} ilike ${pattern}
          or ${returnRequestsTable.id}::text ilike ${pattern}
          or ('RET-' || left(${returnRequestsTable.id}::text, 8)) ilike ${pattern}
        )` : undefined,
        boundary ? sql`(${returnRequestsTable.createdAt}, ${returnRequestsTable.id}) <
          (${boundary.createdAt}::timestamptz, ${boundary.id}::uuid)` : undefined,
      ))
      .orderBy(desc(returnRequestsTable.createdAt), desc(returnRequestsTable.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    // Each view reads several related tables. Bound concurrency so a full page
    // cannot queue hundreds of queries and exhaust the shared connection pool.
    const returns: Awaited<ReturnType<typeof getAdminClaimView>>[] = [];
    for (let offset = 0; offset < page.length; offset += 3) {
      returns.push(...await Promise.all(
        page.slice(offset, offset + 3).map((row) => getAdminClaimView(row.id)),
      ));
    }
    const last = page.at(-1);
    res.json(GetShopifyAdminReturnsResponse.parse({
      returns: returns.filter(Boolean),
      nextCursor: rows.length > limit && last ? encodeClaimCursor(last) : null,
    }));
  } catch (error) {
    logger.error({
      errorName: error instanceof Error ? error.name : "UnknownError",
    }, "Merchant damage claims could not be loaded");
    res.status(503).json({ error: "Damage claims are temporarily unavailable." });
  }
});

router.get("/shopify/admin/returns/:returnId", async (req, res): Promise<void> => {
  const params = GetShopifyAdminReturnParams.safeParse(req.params);
  if (!params.success) {
    res.status(404).json({ error: "The damage claim could not be found." });
    return;
  }
  try {
    const view = await getAdminClaimView(params.data.returnId);
    if (!view) {
      res.status(404).json({ error: "The damage claim could not be found." });
      return;
    }
    noStore(res);
    res.json(GetShopifyAdminReturnResponse.parse({ return: view }));
  } catch (error) {
    logger.error({
      errorName: error instanceof Error ? error.name : "UnknownError",
    }, "Merchant damage claim could not be loaded");
    res.status(503).json({ error: "The damage claim is temporarily unavailable." });
  }
});

router.patch("/shopify/admin/returns/:returnId/evidence", async (req, res): Promise<void> => {
  const params = UpdateShopifyAdminReturnEvidenceParams.safeParse(req.params);
  const body = UpdateShopifyAdminReturnEvidenceBody.safeParse(req.body);
  const actorId = getAuth(req).userId ?? null;
  if (!params.success || !body.success || !actorId) {
    res.status(400).json({ error: "The evidence update is invalid." });
    return;
  }
  const claim = await loadClaimOrNotFound(params.data.returnId, res);
  if (!claim) return;
  if (claim.status !== "awaiting_evidence") {
    res.status(409).json({ error: "Evidence can only be confirmed while the claim is awaiting review." });
    return;
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(returnRequestsTable)
      .where(eq(returnRequestsTable.id, claim.id)).limit(1).for("update");
    if (current?.status !== "awaiting_evidence") return;
    await tx.update(returnEvidenceTable)
      .set({
        status: "received",
        receivedVia: body.data.receivedVia,
        note: cleanText(body.data.note, 1000) || null,
        receivedBy: actorId,
        receivedAt: now,
      })
      .where(and(
        eq(returnEvidenceTable.requestId, claim.id),
        eq(returnEvidenceTable.status, "awaiting"),
      ));
    await tx.update(returnRequestsTable)
      .set({
        status: "under_review",
        evidenceReceivedAt: now,
        evidenceReceivedBy: actorId,
        updatedAt: now,
      })
      .where(eq(returnRequestsTable.id, claim.id));
    await tx.update(returnChecklistTable)
      .set({ completed: true, note: body.data.receivedVia, completedBy: actorId, completedAt: now })
      .where(and(
        eq(returnChecklistTable.requestId, claim.id),
        eq(returnChecklistTable.itemKey, "evidence_received"),
      ));
    await tx.insert(returnTimelineTable).values({
      requestId: claim.id,
      actorType: "merchant",
      actorId,
      action: "evidence_received",
      message: "Chenetha confirmed receipt of the unboxing evidence.",
    });
  });
  res.json(UpdateShopifyAdminReturnEvidenceResponse.parse({
    return: await getAdminClaimView(claim.id),
  }));
});

router.patch("/shopify/admin/returns/:returnId/decision", async (req, res): Promise<void> => {
  const params = DecideShopifyAdminReturnParams.safeParse(req.params);
  const body = DecideShopifyAdminReturnBody.safeParse(req.body);
  const actorId = getAuth(req).userId ?? null;
  if (!params.success || !body.success || !actorId) {
    res.status(400).json({ error: "The claim decision is invalid." });
    return;
  }
  const claim = await loadClaimOrNotFound(params.data.returnId, res);
  if (!claim) return;
  if (claim.status !== "under_review" || !claim.evidenceReceivedAt) {
    res.status(409).json({ error: "Confirm the unboxing evidence before deciding this claim." });
    return;
  }
  const reason = cleanText(body.data.reason, 2000);
  if (body.data.decision === "reject" && reason.length < 3) {
    res.status(400).json({ error: "Add a clear reason before rejecting the claim." });
    return;
  }
  const now = new Date();
  const nextStatus = body.data.decision === "approve" ? "approved" : "rejected";
  let decisionApplied = false;
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(returnRequestsTable)
      .where(eq(returnRequestsTable.id, claim.id)).limit(1).for("update");
    if (current?.status !== "under_review") return;
    decisionApplied = true;
    await tx.update(returnRequestsTable)
      .set({
        status: nextStatus,
        decisionReason: reason || null,
        decidedBy: actorId,
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(returnRequestsTable.id, claim.id));
    if (nextStatus === "rejected") {
      await tx.update(returnRequestItemsTable)
        .set({ activeDeduplicationKey: null })
        .where(eq(returnRequestItemsTable.requestId, claim.id));
    }
    await tx.insert(returnTimelineTable).values({
      requestId: claim.id,
      actorType: "merchant",
      actorId,
      action: `claim_${body.data.decision}`,
      message: body.data.decision === "approve"
        ? "Chenetha approved the damage claim."
        : `Chenetha declined the damage claim: ${reason}`,
    });
  });
  if (!decisionApplied) {
    res.status(409).json({ error: "Another merchant already decided this claim. Refresh it before continuing." });
    return;
  }
  res.json(DecideShopifyAdminReturnResponse.parse({
    return: await getAdminClaimView(claim.id),
  }));
});

router.patch("/shopify/admin/returns/:returnId/checklist", async (req, res): Promise<void> => {
  const params = UpdateShopifyAdminReturnChecklistParams.safeParse(req.params);
  const body = UpdateShopifyAdminReturnChecklistBody.safeParse(req.body);
  const actorId = getAuth(req).userId ?? null;
  if (!params.success || !body.success || !actorId) {
    res.status(400).json({ error: "The checklist update is invalid." });
    return;
  }
  const claim = await loadClaimOrNotFound(params.data.returnId, res);
  if (!claim) return;
  const note = cleanText(body.data.note, 1000);
  if (!note) {
    res.status(400).json({ error: "Add a note for this checklist step." });
    return;
  }
  const [existingChecklist] = await db.select().from(returnChecklistTable)
    .where(and(
      eq(returnChecklistTable.requestId, claim.id),
      eq(returnChecklistTable.itemKey, "warehouse_received"),
    )).limit(1);
  if (body.data.itemKey === "warehouse_received" && !["carrier_delivered", "awaiting_inspection"].includes(claim.status) && note.length < 8) {
    res.status(409).json({ error: "Confirm a carrier delivery or record where the package was received." });
    return;
  }
  if (
    ["inspection_passed", "inspection_failed"].includes(body.data.itemKey) &&
    !existingChecklist?.completed
  ) {
    res.status(409).json({ error: "Record that the returned package was received before inspecting it." });
    return;
  }
  const now = new Date();
  try {
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(returnRequestsTable)
      .where(eq(returnRequestsTable.id, claim.id)).limit(1).for("update");
    if (!current) throw new Error("The claim no longer exists.");
    const rows = await tx.select().from(returnChecklistTable)
      .where(eq(returnChecklistTable.requestId, claim.id));
    if (body.data.itemKey !== "customer_notified" &&
        rows.some((item) => item.itemKey === body.data.itemKey && item.completed)) return;
    const nextStatus = checklistTransition(current.status, body.data.itemKey,
      rows.some((item) => item.itemKey === "warehouse_received" && item.completed));
    if (body.data.itemKey === "close_return" &&
        !rows.some((item) => item.itemKey === "customer_notified" && item.completed)) {
      throw new Error("Contact the customer and record it before closing this return.");
    }
    if (body.data.itemKey === "close_return") {
      const successfulRefunds = await tx.select().from(returnRefundsTable)
        .where(and(eq(returnRefundsTable.requestId, claim.id), eq(returnRefundsTable.status, "success")));
      const completedAt = rows.find((item) => item.itemKey === "customer_notified")?.completedAt;
      if (!successfulRefunds.length || !completedAt ||
          successfulRefunds.some((refund) => !refund.lastCheckedAt || refund.lastCheckedAt > completedAt)) {
        throw new Error("Notify the customer after the refund succeeds before closing this return.");
      }
    }
    await tx.insert(returnChecklistTable).values({
      requestId: claim.id,
      itemKey: body.data.itemKey,
      completed: true,
      note,
      completedBy: actorId,
      completedAt: now,
    }).onConflictDoUpdate({
      target: [returnChecklistTable.requestId, returnChecklistTable.itemKey],
      set: { completed: true, note, completedBy: actorId, completedAt: now },
    });
    if (["inspection_passed", "inspection_failed"].includes(body.data.itemKey)) {
      await tx.update(returnChecklistTable).set({ completed: false, completedAt: null, completedBy: null })
        .where(and(
          eq(returnChecklistTable.requestId, claim.id),
          eq(returnChecklistTable.itemKey, body.data.itemKey === "inspection_passed" ? "inspection_failed" : "inspection_passed"),
        ));
      const outcome = body.data.itemKey === "inspection_passed" ? "pass" : "fail";
      await tx.insert(returnInspectionsTable).values({
        requestId: claim.id,
        outcome,
        notes: note,
        inspectedBy: actorId,
        inspectedAt: now,
      }).onConflictDoUpdate({
        target: returnInspectionsTable.requestId,
        set: { outcome, notes: note, inspectedBy: actorId, inspectedAt: now },
      });
    }
    await tx.update(returnRequestsTable)
      .set({ status: nextStatus, updatedAt: now })
      .where(eq(returnRequestsTable.id, claim.id));
    await tx.insert(returnTimelineTable).values({
      requestId: claim.id,
      actorType: "merchant",
      actorId,
      action: body.data.itemKey,
      message: body.data.itemKey === "warehouse_received" ? "Chenetha confirmed receipt of your returned product."
        : body.data.itemKey === "inspection_passed" ? "Your returned product passed inspection."
          : body.data.itemKey === "inspection_failed" ? "The inspection requires follow-up. Chenetha will contact you."
            : body.data.itemKey === "close_return" ? "Your return has been closed after refund confirmation and customer contact."
              : "Chenetha recorded that you were contacted about this claim.",
    });
    await tx.insert(returnTimelineTable).values({
      requestId: claim.id, actorType: "merchant", actorId,
      action: "internal_note", message: note,
    });
  });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "This checklist step is not available." });
    return;
  }
  res.json(UpdateShopifyAdminReturnChecklistResponse.parse({
    return: await getAdminClaimView(claim.id),
  }));
});

router.post("/shopify/admin/returns/:returnId/reverse-shipment", async (req, res): Promise<void> => {
  const params = CreateShopifyAdminReturnShipmentParams.safeParse(req.params);
  const body = CreateShopifyAdminReturnShipmentBody.safeParse(req.body);
  const actorId = getAuth(req).userId ?? null;
  if (!params.success || !body.success || !actorId) {
    res.status(400).json({ error: "Confirm the reverse pickup before proceeding." });
    return;
  }
  const claim = await loadClaimOrNotFound(params.data.returnId, res);
  if (!claim) return;
  let shipment = (await db.select().from(returnShipmentsTable)
    .where(eq(returnShipmentsTable.requestId, claim.id)).limit(1))[0];
  if (body.data.reconcileOnly) {
    if (!shipment) {
      res.status(409).json({ error: "No reverse booking has been attempted for this claim." });
      return;
    }
    try {
      let shipmentId = shipment.shiprocketShipmentId;
      let orderId = shipment.shiprocketOrderId;
      if (!shipmentId) {
        const matches = await findShiprocketOrdersByReference(shipment.externalReference);
        if (matches.length !== 1 || matches[0].shipmentIds.length !== 1) {
          res.status(409).json({ error: "Shiprocket did not return exactly one matching return. Resolve this reference in its panel; no new order was created." });
          return;
        }
        shipmentId = matches[0].shipmentIds[0];
        orderId = matches[0].shiprocketOrderId;
      }
      const details = await getShiprocketShipmentDetails(shipmentId);
      if (orderId && details.orderId && orderId !== details.orderId) throw new Error("Provider order reference mismatch.");
      if (!details.awbCode) {
        res.status(409).json({ error: "The provider return exists but has no confirmed AWB. Complete it in Shiprocket, then verify again." });
        return;
      }
      const tracking = await getShiprocketTracking(details.awbCode);
      const lifecycle = shipmentLifecycleFromTracking(tracking.status, tracking.statusCode);
      const observedStatus = lifecycle === "delivered" ? "delivered"
        : ["picked_up", "in_transit", "out_for_delivery"].includes(lifecycle ?? "") ? "in_transit"
          : lifecycle === "pickup_scheduled" ? "scheduled" : "manual_review";
      const progress: Record<string, number> = { manual_review: 0, scheduled: 1, in_transit: 2, delivered: 3 };
      const verifiedStatus = (progress[shipment.status] ?? 0) > progress[observedStatus]
        ? shipment.status : observedStatus;
      await db.update(returnShipmentsTable).set({
        shiprocketOrderId: orderId, shiprocketShipmentId: shipmentId,
        awbCode: details.awbCode, courierName: details.courierName ?? tracking.courierName,
        trackingUrl: tracking.trackingUrl ?? details.trackingUrl,
        trackingEvents: tracking.events, trackingStatus: tracking.status,
        status: verifiedStatus, lastError: verifiedStatus === "manual_review" ? "AWB verified; pickup is not yet confirmed." : null,
        pickupScheduledAt: verifiedStatus !== "manual_review" ? shipment.pickupScheduledAt ?? new Date() : shipment.pickupScheduledAt,
        updatedAt: new Date(),
      }).where(eq(returnShipmentsTable.id, shipment.id));
      if (verifiedStatus !== "manual_review") {
        await db.update(returnRequestsTable).set({
          status: verifiedStatus === "delivered" ? "carrier_delivered"
            : verifiedStatus === "in_transit" ? "return_in_transit" : "pickup_scheduled",
          updatedAt: new Date(),
        }).where(and(eq(returnRequestsTable.id, claim.id), inArray(returnRequestsTable.status, ["approved", "pickup_scheduled", "return_in_transit"])));
      }
      await timeline(claim.id, "merchant", actorId, "reverse_tracking_verified",
        verifiedStatus === "manual_review" ? "The return label was verified. Pickup is not yet confirmed."
          : "The existing return shipment status was verified with the carrier.");
      res.json(CreateShopifyAdminReturnShipmentResponse.parse({ return: await getAdminClaimView(claim.id) }));
    } catch {
      res.status(503).json({ error: "The existing return could not be verified with Shiprocket. No new booking was made." });
    }
    return;
  }
  if (shipment && ["scheduled", "in_transit", "delivered"].includes(shipment.status)) {
    res.json(CreateShopifyAdminReturnShipmentResponse.parse({
      return: await getAdminClaimView(claim.id),
    }));
    return;
  }
  if (claim.status !== "approved") {
    res.status(409).json({ error: "Only an approved claim can start a new return pickup." });
    return;
  }
  if (shipment && ["manual_review", "creating", "awb_pending", "pickup_pending"].includes(shipment.status)) {
    res.status(409).json({ error: "The Shiprocket result needs reconciliation. Do not retry the booking; check the Shiprocket panel first." });
    return;
  }
  if (process.env.RETURN_LIVE_SHIPMENTS_ENABLED !== "true") {
    res.status(409).json({ error: "Live reverse pickups are disabled. Arrange this return in Shiprocket or enable RETURN_LIVE_SHIPMENTS_ENABLED after the account is verified." });
    return;
  }
  let externalCreateAttempted = false;
  try {
    const started = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${claim.id}, 0))`);
      const [lockedClaim] = await tx.select().from(returnRequestsTable)
        .where(eq(returnRequestsTable.id, claim.id)).limit(1).for("update");
      if (!lockedClaim || lockedClaim.status !== "approved") return null;
      const [existing] = await tx.select().from(returnShipmentsTable)
        .where(eq(returnShipmentsTable.requestId, claim.id)).limit(1);
      if (existing && existing.status !== "booking_failed") return null;
      const externalReference = existing?.externalReference ??
        `${Date.now()}${randomInt(100000, 999999)}`;
      if (existing) {
        const [updated] = await tx.update(returnShipmentsTable)
          .set({ status: "creating", lastError: null, bookingAttemptedAt: new Date(), updatedAt: new Date() })
          .where(eq(returnShipmentsTable.id, existing.id))
          .returning();
        return updated;
      }
      const [created] = await tx.insert(returnShipmentsTable).values({
        requestId: claim.id,
        externalReference,
        status: "creating",
        bookingAttemptedAt: new Date(),
      }).returning();
      return created;
    });
    if (!started) {
      res.status(409).json({ error: "Another merchant action has already started this reverse pickup." });
      return;
    }
    shipment = started;
    const [checkout] = await db.select().from(cashfreeCheckoutOrdersTable)
      .where(eq(cashfreeCheckoutOrdersTable.shopifyOrderId, claim.shopifyOrderId)).limit(1);
    const snapshot = checkout?.checkoutSnapshot as CheckoutSnapshot | undefined;
    const address = snapshot?.address;
    const customerEmail = snapshot?.email;
    const customerPhone = snapshot?.phone;
    if (
      !checkout ||
      !address?.recipient ||
      !address.street ||
      !address.city ||
      !address.state ||
      !address.postalCode ||
      address.countryCode?.toUpperCase() !== "IN" ||
      !customerEmail ||
      !customerPhone
    ) {
      throw new Error("The original checkout does not contain a complete India pickup address. Arrange this return manually.");
    }
    const items = await db.select().from(returnRequestItemsTable)
      .where(eq(returnRequestItemsTable.requestId, claim.id));
    if (!items.length || items.some((item) => !item.weightKg || Number(item.weightKg) <= 0)) {
      throw new Error("Product weights are unavailable for this return. Arrange the reverse pickup manually; no default weight was substituted.");
    }
    if (items.some((item) => item.currencyCode !== "INR" || !Number.isInteger(Number(item.unitPrice)))) {
      throw new Error("Shiprocket requires whole-rupee values for this return. Arrange the reverse pickup manually.");
    }
    const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);
    const totalWeightKg = items.reduce((sum, item) => sum + Number(item.weightKg) * item.quantity, 0);
    const subtotal = items.reduce((sum, item) => sum + Number(item.totalPrice), 0);
    if (!Number.isFinite(totalWeightKg) || totalWeightKg <= 0 || !Number.isInteger(subtotal)) {
      throw new Error("The return parcel details need manual review before Shiprocket can accept them.");
    }
    const packageDimensions = getConfiguredParcel();
    externalCreateAttempted = true;
    const result = await createShiprocketReturnOrder({
      orderId: shipment.externalReference,
      orderDate: new Date().toISOString().slice(0, 10),
      reason: claim.reason as "damaged_in_transit" | "defective_on_arrival",
      buyer: {
        name: address.recipient,
        street: address.street,
        ...(address.address2 ? { address2: address.address2 } : {}),
        city: address.city,
        state: address.state,
        postalCode: address.postalCode,
        countryName: address.countryName ?? "India",
        email: customerEmail,
        phone: customerPhone,
      },
      items: items.map((item) => ({
        name: item.title,
        sku: item.sku || `RET-${item.id.slice(0, 12)}`,
        units: item.quantity,
        sellingPrice: String(Math.round(Number(item.unitPrice))),
      })),
      subtotal: String(Math.round(subtotal)),
      weightKg: Math.round(totalWeightKg * 1000) / 1000,
      lengthCm: packageDimensions.lengthCm,
      breadthCm: packageDimensions.breadthCm,
      heightCm: Math.max(5, totalUnits * 5),
    });
    const [created] = await db.update(returnShipmentsTable)
      .set({
        shiprocketOrderId: result.orderId,
        shiprocketShipmentId: result.shipmentId,
        status: "awb_pending",
        updatedAt: new Date(),
      })
      .where(eq(returnShipmentsTable.id, shipment.id))
      .returning();
    shipment = created;
    const booking = await bookShiprocketPackage({
      shipmentId: result.shipmentId,
      international: false,
      isReturn: true,
    });
    const [awbAssigned] = await db.update(returnShipmentsTable)
      .set({
        awbCode: booking.awbCode,
        courierName: booking.courierName ?? "Shiprocket courier",
        trackingUrl: booking.trackingUrl,
        status: "pickup_pending",
        updatedAt: new Date(),
      })
      .where(eq(returnShipmentsTable.id, shipment.id))
      .returning();
    shipment = awbAssigned;
    await requestShiprocketPickup(result.shipmentId);
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.update(returnShipmentsTable)
        .set({
          status: "scheduled",
          pickupScheduledAt: now,
          lastError: null,
          updatedAt: now,
        })
        .where(eq(returnShipmentsTable.id, shipment!.id));
      await tx.update(returnRequestsTable)
        .set({ status: "pickup_scheduled", updatedAt: now })
        .where(eq(returnRequestsTable.id, claim.id));
      await tx.insert(returnTimelineTable).values({
        requestId: claim.id,
        actorType: "merchant",
        actorId,
        action: "reverse_pickup_scheduled",
        message: "The reverse pickup was booked with Shiprocket.",
      });
    });
    res.json(CreateShopifyAdminReturnShipmentResponse.parse({
      return: await getAdminClaimView(claim.id),
    }));
  } catch (error) {
    const isDefiniteRejection = !externalCreateAttempted || (!shipment?.shiprocketOrderId && error instanceof ShiprocketError &&
      typeof error.diagnostics.httpStatus === "number" &&
      [400, 401, 403, 422].includes(error.diagnostics.httpStatus));
    const details = cleanText(
      error instanceof ShiprocketError
        ? error.diagnostics.message
        : error instanceof Error
          ? error.message
          : "The reverse pickup needs manual review.",
      500,
    );
    await db.update(returnShipmentsTable)
      .set({
        status: isDefiniteRejection ? "booking_failed" : "manual_review",
        lastError: details,
        updatedAt: new Date(),
      })
      .where(eq(returnShipmentsTable.requestId, claim.id));
    logger.warn({
      returnId: claim.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
      providerStatus: error instanceof ShiprocketError ? error.diagnostics.httpStatus : undefined,
      reconciliationRequired: !isDefiniteRejection,
    }, "Reverse shipment needs attention");
    res.status(isDefiniteRejection ? 400 : 409).json({
      error: details || "The reverse pickup could not be confirmed. Check Shiprocket before retrying.",
    });
  }
});

router.post("/shopify/admin/returns/:returnId/refund", async (req, res): Promise<void> => {
  const params = CreateShopifyAdminReturnRefundParams.safeParse(req.params);
  const body = CreateShopifyAdminReturnRefundBody.safeParse(req.body);
  const actorId = getAuth(req).userId ?? null;
  if (!params.success || !body.success || !actorId) {
    res.status(400).json({ error: "Enter a valid refund amount." });
    return;
  }
  const claim = await loadClaimOrNotFound(params.data.returnId, res);
  if (!claim) return;
  const exceptionReason = cleanText(body.data.exceptionReason, 2000);
  if (!canInitiateReturnRefund(claim.status)) {
    res.status(409).json({ error: "Only an approved, open claim can be refunded." });
    return;
  }
  if (process.env.CASHFREE_ENVIRONMENT?.trim().toLowerCase() === "production" && process.env.RETURN_LIVE_REFUNDS_ENABLED !== "true") {
    res.status(409).json({ error: "Live refunds are disabled. Enable RETURN_LIVE_REFUNDS_ENABLED after verifying the Cashfree account and workflow." });
    return;
  }
  const checklist = await db.select().from(returnChecklistTable)
    .where(eq(returnChecklistTable.requestId, claim.id));
  const received = checklist.some((item) => item.itemKey === "warehouse_received" && item.completed);
  const inspected = checklist.some((item) => item.itemKey === "inspection_passed" && item.completed);
  const inspectionFailed = checklist.some((item) => item.itemKey === "inspection_failed" && item.completed);
  const claimedItems = await db.select().from(returnRequestItemsTable)
    .where(eq(returnRequestItemsTable.requestId, claim.id));
  const claimedTotal = Math.round(claimedItems.reduce((sum, item) => sum + Number(item.totalPrice), 0) * 100) / 100;
  if ((inspectionFailed || Math.abs(claimedTotal - body.data.amount) > 0.001) && exceptionReason.length < 8) {
    res.status(409).json({ error: "Record an authorized reason for a partial/different refund amount or a failed inspection." });
    return;
  }
  if ((!received || !inspected) && exceptionReason.length < 8) {
    res.status(409).json({ error: "Confirm warehouse receipt and a passing inspection first, or record an authorized exception." });
    return;
  }
  const [checkout] = await db.select().from(cashfreeCheckoutOrdersTable)
    .where(eq(cashfreeCheckoutOrdersTable.shopifyOrderId, claim.shopifyOrderId)).limit(1);
  if (
    !checkout?.cashfreeOrderId ||
    !checkout.shopifyOrderId ||
    !["paid", "refund_pending", "refunded"].includes(checkout.paymentStatus)
  ) {
    res.status(409).json({ error: "The original Cashfree payment could not be matched to this Shopify order." });
    return;
  }
  const amount = Math.round(body.data.amount * 100) / 100;
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    Math.round(body.data.amount * 100) / 100 !== body.data.amount ||
    amount > 1_000_000
  ) {
    res.status(400).json({ error: "Enter a positive refund amount." });
    return;
  }
  try {
    const providerOrder = await getCashfreeOrder(checkout.cashfreeOrderId);
    if (
      providerOrder.order_id !== checkout.cashfreeOrderId ||
      providerOrder.order_currency !== checkout.currencyCode ||
      providerOrder.order_status !== "PAID" ||
      Number(providerOrder.order_amount).toFixed(2) !== Number(checkout.totalAmount).toFixed(2)
    ) {
      res.status(409).json({ error: "Cashfree's order amount does not match the original checkout. Reconcile the payment before refunding." });
      return;
    }
    const paymentReference = await getCashfreePaymentReference(checkout.cashfreeOrderId);
    if (!paymentReference || !checkout.paymentReference || checkout.paymentReference !== paymentReference) {
      res.status(409).json({ error: "A successful Cashfree payment reference could not be verified." });
      return;
    }
    const providerRefunds = await getCashfreeRefunds(checkout.cashfreeOrderId);
    const localRefunds = await db.select().from(returnRefundsTable)
      .where(eq(returnRefundsTable.cashfreeOrderId, checkout.cashfreeOrderId));
    const pendingForClaim = localRefunds.find((refund) =>
      refund.requestId === claim.id &&
      ["initiating", "pending", "on_hold", "reconciliation_required"].includes(refund.status),
    );
    if (pendingForClaim && Math.abs(Number(pendingForClaim.amount) - amount) > 0.001) {
      res.status(409).json({ error: "A refund for this claim is already being reconciled. Refresh that refund before requesting another amount." });
      return;
    }
    let refundRecord = pendingForClaim;
    if (refundRecord) {
      // Never POST again merely because a provider read is delayed or unavailable.
      const reconciled = await reconcileReturnRefund(refundRecord.id);
      if (!reconciled) {
        res.status(409).json({ error: "The existing refund has not been found by Cashfree yet. Check Cashfree using its saved refund ID; do not initiate another refund." });
        return;
      }
    } else {
      const refundId = `RET${randomInt(0, 2 ** 31).toString(16)}${Date.now().toString(36)}`.slice(0, 40);
      const idempotencyKey = randomUUID();
      const createdRow = await db.transaction(async (tx) => {
        // Serialize reservations across ALL claims belonging to this payment.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${checkout.cashfreeOrderId}, 0))`);
        const [locked] = await tx.select().from(returnRequestsTable)
          .where(eq(returnRequestsTable.id, claim.id)).limit(1).for("update");
        if (!locked || !canInitiateReturnRefund(locked.status)) throw new Error("REFUND_ALREADY_RESERVED");
        const ledger = await tx.select().from(returnRefundsTable)
          .where(eq(returnRefundsTable.cashfreeOrderId, checkout.cashfreeOrderId));
        if (ledger.some((entry) => entry.requestId === claim.id &&
            !["rejected", "cancelled"].includes(entry.status))) throw new Error("REFUND_ALREADY_RESERVED");
        const available = remainingRefundBalance({
          paidAmount: checkout.totalAmount, providerRefunds, localRefunds: ledger,
        });
        if (refundMinorUnits(amount) > available) throw new Error("REFUND_BALANCE_EXCEEDED");
        const [created] = await tx.insert(returnRefundsTable).values({
          requestId: claim.id,
          cashfreeOrderId: checkout.cashfreeOrderId,
          cashfreePaymentReference: paymentReference,
          refundId, idempotencyKey,
          amount: amount.toFixed(2),
          currencyCode: checkout.currencyCode,
          status: "initiating",
          exceptionReason: exceptionReason || null,
          initiatedBy: actorId,
        }).returning();
        await tx.update(returnRequestsTable)
          .set({ status: "refund_pending", updatedAt: new Date() })
          .where(eq(returnRequestsTable.id, claim.id));
        return created;
      });
      refundRecord = createdRow;
      await timeline(
        claim.id,
        "merchant",
        actorId,
        "refund_initiated",
        `A refund of ${amount.toFixed(2)} ${checkout.currencyCode} was requested. Completion is not yet confirmed.`,
      );
      await createCashfreeRefund({
        orderId: checkout.cashfreeOrderId,
        refundId,
        amount: amount.toFixed(2),
        note: `Chenetha damage claim ${requestCode(claim.id)}`,
        idempotencyKey,
      });
    }
    if (!refundRecord) {
      res.status(409).json({ error: "The refund record could not be prepared. Check Cashfree before retrying." });
      return;
    }
    await reconcileReturnRefund(refundRecord.id);
    res.json(CreateShopifyAdminReturnRefundResponse.parse({
      return: await getAdminClaimView(claim.id),
    }));
  } catch (error) {
    if (error instanceof Error && ["REFUND_ALREADY_RESERVED", "REFUND_BALANCE_EXCEEDED"].includes(error.message)) {
      res.status(409).json({ error: error.message === "REFUND_ALREADY_RESERVED"
        ? "A refund was already reserved for this claim. Refresh its status before taking further action."
        : "The amount exceeds the verified remaining refundable balance." });
      return;
    }
    logger.error({
      returnId: claim.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
      cashfreeStatus: error instanceof CashfreeError ? error.upstreamStatus : undefined,
    }, "Cashfree return refund could not be verified");
    if (error instanceof CashfreeError) {
      res.status(error.upstreamStatus === 400 || error.upstreamStatus === 422 ? 400 : 503)
        .json({ error: "Cashfree could not confirm the refund. Check the refund status before retrying." });
      return;
    }
    res.status(503).json({ error: "Cashfree could not confirm the refund. Check the refund status before retrying." });
  }
});

router.post("/shopify/admin/returns/:returnId/refunds/:refundRecordId/refresh", async (req, res): Promise<void> => {
  const params = RefreshShopifyAdminReturnRefundParams.safeParse(req.params);
  if (!params.success) {
    res.status(404).json({ error: "The refund could not be found." });
    return;
  }
  const claim = await loadClaimOrNotFound(params.data.returnId, res);
  if (!claim) return;
  const [refund] = await db.select().from(returnRefundsTable)
    .where(and(
      eq(returnRefundsTable.id, params.data.refundRecordId),
      eq(returnRefundsTable.requestId, claim.id),
    )).limit(1);
  if (!refund) {
    res.status(404).json({ error: "The refund could not be found." });
    return;
  }
  try {
    const providerRefund = await getCashfreeRefund(refund.cashfreeOrderId, refund.refundId);
    if (!providerRefund) {
      res.status(409).json({ error: "Cashfree has not returned this refund yet. Do not start a second refund." });
      return;
    }
    await reconcileReturnRefund(refund.id);
    res.json(RefreshShopifyAdminReturnRefundResponse.parse({
      return: await getAdminClaimView(claim.id),
    }));
  } catch (error) {
    logger.error({
      returnId: claim.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
    }, "Cashfree refund status refresh failed");
    res.status(503).json({ error: "The refund status could not be checked just now." });
  }
});

export default router;
