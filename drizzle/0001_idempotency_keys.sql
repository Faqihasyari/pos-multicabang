-- Fase 2 (B3): Persistent idempotency keys for checkout & online order creation
-- Do NOT run automatically on production Neon DB without Rizqi's approval.
CREATE TABLE IF NOT EXISTS "idempotency_keys" (
  "key" text PRIMARY KEY NOT NULL,
  "endpoint" text NOT NULL,
  "response_json" text NOT NULL,
  "status_code" integer DEFAULT 200 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
