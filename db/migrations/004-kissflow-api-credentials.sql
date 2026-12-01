BEGIN;

-- Access module: persist Kissflow API credentials (admin-managed).
-- Used by /access Save so keys survive browser sessions after deploy.
CREATE TABLE IF NOT EXISTS engagement_reporting.kissflow_api_credential (
    environment          text PRIMARY KEY
        CHECK (environment IN ('production', 'development')),
    kissflow_account_id  text NOT NULL,
    subdomain            text NOT NULL,
    access_key_id        text NOT NULL,
    access_key_secret    text NOT NULL,
    updated_by           text,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE engagement_reporting.kissflow_api_credential IS
  'Admin-only Kissflow Access Key storage for Notification Engine Access inventory. Do not expose via non-admin APIs.';

COMMIT;
