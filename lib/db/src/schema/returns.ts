import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const returnRequestStatuses = [
  "awaiting_evidence",
  "under_review",
  "approved",
  "rejected",
  "pickup_scheduled",
  "return_in_transit",
  "carrier_delivered",
  "awaiting_inspection",
  "inspection_failed",
  "ready_for_refund",
  "refund_pending",
  "refunded",
  "reconciliation_required",
  "closed",
] as const;
export type ReturnRequestStatus = typeof returnRequestStatuses[number];

export const returnRequestsTable = pgTable("return_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestKey: uuid("request_key").notNull().unique(),
  shopifyOrderId: text("shopify_order_id").notNull(),
  orderRef: text("order_ref").notNull(),
  shopifyOrderName: text("shopify_order_name").notNull(),
  shopperUserId: text("shopper_user_id").notNull(),
  customerEmail: text("customer_email").notNull(),
  reason: text("reason").notNull(),
  details: text("details"),
  status: text("status").notNull().default("awaiting_evidence"),
  deliveryConfirmedAt: timestamp("delivery_confirmed_at", { withTimezone: true }).notNull(),
  evidenceDueAt: timestamp("evidence_due_at", { withTimezone: true }).notNull(),
  evidenceReceivedAt: timestamp("evidence_received_at", { withTimezone: true }),
  evidenceReceivedBy: text("evidence_received_by"),
  decisionReason: text("decision_reason"),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_requests_reason_check", sql`${table.reason} in ('damaged_in_transit', 'defective_on_arrival')`),
  check("return_requests_status_check", sql`${table.status} in (
    'awaiting_evidence', 'under_review', 'approved', 'rejected', 'pickup_scheduled',
    'return_in_transit', 'carrier_delivered', 'awaiting_inspection', 'inspection_failed',
    'ready_for_refund', 'refund_pending', 'refunded', 'reconciliation_required', 'closed'
  )`),
  index("return_requests_shopify_order_idx").on(table.shopifyOrderId, table.createdAt),
  index("return_requests_shopper_idx").on(table.shopperUserId, table.createdAt),
  index("return_requests_status_idx").on(table.status, table.createdAt),
]);

export const returnRequestItemsTable = pgTable("return_request_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }),
  shopifyLineItemId: text("shopify_line_item_id").notNull(),
  title: text("title").notNull(),
  variantTitle: text("variant_title"),
  sku: text("sku"),
  customProductId: text("custom_product_id"),
  quantity: integer("quantity").notNull(),
  unitPrice: numeric("unit_price", { precision: 16, scale: 4 }).notNull(),
  totalPrice: numeric("total_price", { precision: 16, scale: 4 }).notNull(),
  currencyCode: text("currency_code").notNull(),
  imageUrl: text("image_url"),
  weightKg: numeric("weight_kg", { precision: 12, scale: 6 }),
  activeDeduplicationKey: text("active_deduplication_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_request_items_quantity_check", sql`${table.quantity} > 0`),
  check("return_request_items_price_check", sql`${table.unitPrice} >= 0 and ${table.totalPrice} >= 0`),
  check("return_request_items_weight_check", sql`${table.weightKg} is null or ${table.weightKg} > 0`),
  uniqueIndex("return_request_items_active_dedup_idx").on(table.activeDeduplicationKey),
  uniqueIndex("return_request_items_request_line_idx").on(table.requestId, table.shopifyLineItemId),
  index("return_request_items_request_idx").on(table.requestId),
]);

export const returnEvidenceTable = pgTable("return_evidence", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }),
  evidenceType: text("evidence_type").notNull().default("unboxing_video"),
  status: text("status").notNull().default("awaiting"),
  receivedVia: text("received_via"),
  note: text("note"),
  receivedBy: text("received_by"),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_evidence_type_check", sql`${table.evidenceType} in ('unboxing_video', 'photos')`),
  check("return_evidence_status_check", sql`${table.status} in ('awaiting', 'received', 'not_applicable')`),
  index("return_evidence_request_idx").on(table.requestId, table.createdAt),
]);

