#!/usr/bin/env bash
# ops/runbooks/45-seed-travel-desk-refex-report.sh
#
# Seed Travel Desk · Refex daily report (Travel Request only).
# Same cron window as existing TMS-Refex (suhail / traveldesk) schedule.
#
# Usage (Cloud Shell / host with Cloud SQL + psql):
#   SUJITHA_EMAIL=sujitha.x@refex.co.in \
#   bash ops/runbooks/45-seed-travel-desk-refex-report.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

ENVIRONMENT="${ENVIRONMENT:-production}"
KISSFLOW_ACCOUNT_ID="${KISSFLOW_ACCOUNT_ID:-AcCMptlq60zH}"
APPLICATION_ID="${APPLICATION_ID:-Expense_and_Travel_Management_A00}"
PROCESS_ID="${PROCESS_ID:-Travel_Management_A02}"

# Match live TMS-Refex cadence (weekday business-hours window)
CRON_EXPRESSION="${CRON_EXPRESSION:-50 11-18/4 * * 1-5}"
TIMEZONE="${TIMEZONE:-Asia/Kolkata}"
FROM_EMAIL="${FROM_EMAIL:-support@refexone.com}"

TEMPLATE_ID="${SEED_TEMPLATE_ID:-a7b8c9d0-e1f2-4a3b-8c9d-0e1f2a3b4c5d}"
REPORT_DEF_ID="${SEED_REPORT_DEF_ID:-b8c9d0e1-f2a3-4b5c-9d0e-1f2a3b4c5d6e}"
REPORT_DEF_VERSION_ID="${SEED_REPORT_DEF_VERSION_ID:-c9d0e1f2-a3b4-4c5d-8e1f-2a3b4c5d6e7f}"
SCHEDULE_ID="${SEED_SCHEDULE_ID:-d0e1f2a3-b4c5-4d6e-9f2a-3b4c5d6e7f80}"

TEMPLATE_NAME="Travel Desk Refex Report"
SCHEDULE_NAME="Daily Refex Travel Desk report"
SUBJECT="Refex Travel Desk Daily Usage Report"
CONTENT_REF="db/seeds/travel-desk-refex-template.html"
SEED_HTML="${REPO_ROOT}/${CONTENT_REF}"

TO_EMAILS="${TO_EMAILS:-suhail.s@refex.co.in,traveldesk@refex.co.in,sujitha.n@refex.co.in}"
BCC_EMAILS="${BCC_EMAILS:-srivaths.varadharajan@refex.co.in,pravinkumar.raja@refex.co.in,gowtham.s@refex.co.in}"

log() { printf '\n[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
stop() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

command -v psql >/dev/null 2>&1 || stop "psql is not installed."
[[ -f "${SEED_HTML}" ]] || stop "Missing seed HTML: ${SEED_HTML}"

PGDATABASE="${PGDATABASE:-engagement_reporting}"
PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-}"
PG_CONN="host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}"

CHECKSUM="$(md5 -q "${SEED_HTML}" 2>/dev/null || md5sum "${SEED_HTML}" | awk '{print $1}')"

log "Seeding Travel Desk Refex report (${ENVIRONMENT})"
log "To: ${TO_EMAILS}"
log "Bcc: ${BCC_EMAILS}"
log "Cron: ${CRON_EXPRESSION} ${TIMEZONE}"

psql "${PG_CONN}" -v ON_ERROR_STOP=1 <<SQL
BEGIN;

INSERT INTO engagement_reporting.report_template (report_template_id, name)
VALUES ('${TEMPLATE_ID}'::uuid, '${TEMPLATE_NAME}')
ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name;

INSERT INTO engagement_reporting.report_template_version (
  report_template_id, version_number, content_ref, checksum
)
SELECT rt.report_template_id, 1, '${CONTENT_REF}', '${CHECKSUM}'
FROM engagement_reporting.report_template rt
WHERE rt.name = '${TEMPLATE_NAME}'
ON CONFLICT (report_template_id, version_number) DO UPDATE
  SET content_ref = EXCLUDED.content_ref,
      checksum = EXCLUDED.checksum;

