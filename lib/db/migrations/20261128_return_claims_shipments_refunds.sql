CREATE TABLE IF NOT EXISTS return_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key uuid NOT NULL UNIQUE,
  shopify_order_id text NOT NULL,
  order_ref text NOT NULL,
  shopify_order_name text NOT NULL,
  shopper_user_id text NOT NULL,
  customer_email text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('damaged_in_transit', 'defective_on_arrival')),
  details text,
  status text NOT NULL DEFAULT 'awaiting_evidence'
    CHECK (status IN (
      'awaiting_evidence', 'under_review', 'approved', 'rejected', 'pickup_scheduled',
      'return_in_transit', 'carrier_delivered', 'awaiting_inspection', 'inspection_failed',
      'ready_for_refund', 'refund_pending', 'refunded', 'reconciliation_required', 'closed'
    )),
  delivery_confirmed_at timestamptz NOT NULL,
  evidence_due_at timestamptz NOT NULL,
  evidence_received_at timestamptz,
  evidence_received_by text,
  decision_reason text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_requests_shopify_order_idx
  ON return_requests (shopify_order_id, created_at);
CREATE INDEX IF NOT EXISTS return_requests_shopper_idx
  ON return_requests (shopper_user_id, created_at);
CREATE INDEX IF NOT EXISTS return_requests_status_idx
  ON return_requests (status, created_at);

CREATE TABLE IF NOT EXISTS return_request_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  shopify_line_item_id text NOT NULL,
  title text NOT NULL,
  variant_title text,
  sku text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(16, 4) NOT NULL CHECK (unit_price >= 0),
  total_price numeric(16, 4) NOT NULL CHECK (total_price >= 0),
  currency_code text NOT NULL,
  image_url text,
  weight_kg numeric(12, 6) CHECK (weight_kg IS NULL OR weight_kg > 0),
  active_deduplication_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, shopify_line_item_id)
);
CREATE INDEX IF NOT EXISTS return_request_items_request_idx ON return_request_items (request_id);

CREATE TABLE IF NOT EXISTS return_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  evidence_type text NOT NULL DEFAULT 'unboxing_video'
    CHECK (evidence_type IN ('unboxing_video', 'photos')),
  status text NOT NULL DEFAULT 'awaiting'
    CHECK (status IN ('awaiting', 'received', 'not_applicable')),
  received_via text,
  note text,
  received_by text,
  received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_evidence_request_idx ON return_evidence (request_id, created_at);

CREATE TABLE IF NOT EXISTS return_checklist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  item_key text NOT NULL
    CHECK (item_key IN (
      'evidence_received', 'warehouse_received', 'inspection_passed',
      'inspection_failed', 'customer_notified', 'close_return'
    )),
  completed boolean NOT NULL DEFAULT false,
  note text,
  completed_by text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, item_key)
);
CREATE INDEX IF NOT EXISTS return_checklist_request_idx ON return_checklist (request_id);

CREATE TABLE IF NOT EXISTS return_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES return_requests(id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('pass', 'fail')),
  notes text NOT NULL,
  inspected_by text NOT NULL,
  inspected_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS return_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES return_requests(id) ON DELETE CASCADE,
  external_reference text NOT NULL UNIQUE,
  shiprocket_order_id text UNIQUE,
  shiprocket_shipment_id text UNIQUE,
  awb_code text UNIQUE,
  courier_name text,
  tracking_url text,
  manifest_url text,
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN (
      'not_started', 'creating', 'created', 'awb_pending', 'pickup_pending',
      'scheduled', 'in_transit', 'delivered', 'booking_failed', 'manual_review'
    )),
  tracking_status text,
  tracking_events jsonb NOT NULL DEFAULT '[]'::jsonb,
  estimated_delivery_at timestamptz,
  last_error text,
  booking_attempted_at timestamptz,
  pickup_scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_shipments_status_idx ON return_shipments (status, updated_at);

CREATE TABLE IF NOT EXISTS return_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  cashfree_order_id text NOT NULL,
  cashfree_payment_reference text NOT NULL,
  refund_id text NOT NULL UNIQUE,
  cashfree_refund_id text,
  idempotency_key uuid NOT NULL UNIQUE,
  amount numeric(16, 4) NOT NULL CHECK (amount > 0),
  currency_code text NOT NULL,
  status text NOT NULL DEFAULT 'initiating'
    CHECK (status IN (
      'initiating', 'pending', 'success', 'rejected', 'cancelled', 'on_hold', 'reconciliation_required'
    )),
  provider_status text,
  refund_arn text,
  exception_reason text,
  initiated_by text NOT NULL,
  initiated_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_refunds_request_idx ON return_refunds (request_id, created_at);
CREATE INDEX IF NOT EXISTS return_refunds_cashfree_order_idx ON return_refunds (cashfree_order_id);

CREATE TABLE IF NOT EXISTS return_timeline (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE CASCADE,
  event_key text UNIQUE,
  actor_type text NOT NULL CHECK (actor_type IN ('shopper', 'merchant', 'system', 'provider')),
  actor_id text,
  action text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_timeline_request_idx ON return_timeline (request_id, created_at);
