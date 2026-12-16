-- CYVRA Mobile v3.0.0: Privacy-Safe Fleet OEM Intelligence Telemetry (ZERO PII)
CREATE TABLE IF NOT EXISTS "oem_playbook_telemetry" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "composite_key" text NOT NULL,
  "oem_family" text NOT NULL,
  "manufacturer" text NOT NULL,
  "model_family" text NOT NULL,
  "android_api" integer NOT NULL,
  "oem_skin_major" integer DEFAULT 0 NOT NULL,
  "task_type" text NOT NULL,
  "strategy_id" text NOT NULL,
  "error_signature" text DEFAULT 'NONE' NOT NULL,
  "successes" integer DEFAULT 0 NOT NULL,
  "failures" integer DEFAULT 0 NOT NULL,
  "avg_latency_ms" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_oem_playbook_composite_key" ON "oem_playbook_telemetry" USING btree ("composite_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_oem_playbook_family_task" ON "oem_playbook_telemetry" USING btree ("oem_family","task_type");
