import { eq } from "drizzle-orm";
import {
  cashfreeCheckoutOrdersTable,
  checkoutShipmentPackagesTable,
  db,
} from "@workspace/db";
import {
  advanceShipmentLifecycle,
  isShipmentBookedOrBeyond,
  isShipmentProgressStatus,
  normalizeShipmentLifecycleStatus,
  shipmentLifecycleFromTracking,
  type ShipmentLifecycleStatus,
} from "./shipmentLifecycle";
import {
  getShiprocketTracking,
  mergeShiprocketTrackingSnapshot,
  type ShiprocketTracking,
} from "./shiprocketClient";
import { syncShopifyShipmentTracking } from "./shopifyShipmentTracking";

export type StoredShipmentTracking = ShiprocketTracking & {
  shipmentStatus: ShipmentLifecycleStatus;
};

const refreshesInFlight = new Map<string, Promise<StoredShipmentTracking | null>>();

function confirmedCourierMismatch(
  current: typeof checkoutShipmentPackagesTable.$inferSelect,
  courierId: string | null,
  courierName: string | null,
): boolean {
  if (courierId) return courierId !== current.courierId;
  if (current.confirmedCourierId) {
    return current.confirmedCourierId !== current.courierId;
  }
  const expectedName = current.confirmedCourierName ?? current.courierName;
  return Boolean(
    courierName &&
    courierName.trim().toLowerCase() !== expectedName.trim().toLowerCase(),
  );
}

