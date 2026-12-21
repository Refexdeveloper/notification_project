-- 010: Google Calendar-style follow-up reminder emails
BEGIN;

CREATE TABLE IF NOT EXISTS engagement_reporting.followup_reminder_config (
    config_id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    environment            text NOT NULL,
    application_id         text NOT NULL,
    process_id             text,
    enabled                boolean NOT NULL DEFAULT false,
    datetime_field         text NOT NULL DEFAULT '',
    recipient_field        text NOT NULL DEFAULT '',
    title_field            text NOT NULL DEFAULT '',
    status_field           text NOT NULL DEFAULT '',
    reminder_minutes       integer NOT NULL DEFAULT 30,
    upcoming_enabled       boolean NOT NULL DEFAULT true,
    digest_enabled         boolean NOT NULL DEFAULT true,
    digest_hour            integer NOT NULL DEFAULT 8,
    digest_minute          integer NOT NULL DEFAULT 0,
    timezone               text NOT NULL DEFAULT 'Asia/Kolkata',
    skip_closed            boolean NOT NULL DEFAULT true,
    updated_by             text,
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT followup_reminder_config_app_uidx UNIQUE (environment, application_id),
    CONSTRAINT followup_reminder_minutes_chk CHECK (reminder_minutes BETWEEN 5 AND 1440),
    CONSTRAINT followup_reminder_digest_hour_chk CHECK (digest_hour BETWEEN 0 AND 23),
    CONSTRAINT followup_reminder_digest_minute_chk CHECK (digest_minute BETWEEN 0 AND 59)
);

CREATE TABLE IF NOT EXISTS engagement_reporting.followup_reminder_send (
    send_id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    config_id              uuid NOT NULL REFERENCES engagement_reporting.followup_reminder_config (config_id) ON DELETE CASCADE,
    kind                   text NOT NULL,
    instance_id            text NOT NULL,
    followup_at            timestamptz NOT NULL,
    recipient_email        text NOT NULL,
    subject                text NOT NULL DEFAULT '',
    status                 text NOT NULL,
    error_message          text,
    payload                jsonb NOT NULL DEFAULT '{}'::jsonb,
    sent_at                timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT followup_reminder_send_kind_chk CHECK (kind IN ('upcoming', 'digest', 'test')),
    CONSTRAINT followup_reminder_send_status_chk CHECK (status IN ('sent', 'failed', 'skipped')),
    CONSTRAINT followup_reminder_send_uidx UNIQUE (config_id, kind, instance_id, followup_at, recipient_email)
);

CREATE INDEX IF NOT EXISTS followup_reminder_send_config_sent_idx
    ON engagement_reporting.followup_reminder_send (config_id, sent_at DESC);

INSERT INTO engagement_reporting.schema_migration (migration_id, applied_by, checksum)
VALUES ('010-followup-reminders', 'migrator', 'pending-runtime-checksum')
ON CONFLICT (migration_id) DO NOTHING;

COMMIT;