export const returnChecklistTable = pgTable("return_checklist", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }),
  itemKey: text("item_key").notNull(),
  completed: boolean("completed").notNull().default(false),
  note: text("note"),
  completedBy: text("completed_by"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_checklist_item_key_check", sql`${table.itemKey} in (
    'evidence_received', 'warehouse_received', 'inspection_passed',
    'inspection_failed', 'customer_notified', 'close_return'
  )`),
  uniqueIndex("return_checklist_request_item_idx").on(table.requestId, table.itemKey),
  index("return_checklist_request_idx").on(table.requestId),
]);

export const returnInspectionsTable = pgTable("return_inspections", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }).unique(),
  outcome: text("outcome").notNull(),
  notes: text().notNull(),
  inspectedBy: text("inspected_by").notNull(),
  inspectedAt: timestamp("inspected_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_inspections_outcome_check", sql`${table.outcome} in ('pass', 'fail')`),
]);

export const returnShipmentsTable = pgTable("return_shipments", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }).unique(),
  externalReference: text("external_reference").notNull().unique(),
  shiprocketOrderId: text("shiprocket_order_id").unique(),
  shiprocketShipmentId: text("shiprocket_shipment_id").unique(),
  awbCode: text("awb_code").unique(),
  courierName: text("courier_name"),
  trackingUrl: text("tracking_url"),
  manifestUrl: text("manifest_url"),
  status: text("status").notNull().default("not_started"),
  trackingStatus: text("tracking_status"),
  trackingEvents: jsonb("tracking_events")
    .$type<Array<{ occurredAt: string | null; status: string; description: string; location: string | null; statusCode?: string | null }>>()
    .notNull()
    .default([]),
  estimatedDeliveryAt: timestamp("estimated_delivery_at", { withTimezone: true }),
  lastError: text("last_error"),
  bookingAttemptedAt: timestamp("booking_attempted_at", { withTimezone: true }),
  pickupScheduledAt: timestamp("pickup_scheduled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_shipments_status_check", sql`${table.status} in (
    'not_started', 'creating', 'created', 'awb_pending', 'pickup_pending',
    'scheduled', 'in_transit', 'delivered', 'booking_failed', 'manual_review'
  )`),
  index("return_shipments_status_idx").on(table.status, table.updatedAt),
  index("return_shipments_awb_idx").on(table.awbCode),
]);

export const returnRefundsTable = pgTable("return_refunds", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }),
  cashfreeOrderId: text("cashfree_order_id").notNull(),
  cashfreePaymentReference: text("cashfree_payment_reference").notNull(),
  refundId: text("refund_id").notNull().unique(),
  cashfreeRefundId: text("cashfree_refund_id"),
  idempotencyKey: uuid("idempotency_key").notNull().unique(),
  amount: numeric("amount", { precision: 16, scale: 4 }).notNull(),
  currencyCode: text("currency_code").notNull(),
  status: text("status").notNull().default("initiating"),
  providerStatus: text("provider_status"),
  refundArn: text("refund_arn"),
  exceptionReason: text("exception_reason"),
  initiatedBy: text("initiated_by").notNull(),
  initiatedAt: timestamp("initiated_at", { withTimezone: true }).notNull().defaultNow(),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_refunds_amount_check", sql`${table.amount} > 0`),
  check("return_refunds_status_check", sql`${table.status} in (
    'initiating', 'pending', 'success', 'rejected', 'cancelled', 'on_hold', 'reconciliation_required'
  )`),
  index("return_refunds_request_idx").on(table.requestId, table.createdAt),
  index("return_refunds_cashfree_order_idx").on(table.cashfreeOrderId),
]);

export const returnTimelineTable = pgTable("return_timeline", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => returnRequestsTable.id, { onDelete: "cascade" }),
  eventKey: text("event_key").unique(),
  actorType: text("actor_type").notNull(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("return_timeline_actor_type_check", sql`${table.actorType} in ('shopper', 'merchant', 'system', 'provider')`),
  index("return_timeline_request_idx").on(table.requestId, table.createdAt),
]);

export type ReturnRequest = typeof returnRequestsTable.$inferSelect;
export type ReturnRequestItem = typeof returnRequestItemsTable.$inferSelect;
export type ReturnShipment = typeof returnShipmentsTable.$inferSelect;
export type ReturnRefund = typeof returnRefundsTable.$inferSelect;