async function refreshShipment(
  shipmentPackageId: string,
  expectedAwbCode: string,
  requestedAt: number,
): Promise<StoredShipmentTracking | null> {
  const tracking = await db.transaction(async (tx) => {
    const [current] = await tx.select()
      .from(checkoutShipmentPackagesTable)
      .where(eq(checkoutShipmentPackagesTable.id, shipmentPackageId))
      .limit(1)
      .for("update");
    if (
      !current ||
      current.isActive !== true ||
      !current.awbCode ||
      current.awbCode.toUpperCase() !== expectedAwbCode.toUpperCase() ||
      !isShipmentBookedOrBeyond(current.status)
    ) return null;

    // Another instance may have completed the same refresh while this request
    // waited for the row lock. Return that saved snapshot instead of querying twice.
    if (
      current.trackingUpdatedAt &&
      current.trackingUpdatedAt.getTime() >= requestedAt
    ) {
      const events = current.trackingEvents ?? [];
      const latestStatusCode = [...events].reverse().find((event) => event.statusCode)?.statusCode ?? null;
      return {
        status: current.trackingStatus ?? "Tracking update unavailable",
        statusCode: latestStatusCode,
        awbCode: current.awbCode,
        courierId: current.courierId,
        courierName: current.courierName,
        trackingUrl: current.trackingUrl,
        estimatedDeliveryAt: current.estimatedDeliveryAt?.toISOString() ?? null,
        events,
        shipmentStatus: normalizeShipmentLifecycleStatus(current.status) ?? "booked",
      };
    }

    const [checkout] = await tx.select()
      .from(cashfreeCheckoutOrdersTable)
      .where(eq(cashfreeCheckoutOrdersTable.id, current.checkoutOrderId))
      .limit(1)
      .for("update");
    if (
      !checkout ||
      checkout.paymentStatus !== "paid" ||
      !checkout.shopifyOrderId ||
      ["refund_pending", "refunded"].includes(checkout.status)
    ) return null;

    // The lookup is read-only and uses only an AWB already stored on this active shipment.
    const incoming = await getShiprocketTracking(current.awbCode);
    const merged = mergeShiprocketTrackingSnapshot({
      status: current.trackingStatus,
      events: current.trackingEvents ?? [],
    }, incoming);
    const incomingLifecycle = shipmentLifecycleFromTracking(
      merged.status,
      incoming.statusCode,
    );
    const hasConfirmedAwb = Boolean(current.awbCode);
    const lifecycleStatus = advanceShipmentLifecycle(
      current.status,
      incomingLifecycle,
      hasConfirmedAwb,
    );
    if (isShipmentProgressStatus(incomingLifecycle) && !hasConfirmedAwb) return null;

    const trackingUrl = incoming.trackingUrl ?? current.trackingUrl;
    const mismatch = confirmedCourierMismatch(current, incoming.courierId, incoming.courierName);
    const estimatedDeliveryAt = incoming.estimatedDeliveryAt
      ? new Date(incoming.estimatedDeliveryAt)
      : current.estimatedDeliveryAt;
    const now = new Date();
    await tx.update(checkoutShipmentPackagesTable)
      .set({
        status: lifecycleStatus,
        confirmedCourierId: incoming.courierId ?? current.confirmedCourierId,
        confirmedCourierName: incoming.courierName ?? current.confirmedCourierName,
        reconciliationRequired: current.reconciliationRequired || mismatch,
        reconciliationMessage: mismatch
          ? "Carrier tracking confirms a courier that differs from the paid quote. Keep the existing AWB and review the booking; do not change the customer charge."
          : current.reconciliationMessage,
        trackingStatus: merged.status,
        trackingEvents: merged.events,
        trackingUrl,
        estimatedDeliveryAt,
        trackingUpdatedAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(checkoutShipmentPackagesTable.id, current.id));
    if (mismatch) {
      await tx.update(cashfreeCheckoutOrdersTable)
        .set({
          status: "reconciliation_required",
          lastError: "Carrier tracking differs from the saved shipping quote; merchant review is required.",
          updatedAt: now,
        })
        .where(eq(cashfreeCheckoutOrdersTable.id, checkout.id));
    }

    return {
      ...incoming,
      status: merged.status,
      shipmentStatus: lifecycleStatus,
      awbCode: current.awbCode,
      courierId: incoming.courierId ?? current.confirmedCourierId ?? current.courierId,
      courierName: incoming.courierName ?? current.confirmedCourierName ?? current.courierName,
      trackingUrl,
      estimatedDeliveryAt: estimatedDeliveryAt?.toISOString() ?? null,
      events: merged.events,
    };
  });
  if (tracking) await syncShopifyShipmentTracking(shipmentPackageId);
  return tracking;
}

/**
 * Coalesces overlapping refresh requests for the same shipment. The database row
 * lock also protects separate server instances from refreshing concurrently.
 */
export function refreshStoredShipmentTracking(
  shipmentPackageId: string,
  expectedAwbCode: string,
): Promise<StoredShipmentTracking | null> {
  const existing = refreshesInFlight.get(shipmentPackageId);
  if (existing) return existing;

  const refresh = refreshShipment(shipmentPackageId, expectedAwbCode, Date.now())
    .finally(() => refreshesInFlight.delete(shipmentPackageId));
  refreshesInFlight.set(shipmentPackageId, refresh);
  return refresh;
}

export async function persistStoredShipmentTracking(
  shipmentPackageId: string,
  incoming: ShiprocketTracking,
  expected: { awbCode?: string | null; shipmentId?: string | null; orderId?: string | null },
): Promise<StoredShipmentTracking | null> {
  const tracking = await db.transaction(async (tx) => {
    const [current] = await tx.select()
      .from(checkoutShipmentPackagesTable)
      .where(eq(checkoutShipmentPackagesTable.id, shipmentPackageId))
      .limit(1)
      .for("update");
    if (!current) return null;
    if (current.isActive === false) return null;
    if (expected.awbCode && current.awbCode && current.awbCode.toUpperCase() !== expected.awbCode.toUpperCase()) {
      return null;
    }
    if (expected.shipmentId && current.shiprocketShipmentId &&
        current.shiprocketShipmentId !== expected.shipmentId) return null;
    if (expected.orderId && current.shiprocketOrderId &&
        current.shiprocketOrderId !== expected.orderId) return null;

    const [checkout] = await tx.select()
      .from(cashfreeCheckoutOrdersTable)
      .where(eq(cashfreeCheckoutOrdersTable.id, current.checkoutOrderId))
      .limit(1)
      .for("update");
    if (
      !checkout ||
      checkout.paymentStatus !== "paid" ||
      !checkout.shopifyOrderId ||
      ["refund_pending", "refunded"].includes(checkout.status)
    ) return null;

    const merged = mergeShiprocketTrackingSnapshot({
      status: current.trackingStatus,
      events: current.trackingEvents ?? [],
    }, incoming);
    const incomingLifecycle = shipmentLifecycleFromTracking(
      merged.status,
      incoming.statusCode,
    );
    const hasConfirmedAwb = Boolean(current.awbCode || incoming.awbCode);
    const lifecycleStatus = advanceShipmentLifecycle(
      current.status,
      incomingLifecycle,
      hasConfirmedAwb,
    );
    if (isShipmentProgressStatus(incomingLifecycle) && !hasConfirmedAwb) return null;
    const trackingUrl = incoming.trackingUrl ?? current.trackingUrl;
    const mismatch = confirmedCourierMismatch(current, incoming.courierId, incoming.courierName);
    const estimatedDeliveryAt = incoming.estimatedDeliveryAt
      ? new Date(incoming.estimatedDeliveryAt)
      : current.estimatedDeliveryAt;
    const now = new Date();
    await tx.update(checkoutShipmentPackagesTable)
      .set({
        awbCode: current.awbCode ?? (incoming.awbCode || null),
        status: lifecycleStatus,
        confirmedCourierId: incoming.courierId ?? current.confirmedCourierId,
        confirmedCourierName: incoming.courierName ?? current.confirmedCourierName,
        reconciliationRequired: current.reconciliationRequired || mismatch,
        reconciliationMessage: mismatch
          ? "Carrier tracking confirms a courier that differs from the paid quote. Keep the existing AWB and review the booking; do not change the customer charge."
          : current.reconciliationMessage,
        trackingStatus: merged.status,
        trackingEvents: merged.events,
        trackingUrl,
        estimatedDeliveryAt,
        trackingUpdatedAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(checkoutShipmentPackagesTable.id, current.id));
    if (mismatch) {
      await tx.update(cashfreeCheckoutOrdersTable)
        .set({
          status: "reconciliation_required",
          lastError: "Carrier tracking differs from the saved shipping quote; merchant review is required.",
          updatedAt: now,
        })
        .where(eq(cashfreeCheckoutOrdersTable.id, checkout.id));
    }

    return {
      ...incoming,
      status: merged.status,
      shipmentStatus: lifecycleStatus,
      awbCode: incoming.awbCode || current.awbCode || "",
      courierId: incoming.courierId ?? current.confirmedCourierId ?? current.courierId,
      courierName: incoming.courierName ?? current.confirmedCourierName ?? current.courierName,
      trackingUrl,
      estimatedDeliveryAt: estimatedDeliveryAt?.toISOString() ?? null,
      events: merged.events,
    };
  });
  if (tracking) await syncShopifyShipmentTracking(shipmentPackageId);
  return tracking;
}

export function isRefreshableShipmentStatus(status: string | null | undefined): boolean {
  const normalized = normalizeShipmentLifecycleStatus(status);
  return Boolean(normalized && isShipmentBookedOrBeyond(normalized));
}
