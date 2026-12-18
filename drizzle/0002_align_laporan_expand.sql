-- Tiket 02: Expand PostgreSQL schema to align with Laporan Perancangan (FR-01..26, BR-01..12, NFR-05)
-- Pure expand migration (NO DROP TABLE / DROP COLUMN). Do NOT run on Neon production without Rizqi's explicit approval.

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'CUSTOMER';

CREATE TABLE IF NOT EXISTS "roles" (
  "id" text PRIMARY KEY NOT NULL,
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "outlets"
  ADD COLUMN IF NOT EXISTS "latitude" numeric(10,7),
  ADD COLUMN IF NOT EXISTS "longitude" numeric(10,7),
  ADD COLUMN IF NOT EXISTS "whatsapp_number" text;

CREATE TABLE IF NOT EXISTS "categories" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "created_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "category_id" text REFERENCES "categories"("id"),
  ADD COLUMN IF NOT EXISTS "allow_decimal" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "min_stock" integer DEFAULT 5 NOT NULL,
  ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;

CREATE TABLE IF NOT EXISTS "product_units" (
  "id" text PRIMARY KEY NOT NULL,
  "product_id" text NOT NULL REFERENCES "products"("id"),
  "unit_name" text NOT NULL,
  "conversion_to_base" numeric(12,3) DEFAULT '1.000' NOT NULL,
  "selling_price" integer DEFAULT 0 NOT NULL,
  "is_default" boolean DEFAULT false NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_unit_name_unique_idx" ON "product_units" ("product_id", "unit_name");

CREATE TABLE IF NOT EXISTS "stocks" (
  "id" text PRIMARY KEY NOT NULL,
  "store_id" text NOT NULL REFERENCES "outlets"("id"),
  "product_id" text NOT NULL REFERENCES "products"("id"),
  "qty" numeric(12,3) DEFAULT '0.000' NOT NULL,
  "min_alert_qty" numeric(12,3) DEFAULT '5.000' NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "stocks_store_product_unique_idx" ON "stocks" ("store_id", "product_id");

CREATE TABLE IF NOT EXISTS "stock_movements" (
  "id" text PRIMARY KEY NOT NULL,
  "store_id" text NOT NULL REFERENCES "outlets"("id"),
  "product_id" text NOT NULL REFERENCES "products"("id"),
  "before_qty" numeric(12,3) NOT NULL,
  "after_qty" numeric(12,3) NOT NULL,
  "delta_qty" numeric(12,3) NOT NULL,
  "source_type" text NOT NULL,
  "reference_id" text NOT NULL,
  "actor_id" text,
  "notes" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" text PRIMARY KEY NOT NULL,
  "actor_id" text,
  "actor_name" text DEFAULT 'System' NOT NULL,
  "action" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "old_value_json" text,
  "new_value_json" text,
  "reason" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "stock_transfers"
  ADD COLUMN IF NOT EXISTS "approved_by" text,
  ADD COLUMN IF NOT EXISTS "rejection_reason" text,
  ADD COLUMN IF NOT EXISTS "approved_at" timestamp;

ALTER TABLE "transfer_items"
  ADD COLUMN IF NOT EXISTS "qty_requested_decimal" numeric(12,3),
  ADD COLUMN IF NOT EXISTS "qty_shipped_decimal" numeric(12,3),
  ADD COLUMN IF NOT EXISTS "qty_received_decimal" numeric(12,3),
  ADD COLUMN IF NOT EXISTS "qty_damaged_decimal" numeric(12,3) DEFAULT '0.000';

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "role_id" text REFERENCES "roles"("id");

CREATE TABLE IF NOT EXISTS "customer_profiles" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL UNIQUE REFERENCES "users"("id"),
  "full_name" text NOT NULL,
  "whatsapp" text NOT NULL,
  "address" text,
  "landmark" text,
  "latitude" numeric(10,7),
  "longitude" numeric(10,7),
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

ALTER TABLE "online_orders"
  ADD COLUMN IF NOT EXISTS "order_number" text UNIQUE,
  ADD COLUMN IF NOT EXISTS "customer_id" text REFERENCES "users"("id"),
  ADD COLUMN IF NOT EXISTS "road_distance_km" numeric(8,3);

ALTER TABLE "online_order_items"
  ADD COLUMN IF NOT EXISTS "qty_decimal" numeric(12,3),
  ADD COLUMN IF NOT EXISTS "unit_id" text REFERENCES "product_units"("id");

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "online_order_id" text UNIQUE,
  ADD COLUMN IF NOT EXISTS "receipt_number" text;

ALTER TABLE "order_items"
  ADD COLUMN IF NOT EXISTS "qty_decimal" numeric(12,3),
  ADD COLUMN IF NOT EXISTS "unit_id" text REFERENCES "product_units"("id"),
  ADD COLUMN IF NOT EXISTS "cost_price_snapshot" integer DEFAULT 0 NOT NULL;

CREATE TABLE IF NOT EXISTS "payments" (
  "id" text PRIMARY KEY NOT NULL,
  "order_id" text REFERENCES "orders"("id"),
  "provider" text DEFAULT 'MIDTRANS_SANDBOX' NOT NULL,
  "payment_method" text DEFAULT 'QRIS' NOT NULL,
  "midtrans_order_id" text NOT NULL UNIQUE,
  "gross_amount" integer NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "qr_string" text,
  "raw_response_json" text,
  "paid_at" timestamp,
  "expires_at" timestamp,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "sale_returns" (
  "id" text PRIMARY KEY NOT NULL,
  "order_id" text NOT NULL REFERENCES "orders"("id"),
  "refund_key" text NOT NULL UNIQUE,
  "reason" text NOT NULL,
  "refund_amount" integer NOT NULL,
  "gateway_status" text DEFAULT 'MANUAL_CASH' NOT NULL,
  "raw_gateway_json" text,
  "actor_id" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);

-- Backfill stocks DECIMAL(12,3) idempotently from legacy inventory
INSERT INTO "stocks" ("id", "store_id", "product_id", "qty", "min_alert_qty")
SELECT "id", "outlet_id", "product_id", "stock_qty"::numeric(12,3), "min_alert_qty"::numeric(12,3)
FROM "inventory"
ON CONFLICT ("store_id", "product_id") DO NOTHING;
