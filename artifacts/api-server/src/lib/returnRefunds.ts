import { and, eq, notInArray } from "drizzle-orm";
import { db, returnRefundsTable, returnRequestsTable, returnRequestItemsTable, returnTimelineTable } from "@workspace/db";
import { getCashfreeRefund } from "./cashfreeClient";
import { normalizeReturnRefundStatus, refundMinorUnits } from "./returnPolicy";

/** Fetch the provider record; a signed notification alone cannot prove amount or identity. */
export async function reconcileReturnRefund(refundRecordId: string) {
  const [row] = await db.select().from(returnRefundsTable)
    .where(eq(returnRefundsTable.id, refundRecordId)).limit(1);
  if (!row) return null;
  const provider = await getCashfreeRefund(row.cashfreeOrderId, row.refundId);
  if (!provider) return null;
  if (
    refundMinorUnits(provider.refund_amount) !== refundMinorUnits(row.amount) ||
    provider.refund_currency !== row.currencyCode
  ) throw new Error("CASHFREE_REFUND_AMOUNT_OR_CURRENCY_MISMATCH");

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(returnRefundsTable)
      .where(eq(returnRefundsTable.id, row.id)).limit(1).for("update");
    if (!current) return null;
    // Late pending/cancelled events must never reverse a verified success.
    if (current.status === "success") return current;
    const status = normalizeReturnRefundStatus(provider.refund_status);
    const now = new Date();
    const [updated] = await tx.update(returnRefundsTable).set({
      status,
      providerStatus: provider.refund_status,
      cashfreeRefundId: provider.cf_refund_id === undefined ? current.cashfreeRefundId : String(provider.cf_refund_id),
      refundArn: provider.refund_arn ?? current.refundArn,
      lastCheckedAt: now,
      updatedAt: now,
    }).where(eq(returnRefundsTable.id, row.id)).returning();
    const requestStatus = status === "success" ? "refunded"
      : ["rejected", "cancelled"].includes(status) ? "ready_for_refund"
        : status === "reconciliation_required" ? "reconciliation_required" : "refund_pending";
    await tx.update(returnRequestsTable).set({ status: requestStatus, updatedAt: now })
      .where(and(
        eq(returnRequestsTable.id, row.requestId),
        notInArray(returnRequestsTable.status, ["closed", "rejected", "refunded"]),
      ));
    if (status === "success") {
      await tx.update(returnRequestItemsTable).set({ activeDeduplicationKey: null })
        .where(eq(returnRequestItemsTable.requestId, row.requestId));
    }
    await tx.insert(returnTimelineTable).values({
      requestId: row.requestId,
      actorType: "provider",
      actorId: "cashfree",
      action: `refund_${status}`,
      message: status === "success"
        ? "Your refund was confirmed successful by the payment provider."
        : ["rejected", "cancelled"].includes(status)
          ? "Your refund could not be completed. Chenetha will review the next step."
          : "Your refund is being processed. Completion has not yet been confirmed.",
      eventKey: `cashfree-refund:${row.refundId}:${status}`,
    }).onConflictDoNothing();
    return updated;
  });
}
