-- 012: Durable Kissflow close/modify timestamps for cached report records.
-- Hourly incremental sync stores the latest list rows. Kissflow list payloads
-- omit _modified_at and _completed_at, so Closed Today needs this detail store.

BEGIN;

CREATE TABLE IF NOT EXISTS engagement_reporting.record_timestamp (
  environment       text NOT NULL,
  application_id    text NOT NULL,
  process_id        text NOT NULL,
  instance_id       text NOT NULL,
  status            text,
  created_at        timestamptz,
  modified_at       timestamptz,
  closed_at         timestamptz,
  agent_closed_at   timestamptz,
  detail_fetched_at timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, application_id, process_id, instance_id)
);

CREATE INDEX IF NOT EXISTS record_timestamp_app_updated_idx
  ON engagement_reporting.record_timestamp (environment, application_id, updated_at DESC);

INSERT INTO engagement_reporting.schema_migration (migration_id, applied_by, checksum)
VALUES ('012-record-timestamps', 'migrator', 'pending-runtime-checksum')
ON CONFLICT (migration_id) DO NOTHING;

COMMIT;
