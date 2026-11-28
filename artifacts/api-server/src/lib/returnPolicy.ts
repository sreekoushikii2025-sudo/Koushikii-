/** Money is compared in integer paise, never by adding floating-point rupees. */
export function refundMinorUnits(value: string | number): number {
  const text = String(value);
  if (!/^\d+(?:\.\d{1,4})?$/.test(text)) throw new Error("INVALID_REFUND_AMOUNT");
  const [whole, fraction = ""] = text.split(".");
  if (/[1-9]/.test(fraction.slice(2))) throw new Error("INVALID_REFUND_AMOUNT");
  const amount = Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, "0"));
  if (!Number.isSafeInteger(amount)) throw new Error("INVALID_REFUND_AMOUNT");
  return amount;
}

export function normalizeReturnRefundStatus(status: string) {
  switch (status.toUpperCase()) {
    case "SUCCESS": return "success";
    case "PENDING":
    case "PENDING_APPROVAL": return "pending";
    case "REJECTED": return "rejected";
    case "CANCELLED": return "cancelled";
    case "ONHOLD": return "on_hold";
    default: return "reconciliation_required";
  }
}

export function refundReservesBalance(status: string): boolean {
  return !["rejected", "cancelled"].includes(status.toLowerCase());
}

export function remainingRefundBalance(input: {
  paidAmount: string;
  providerRefunds: Array<{ refund_id: string; refund_amount: number; refund_status: string }>;
  localRefunds: Array<{ refundId: string; amount: string; status: string }>;
}): number {
  const known = new Set(input.providerRefunds.map((refund) => refund.refund_id));
  const reserved = input.providerRefunds
    .filter((refund) => refundReservesBalance(refund.refund_status))
    .reduce((sum, refund) => sum + refundMinorUnits(refund.refund_amount), 0);
  const localOnly = input.localRefunds
    .filter((refund) => !known.has(refund.refundId) && refundReservesBalance(refund.status))
    .reduce((sum, refund) => sum + refundMinorUnits(refund.amount), 0);
  return Math.max(0, refundMinorUnits(input.paidAmount) - reserved - localOnly);
}

export function canBookReturn(status: string): boolean {
  return status === "approved";
}

export function canInitiateReturnRefund(status: string): boolean {
  return [
    "approved", "pickup_scheduled", "return_in_transit", "carrier_delivered",
    "awaiting_inspection", "inspection_failed", "ready_for_refund", "refund_pending",
    "reconciliation_required",
  ].includes(status);
}

export function checklistTransition(
  status: string,
  itemKey: string,
  warehouseReceived: boolean,
): string {
  if (itemKey === "close_return") {
    if (status !== "refunded") throw new Error("A successful refund is required before closing this return.");
    return "closed";
  }
  if (itemKey === "customer_notified") return status;
  if (!canInitiateReturnRefund(status) || ["refund_pending", "reconciliation_required"].includes(status)) {
    throw new Error("This claim is not ready for a warehouse or inspection update.");
  }
  if (itemKey === "warehouse_received") return "awaiting_inspection";
  if (!warehouseReceived) throw new Error("Record warehouse receipt before inspecting the returned product.");
  if (itemKey === "inspection_passed") return "ready_for_refund";
  if (itemKey === "inspection_failed") return "inspection_failed";
  throw new Error("The checklist step is invalid.");
}
