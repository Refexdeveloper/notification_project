#!/usr/bin/env bash
# ops/runbooks/58-ensure-report-bcc.sh
#
# Add the required Bcc copies to every report schedule.
# Existing To, Cc, and Bcc addresses are kept.
#
# Usage:
#   bash ops/runbooks/58-ensure-report-bcc.sh plan
#   UPDATE_APPROVED=true bash ops/runbooks/58-ensure-report-bcc.sh apply
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

ENVIRONMENT="${ENVIRONMENT:-production}"
PGDATABASE="${PGDATABASE:-engagement_reporting}"
PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-}"
PG_CONN="host=${PGHOST:-127.0.0.1} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}"
ACTION="${1:-plan}"

REQUIRED_BCC=(
  "gowtham.s@refex.co.in"
  "srivaths.varadharajan@refex.co.in"
  "pravinkumar.raja@refex.co.in"
)

log() { printf '[runbook-58] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

command -v psql >/dev/null 2>&1 || die "psql is not installed."

fetch_missing() {
  local email="$1"
  psql "${PG_CONN}" -t -A -F $'\t' -c "
    SELECT rs.report_schedule_id::text,
           rd.name,
           rs.is_active
    FROM engagement_reporting.report_schedule rs
    JOIN engagement_reporting.report_definition_version rdv
      ON rdv.report_definition_version_id = rs.report_definition_version_id
    JOIN engagement_reporting.report_definition rd
      ON rd.report_definition_id = rdv.report_definition_id
    JOIN engagement_reporting.account a ON a.account_id = rd.account_id
    WHERE a.environment = '${ENVIRONMENT}'
      AND NOT EXISTS (
        SELECT 1
        FROM engagement_reporting.report_recipient rr
        WHERE rr.report_schedule_id = rs.report_schedule_id
          AND rr.recipient_type = 'BCC'
          AND lower(rr.recipient_email::text) = lower('${email}')
      )
    ORDER BY rd.name;
  "
}

plan() {
  log "Required Bcc plan (${ENVIRONMENT})"
  local missing=0
  local email
  for email in "${REQUIRED_BCC[@]}"; do
    while IFS=$'\t' read -r schedule_id name active; do
      [[ -n "${schedule_id}" ]] || continue
      missing=$((missing + 1))
      log "ADD   ${email} -> ${name} [${schedule_id}] active=${active}"
    done < <(fetch_missing "${email}")
  done
  log "Missing Bcc rows: ${missing}"
}

apply() {
  [[ "${UPDATE_APPROVED:-}" == "true" ]] || die "Set UPDATE_APPROVED=true to add required Bcc recipients"
  local added=0
  local email
  for email in "${REQUIRED_BCC[@]}"; do
    while IFS=$'\t' read -r schedule_id name active; do
      [[ -n "${schedule_id}" ]] || continue
      psql "${PG_CONN}" -v ON_ERROR_STOP=1 -c "
        INSERT INTO engagement_reporting.report_recipient (report_schedule_id, recipient_email, recipient_type)
        VALUES ('${schedule_id}'::uuid, '${email}', 'BCC')
        ON CONFLICT DO NOTHING;
      " >/dev/null
      log "Added ${email} -> ${name} [${schedule_id}] active=${active}"
      added=$((added + 1))
    done < <(fetch_missing "${email}")
  done
  log "Added ${added} Bcc row(s). Existing recipients were not removed."
}

case "${ACTION}" in
  plan) plan ;;
  apply) apply ;;
  *) die "Usage: $0 plan|apply" ;;
esac
