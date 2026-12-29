-- 013: Deploy approval requests, and SKIPPED status for empty scheduled reports.

BEGIN;

CREATE TABLE IF NOT EXISTS engagement_reporting.deploy_request (
  deploy_request_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target              text NOT NULL,
  commit_sha          text NOT NULL,
  change_summary      text NOT NULL,
  reason              text NOT NULL DEFAULT '',
  status              text NOT NULL DEFAULT 'PENDING',
  requested_by_email  text NOT NULL,
  requested_by_name   text NOT NULL DEFAULT '',
  requested_at        timestamptz NOT NULL DEFAULT now(),
  reviewed_by_email   text,
  reviewed_by_name    text,
  reviewed_at         timestamptz,
  review_note         text,
  cloud_build_id      text,
  deploy_error        text,
  deployed_at         timestamptz,
  CONSTRAINT deploy_request_target_chk CHECK (
    target IN ('backend-api', 'admin-ui', 'schedule-runner', 'backend-and-admin', 'all')
  ),
  CONSTRAINT deploy_request_status_chk CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'DEPLOYING', 'DEPLOYED', 'DEPLOY_FAILED')
  )
);

CREATE INDEX IF NOT EXISTS deploy_request_requested_at_idx
  ON engagement_reporting.deploy_request (requested_at DESC);

ALTER TABLE engagement_reporting.report_run
  DROP CONSTRAINT IF EXISTS report_run_status_chk;
ALTER TABLE engagement_reporting.report_run
  ADD CONSTRAINT report_run_status_chk CHECK (
    status IN ('PENDING','IN_PROGRESS','COMPLETED','PARTIAL','FAILED','RETRY_PENDING','REPLAYED','CANCELLED','SKIPPED')
  );

ALTER TABLE engagement_reporting.report_delivery
  DROP CONSTRAINT IF EXISTS report_delivery_status_chk;
ALTER TABLE engagement_reporting.report_delivery
  ADD CONSTRAINT report_delivery_status_chk CHECK (
    delivery_status IN ('PENDING','SENT','FAILED','RETRY_PENDING','SKIPPED')
  );

INSERT INTO engagement_reporting.schema_migration (migration_id, applied_by, checksum)
VALUES ('013-deploy-requests-and-skip-empty', 'migrator', 'pending-runtime-checksum')
ON CONFLICT (migration_id) DO NOTHING;

COMMIT;
