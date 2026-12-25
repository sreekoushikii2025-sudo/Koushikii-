ALTER TABLE cashfree_checkout_shipment_packages
  ADD COLUMN IF NOT EXISTS quote_inputs jsonb,
  ADD COLUMN IF NOT EXISTS confirmed_courier_id text,
  ADD COLUMN IF NOT EXISTS confirmed_courier_name text,
  ADD COLUMN IF NOT EXISTS reconciliation_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reconciliation_message text,
  ADD COLUMN IF NOT EXISTS shopify_tracking_sync_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS shopify_tracking_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS shopify_tracking_fingerprint text,
  ADD COLUMN IF NOT EXISTS shopify_tracking_sync_error text;
