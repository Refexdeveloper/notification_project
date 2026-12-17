BEGIN;

CREATE TABLE IF NOT EXISTS engagement_reporting.refexone_userlist_config (
    id                   text PRIMARY KEY DEFAULT 'default',
    user_master_token    text NOT NULL DEFAULT '',
    user_master_base_url text NOT NULL DEFAULT 'https://refexone.com',
    kissflow_key_id      text NOT NULL DEFAULT '',
    kissflow_key_secret  text NOT NULL DEFAULT '',
    dataset_id           text NOT NULL DEFAULT 'Refexone_UserList',
    daily_enabled        boolean NOT NULL DEFAULT true,
    updated_by           text,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS engagement_reporting.refexone_userlist_run (
    id                   text PRIMARY KEY,
    trigger_source       text NOT NULL,
    status               text NOT NULL,
    started_at           timestamptz NOT NULL DEFAULT now(),
    finished_at          timestamptz,
    source_users         integer NOT NULL DEFAULT 0,
    kissflow_rows_before integer NOT NULL DEFAULT 0,
    created_rows         integer NOT NULL DEFAULT 0,
    updated_rows         integer NOT NULL DEFAULT 0,
    skipped_rows         integer NOT NULL DEFAULT 0,
    failed_rows          integer NOT NULL DEFAULT 0,
    message              text,
    detail               jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS refexone_userlist_run_started_idx
    ON engagement_reporting.refexone_userlist_run (started_at DESC);

COMMIT;
