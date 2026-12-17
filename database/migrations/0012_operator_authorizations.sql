-- CYVRA Mobile v3.0.0: Company Profile & OTP-Verified Technician Shift Authorizations
CREATE TABLE IF NOT EXISTS "company_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "serial_id" uuid NOT NULL REFERENCES "mobile_serials"("id") ON DELETE cascade,
  "company_name" text NOT NULL,
  "facility_location" text NOT NULL,
  "branch_code" text,
  "registration_id" text,
  "registered_email" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_company_profiles_serial_id" ON "company_profiles" USING btree ("serial_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "operator_otp_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "serial_id" uuid NOT NULL REFERENCES "mobile_serials"("id") ON DELETE cascade,
  "registered_email" text NOT NULL,
  "company_name" text NOT NULL,
  "facility_location" text NOT NULL,
  "branch_code" text,
  "registration_id" text,
  "technician_name" text NOT NULL,
  "employee_id" text NOT NULL,
  "role" text NOT NULL,
  "shift_batch_ref" text,
  "code_hash" text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_operator_otp_serial_id" ON "operator_otp_challenges" USING btree ("serial_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "operator_shift_approvals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "approval_ref" text NOT NULL,
  "serial_id" uuid NOT NULL REFERENCES "mobile_serials"("id") ON DELETE cascade,
  "registered_email" text NOT NULL,
  "company_name" text NOT NULL,
  "facility_location" text NOT NULL,
  "branch_code" text,
  "registration_id" text,
  "technician_name" text NOT NULL,
  "employee_id" text NOT NULL,
  "role" text NOT NULL,
  "shift_batch_ref" text,
  "host_fingerprint" text,
  "approved_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_operator_shift_approval_ref" ON "operator_shift_approvals" USING btree ("approval_ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_operator_shift_serial_id" ON "operator_shift_approvals" USING btree ("serial_id");
