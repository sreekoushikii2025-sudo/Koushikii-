CREATE TABLE IF NOT EXISTS catalog_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  category_type text NOT NULL,
  product_field text NOT NULL,
  parent_id uuid REFERENCES catalog_categories(id) ON DELETE RESTRICT,
  description text,
  image_url text,
  display_order integer NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  legacy_values jsonb NOT NULL DEFAULT '[]'::jsonb,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS catalog_categories_parent_order_idx
  ON catalog_categories(parent_id, display_order);
CREATE INDEX IF NOT EXISTS catalog_categories_type_status_idx
  ON catalog_categories(category_type, active, visible);
CREATE UNIQUE INDEX IF NOT EXISTS catalog_categories_root_slug_unique
  ON catalog_categories (lower(category_type), lower(slug))
  WHERE parent_id IS NULL AND archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS catalog_categories_child_slug_unique
  ON catalog_categories (parent_id, lower(slug))
  WHERE parent_id IS NOT NULL AND archived_at IS NULL;