INSERT INTO engagement_reporting.report_definition (
  report_definition_id, account_id, name, is_active
)
VALUES (
  '${REPORT_DEF_ID}'::uuid,
  (SELECT account_id FROM engagement_reporting.account WHERE kissflow_account_id = '${KISSFLOW_ACCOUNT_ID}'),
  '${SCHEDULE_NAME}',
  true
)
ON CONFLICT (report_definition_id) DO UPDATE
  SET name = EXCLUDED.name,
      is_active = true;

INSERT INTO engagement_reporting.report_definition_version (
  report_definition_version_id,
  report_definition_id,
  version_number,
  config,
  frozen_at
)
VALUES (
  '${REPORT_DEF_VERSION_ID}'::uuid,
  '${REPORT_DEF_ID}'::uuid,
  1,
  jsonb_build_object(
    'application_id', '${APPLICATION_ID}',
    'process_id', '${PROCESS_ID}',
    'template_id', (SELECT report_template_id::text FROM engagement_reporting.report_template WHERE name = '${TEMPLATE_NAME}'),
    'template_name', '${TEMPLATE_NAME}',
    'entity_filter', 'Refex',
    'subject', '${SUBJECT}',
    'from_email', '${FROM_EMAIL}',
    'travel_desk', true,
    'travel_process_ids', jsonb_build_array('Travel_Management_A02'),
    'legacy_scheduler_id', 'sch-refex-travel-desk-refex',
    'idempotency_scope', 'daily:${APPLICATION_ID}:travel-desk:refex'
  ),
  now()
)
ON CONFLICT (report_definition_version_id) DO UPDATE
  SET config = EXCLUDED.config,
      frozen_at = now();

INSERT INTO engagement_reporting.report_schedule (
  report_schedule_id,
  report_definition_version_id,
  cron_expression,
  timezone,
  is_active,
  idempotency_scope
)
VALUES (
  '${SCHEDULE_ID}'::uuid,
  '${REPORT_DEF_VERSION_ID}'::uuid,
  '${CRON_EXPRESSION}',
  '${TIMEZONE}',
  true,
  'daily:${APPLICATION_ID}:travel-desk:refex:${ENVIRONMENT}'
)
ON CONFLICT (report_schedule_id) DO UPDATE
  SET cron_expression = EXCLUDED.cron_expression,
      timezone = EXCLUDED.timezone,
      is_active = true,
      report_definition_version_id = EXCLUDED.report_definition_version_id,
      idempotency_scope = EXCLUDED.idempotency_scope;

DELETE FROM engagement_reporting.report_recipient
WHERE report_schedule_id = '${SCHEDULE_ID}'::uuid
  AND recipient_type IN ('TO', 'CC', 'BCC');

COMMIT;
SQL

# Insert recipients (TO / BCC)
IFS=',' read -r -a TO_ARR <<< "${TO_EMAILS}"
for email in "${TO_ARR[@]}"; do
  email="$(echo "${email}" | xargs)"
  [[ -z "${email}" ]] && continue
  psql "${PG_CONN}" -v ON_ERROR_STOP=1 -c \
    "INSERT INTO engagement_reporting.report_recipient (report_schedule_id, recipient_email, recipient_type)
     VALUES ('${SCHEDULE_ID}'::uuid, '${email}', 'TO')
     ON CONFLICT DO NOTHING;"
done

IFS=',' read -r -a BCC_ARR <<< "${BCC_EMAILS}"
for email in "${BCC_ARR[@]}"; do
  email="$(echo "${email}" | xargs)"
  [[ -z "${email}" ]] && continue
  psql "${PG_CONN}" -v ON_ERROR_STOP=1 -c \
    "INSERT INTO engagement_reporting.report_recipient (report_schedule_id, recipient_email, recipient_type)
     VALUES ('${SCHEDULE_ID}'::uuid, '${email}', 'BCC')
     ON CONFLICT DO NOTHING;"
done

log "Seeded schedule ${SCHEDULE_ID}"
log "Next: sync Cloud Scheduler (ops/runbooks/32-provision-schedulers-from-postgresql.sh sync)"
log "Then deploy schedule-runner so Travel Desk render + stage conversion is live."
