ALTER TABLE cashfree_checkout_orders
  ADD COLUMN IF NOT EXISTS meta_marketing_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS meta_purchase_status text NOT NULL DEFAULT 'not_eligible',
  ADD COLUMN IF NOT EXISTS meta_purchase_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS meta_purchase_event jsonb;
