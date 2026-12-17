BEGIN;

-- Allow hourly live Kissflow → kissflow_mirror.item sync runs in sync_run.kind.
ALTER TABLE kissflow_mirror.sync_run
  DROP CONSTRAINT IF EXISTS kissflow_mirror_sync_run_kind_chk;

ALTER TABLE kissflow_mirror.sync_run
  ADD CONSTRAINT kissflow_mirror_sync_run_kind_chk CHECK (
    kind IN ('bootstrap', 'queue_apply', 'reconcile', 'mail_presync', 'live_upsert')
  );

COMMIT;
