-- CYVRA Mobile v3.0.0 Phase 2: Closed-Loop AI Telemetry, Self-Healing Traces & Governance
ALTER TYPE "audit_action_enum" ADD VALUE IF NOT EXISTS 'SHIFT_REVOKED';
--> statement-breakpoint
ALTER TYPE "audit_action_enum" ADD VALUE IF NOT EXISTS 'PLAYBOOK_GOVERNANCE_UPDATED';
--> statement-breakpoint
ALTER TABLE "oem_playbook_telemetry" ADD COLUMN IF NOT EXISTS "governance_status" text DEFAULT 'ACTIVE' NOT NULL;
--> statement-breakpoint
ALTER TABLE "oem_playbook_telemetry" ADD COLUMN IF NOT EXISTS "governance_note" text;
--> statement-breakpoint
ALTER TABLE "oem_playbook_telemetry" ADD COLUMN IF NOT EXISTS "governed_by" text;
--> statement-breakpoint
ALTER TABLE "oem_playbook_telemetry" ADD COLUMN IF NOT EXISTS "governed_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_diagnosis_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "oem_family" text NOT NULL,
  "oem_skin_name" text NOT NULL,
  "oem_skin_version" text NOT NULL,
  "android_api" integer NOT NULL,
  "error_signature" text NOT NULL,
  "operator_question" text DEFAULT '' NOT NULL,
  "headline" text NOT NULL,
  "source" text NOT NULL,
  "model_used" text NOT NULL,
  "confidence_percent" integer DEFAULT 90 NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "safe_actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_diagnosis_created_at" ON "ai_diagnosis_logs" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_diagnosis_oem_api" ON "ai_diagnosis_logs" USING btree ("oem_family","android_api");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_self_heal_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "oem_family" text NOT NULL,
  "manufacturer" text NOT NULL,
  "model_family" text NOT NULL,
  "android_api" integer NOT NULL,
  "oem_skin_major" integer DEFAULT 0 NOT NULL,
  "task_type" text NOT NULL,
  "failed_strategy_id" text,
  "winning_strategy_id" text,
  "recovered" boolean DEFAULT true NOT NULL,
  "error_signature" text DEFAULT 'NONE' NOT NULL,
  "summary" text DEFAULT '' NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "app_version" text DEFAULT '3.0.0' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_self_heal_created_at" ON "ai_self_heal_events" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ai_self_heal_oem_task" ON "ai_self_heal_events" USING btree ("oem_family","android_api","task_type");
