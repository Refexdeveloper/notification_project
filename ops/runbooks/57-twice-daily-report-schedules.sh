#!/usr/bin/env bash
# ops/runbooks/57-twice-daily-report-schedules.sh
#
# Convert every report_schedule cron to 09:00 and 17:00 Asia/Kolkata,
# keeping each row's current day-of-week / day-of-month fields.
#
# Usage:
#   bash ops/runbooks/57-twice-daily-report-schedules.sh plan
#   UPDATE_APPROVED=true bash ops/runbooks/57-twice-daily-report-schedules.sh apply
#   UPDATE_APPROVED=true PROVISION_APPROVED=true bash ops/runbooks/57-twice-daily-report-schedules.sh apply-and-sync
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

log() { printf '[runbook-57] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

command -v psql >/dev/null 2>&1 || die "psql is not installed."

twice_daily_cron() {
  local cron="$1"
  local minute hour dom month dow
  read -r minute hour dom month dow _ <<<"${cron}"
  [[ -n "${dow}" ]] || die "cron must have 5 fields: ${cron}"
  printf '0 9,17 %s %s %s' "${dom}" "${month}" "${dow}"
}

fetch_rows() {
  psql "${PG_CONN}" -t -A -F $'\t' -c "
    SELECT rs.report_schedule_id::text,
           rd.name,
           rs.cron_expression,
           rs.is_active
    FROM engagement_reporting.report_schedule rs
    JOIN engagement_reporting.report_definition_version rdv
      ON rdv.report_definition_version_id = rs.report_definition_version_id
    JOIN engagement_reporting.report_definition rd
      ON rd.report_definition_id = rdv.report_definition_id
    JOIN engagement_reporting.account a ON a.account_id = rd.account_id
    WHERE a.environment = '${ENVIRONMENT}'
    ORDER BY rd.name;
  "
}

plan() {
  log "Twice-daily conversion plan (${ENVIRONMENT})"
  local count=0
  while IFS=$'\t' read -r schedule_id name cron active; do
    [[ -n "${schedule_id}" ]] || continue
    local next
    next="$(twice_daily_cron "${cron}")"
    count=$((count + 1))
    if [[ "${cron}" == "${next}" ]]; then
      log "KEEP  ${name} [${schedule_id}] ${cron} active=${active}"
    else
      log "CHANGE ${name} [${schedule_id}] ${cron} -> ${next} active=${active}"
    fi
  done < <(fetch_rows)
  log "Schedules: ${count}"
}

apply() {
  [[ "${UPDATE_APPROVED:-}" == "true" ]] || die "Set UPDATE_APPROVED=true to rewrite cron_expression"
  local changed=0
  while IFS=$'\t' read -r schedule_id name cron active; do
    [[ -n "${schedule_id}" ]] || continue
    local next
    next="$(twice_daily_cron "${cron}")"
    if [[ "${cron}" == "${next}" ]]; then
      continue
    fi
    psql "${PG_CONN}" -v ON_ERROR_STOP=1 -c "
      UPDATE engagement_reporting.report_schedule
      SET cron_expression = '${next}'
      WHERE report_schedule_id = '${schedule_id}'::uuid;
    " >/dev/null
    log "Updated ${name} [${schedule_id}] ${cron} -> ${next}"
    changed=$((changed + 1))
  done < <(fetch_rows)
  log "Updated ${changed} schedule(s)."
}

case "${ACTION}" in
  plan) plan ;;
  apply) apply ;;
  apply-and-sync)
    apply
    [[ "${PROVISION_APPROVED:-}" == "true" ]] || die "Set PROVISION_APPROVED=true to sync Cloud Scheduler"
    bash ops/runbooks/32-provision-schedulers-from-postgresql.sh sync
    ;;
  *) die "Usage: $0 plan|apply|apply-and-sync" ;;
esac
