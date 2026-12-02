BEGIN;

-- ============================================================
-- kissflow_mirror — current-state Kissflow copy for analytics /
-- non-admin dashboards and scheduled mail (after dirty pre-sync).
-- Same Cloud SQL instance; app-wise via application_id columns.
-- ============================================================

CREATE SCHEMA IF NOT EXISTS kissflow_mirror;

CREATE TABLE IF NOT EXISTS kissflow_mirror.sync_run (
    sync_run_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    environment           text NOT NULL,
    application_id        text,
    process_id            text,
    kind                  text NOT NULL,
    status                text NOT NULL DEFAULT 'PENDING',
    started_at            timestamptz NOT NULL DEFAULT now(),
    completed_at          timestamptz,
    item_count            integer NOT NULL DEFAULT 0,
    error_message         text,
    evidence              jsonb NOT NULL DEFAULT '{}'::jsonb,
    CONSTRAINT kissflow_mirror_sync_run_kind_chk CHECK (
        kind IN ('bootstrap', 'queue_apply', 'reconcile', 'mail_presync')
    ),
    CONSTRAINT kissflow_mirror_sync_run_status_chk CHECK (
        status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'FAILED', 'SKIPPED_CLEAN')
    )
);

CREATE INDEX IF NOT EXISTS kissflow_mirror_sync_run_env_started_idx
    ON kissflow_mirror.sync_run (environment, started_at DESC);

CREATE TABLE IF NOT EXISTS kissflow_mirror.sync_watermark (
    resource_key          text PRIMARY KEY,
    environment           text NOT NULL,
    application_id        text NOT NULL,
    process_id            text NOT NULL,
    watermark_value       timestamptz,
    last_success_at       timestamptz,
    last_reconcile_at     timestamptz,
    last_reconcile_ok     boolean NOT NULL DEFAULT false,
    overlap_seconds       integer NOT NULL DEFAULT 120,
    evidence              jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kissflow_mirror_watermark_app_idx
    ON kissflow_mirror.sync_watermark (environment, application_id);

CREATE TABLE IF NOT EXISTS kissflow_mirror.item (
    environment           text NOT NULL,
    application_id        text NOT NULL,
    process_id            text NOT NULL,
    instance_id           text NOT NULL,
    process_status        text,
    current_step          text,
    stage                 text,
    request_number        integer,
    request_id            text,
    criticality           text,
    entity                text,
    requester_email       text,
    source_payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
    row_hash              text NOT NULL DEFAULT '',
    modified_at           timestamptz,
    synced_at             timestamptz NOT NULL DEFAULT now(),
    snapshot_run_id       text,
    is_deleted            boolean NOT NULL DEFAULT false,
    PRIMARY KEY (environment, process_id, instance_id)
);

CREATE INDEX IF NOT EXISTS kissflow_mirror_item_app_idx
    ON kissflow_mirror.item (environment, application_id)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS kissflow_mirror_item_modified_idx
    ON kissflow_mirror.item (environment, process_id, modified_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS kissflow_mirror_item_status_idx
    ON kissflow_mirror.item (environment, process_id, process_status)
    WHERE is_deleted = false;

CREATE TABLE IF NOT EXISTS kissflow_mirror.item_field (
    environment           text NOT NULL,
    process_id            text NOT NULL,
    instance_id           text NOT NULL,
    field_id              text NOT NULL,
    field_name            text,
    field_type            text NOT NULL DEFAULT 'text',
    value_text            text,
    value_number          numeric,
    value_boolean         boolean,
    value_timestamp       timestamptz,
    value_json            jsonb,
    synced_at             timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (environment, process_id, instance_id, field_id),
    CONSTRAINT kissflow_mirror_item_field_type_chk CHECK (
        field_type IN ('text', 'number', 'boolean', 'timestamp', 'json')
    )
);

CREATE TABLE IF NOT EXISTS kissflow_mirror.change_queue (
    queue_id              bigserial PRIMARY KEY,
    environment           text NOT NULL,
    application_id        text NOT NULL,
    process_id            text NOT NULL,
    instance_id           text NOT NULL,
    op                    text NOT NULL DEFAULT 'upsert',
    modified_at           timestamptz,
    payload               jsonb NOT NULL DEFAULT '{}'::jsonb,
    payload_hash          text,
    enqueued_at           timestamptz NOT NULL DEFAULT now(),
    applied_at            timestamptz,
    apply_status          text NOT NULL DEFAULT 'PENDING',
    error_message         text,
    CONSTRAINT kissflow_mirror_change_queue_op_chk CHECK (
        op IN ('upsert', 'delete', 'reconcile_marker')
    ),
    CONSTRAINT kissflow_mirror_change_queue_status_chk CHECK (
        apply_status IN ('PENDING', 'APPLIED', 'FAILED', 'SKIPPED')
    )
);

CREATE INDEX IF NOT EXISTS kissflow_mirror_change_queue_pending_idx
    ON kissflow_mirror.change_queue (apply_status, enqueued_at)
    WHERE apply_status = 'PENDING';

CREATE INDEX IF NOT EXISTS kissflow_mirror_change_queue_dedupe_idx
    ON kissflow_mirror.change_queue (environment, process_id, instance_id, payload_hash)
    WHERE apply_status = 'PENDING';

CREATE TABLE IF NOT EXISTS kissflow_mirror.dlq (
    dlq_id                bigserial PRIMARY KEY,
    queue_id              bigint,
    environment           text NOT NULL,
    application_id        text,
    process_id            text,
    instance_id           text,
    reason                text NOT NULL,
    payload               jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at            timestamptz NOT NULL DEFAULT now(),
    resolved_at           timestamptz
);

-- ============================================================
-- Platform role: ANALYTICS (report / CEO UI only)
-- ============================================================

ALTER TABLE engagement_reporting.admin_role
    DROP CONSTRAINT IF EXISTS admin_role_name_check;

ALTER TABLE engagement_reporting.admin_role
    ADD CONSTRAINT admin_role_name_check
    CHECK (name IN ('ADMIN', 'OPERATOR', 'VIEWER', 'AUDITOR', 'ANALYTICS'));

INSERT INTO engagement_reporting.admin_role (name)
VALUES ('ANALYTICS')
ON CONFLICT (name) DO NOTHING;

INSERT INTO engagement_reporting.schema_migration (migration_id, applied_by, checksum)
VALUES ('006-kissflow-mirror-and-analytics-role', 'migrator', 'pending-runtime-checksum')
ON CONFLICT (migration_id) DO NOTHING;

COMMIT;
