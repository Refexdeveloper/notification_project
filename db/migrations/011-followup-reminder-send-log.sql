-- 011: Keep every follow-up reminder attempt, including failures and skips
BEGIN;

ALTER TABLE engagement_reporting.followup_reminder_send
  DROP CONSTRAINT IF EXISTS followup_reminder_send_uidx;

ALTER TABLE engagement_reporting.followup_reminder_send
  ADD COLUMN IF NOT EXISTS trigger_source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS intended_recipient text;

ALTER TABLE engagement_reporting.followup_reminder_send
  DROP CONSTRAINT IF EXISTS followup_reminder_send_trigger_chk;

ALTER TABLE engagement_reporting.followup_reminder_send
  ADD CONSTRAINT followup_reminder_send_trigger_chk
  CHECK (trigger_source IN ('manual', 'test', 'poller'));

CREATE INDEX IF NOT EXISTS followup_reminder_send_status_sent_idx
  ON engagement_reporting.followup_reminder_send (status, sent_at DESC);

INSERT INTO engagement_reporting.schema_migration (migration_id, applied_by, checksum)
VALUES ('011-followup-reminder-send-log', 'migrator', 'pending-runtime-checksum')
ON CONFLICT (migration_id) DO NOTHING;

COMMIT;
