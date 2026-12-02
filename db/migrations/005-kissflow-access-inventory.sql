BEGIN;

-- Access inventory snapshot only.
-- Does not alter application, user, schedule, template, or mail tables.
-- Kissflow writes (activate, groups, membership) are out of scope.

CREATE TABLE IF NOT EXISTS engagement_reporting.kissflow_access_inventory (
    access_run_id          text PRIMARY KEY,
    environment            text NOT NULL
        CHECK (environment IN ('production', 'development')),
    is_current             boolean NOT NULL DEFAULT false,
    status                 text NOT NULL
        CHECK (status IN ('COMPLETED', 'PARTIAL', 'FAILED')),
    started_at             timestamptz NOT NULL DEFAULT now(),
    completed_at           timestamptz,
    application_label      text NOT NULL,
    summary                jsonb NOT NULL DEFAULT '{}'::jsonb,
    users                  jsonb NOT NULL DEFAULT '[]'::jsonb,
    segregation            jsonb NOT NULL DEFAULT '[]'::jsonb,
    role_inventory         jsonb NOT NULL DEFAULT '[]'::jsonb,
    groups                 jsonb NOT NULL DEFAULT '[]'::jsonb,
    recommendations        jsonb NOT NULL DEFAULT '[]'::jsonb,
    missing_memberships    jsonb NOT NULL DEFAULT '[]'::jsonb,
    mappings               jsonb NOT NULL DEFAULT '[]'::jsonb,
    proposed_schema        jsonb NOT NULL DEFAULT '[]'::jsonb,
    unresolved             jsonb NOT NULL DEFAULT '[]'::jsonb,
    errors                 jsonb NOT NULL DEFAULT '[]'::jsonb,
    warning                text,
    created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS kissflow_access_inventory_one_current
    ON engagement_reporting.kissflow_access_inventory (environment)
    WHERE is_current;

COMMENT ON TABLE engagement_reporting.kissflow_access_inventory IS
  'Read-only Kissflow access inventory snapshots for the Notification Engine Access tab. Stage 1 analysis only. No user or group mutations.';

COMMIT;
