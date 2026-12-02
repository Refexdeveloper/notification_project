-- 007: Password reset token columns for forgot-password flow
BEGIN;

ALTER TABLE engagement_reporting.admin_user
  ADD COLUMN IF NOT EXISTS password_reset_token_hash text,
  ADD COLUMN IF NOT EXISTS password_reset_expires_at timestamptz;

INSERT INTO engagement_reporting.schema_migration (migration_id, applied_by, checksum)
VALUES ('007-password-reset-columns', 'migrator', 'pending-runtime-checksum')
ON CONFLICT (migration_id) DO NOTHING;

COMMIT;
