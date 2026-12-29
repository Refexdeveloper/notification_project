#!/usr/bin/env bash
# ops/runbooks/55-schedule-morning-record-catchup.sh
#
# Create/update weekday morning Cloud Scheduler jobs that refresh stored
# Kissflow lists one application at a time before 09:00 scheduled reports.
#
# Usage (only after deploy approval):
#   DEPLOY_APPROVED=true bash ops/runbooks/55-schedule-morning-record-catchup.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

GCP_PROJECT="${GCP_PROJECT:-master-diorama-489103-u2}"
GCP_REGION="${GCP_REGION:-asia-south1}"
BACKEND_URL="${BACKEND_URL:-https://refex-backend-api-dhwffeu7pq-el.a.run.app}"
SYNC_TOKEN="${INCREMENTAL_SYNC_TOKEN:-refex-incremental-sync-${GCP_PROJECT}}"
TIME_ZONE="${TIME_ZONE:-Asia/Kolkata}"

log() { printf '[runbook-55] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

upsert_job() {
  local job_name="$1" schedule="$2" application_id="$3"
  local uri="${BACKEND_URL}/api/v1/ops/record-timestamp-catchup?environment=production&application_id=${application_id}&mode=morning_catchup&token=${SYNC_TOKEN}"
  local body
  body="$(printf '{"environment":"production","application_id":"%s","mode":"morning_catchup"}' "${application_id}")"
  if gcloud scheduler jobs describe "${job_name}" --location="${GCP_REGION}" --project="${GCP_PROJECT}" >/dev/null 2>&1; then
    log "Updating ${job_name} (${schedule} ${TIME_ZONE})"
    gcloud scheduler jobs update http "${job_name}" \
      --project="${GCP_PROJECT}" \
      --location="${GCP_REGION}" \
      --schedule="${schedule}" \
      --time-zone="${TIME_ZONE}" \
      --uri="${uri}" \
      --http-method=POST \
      --update-headers="Content-Type=application/json,X-Sync-Token=${SYNC_TOKEN}" \
      --message-body="${body}" \
      --attempt-deadline=1800s
  else
    log "Creating ${job_name} (${schedule} ${TIME_ZONE})"
    gcloud scheduler jobs create http "${job_name}" \
      --project="${GCP_PROJECT}" \
      --location="${GCP_REGION}" \
      --schedule="${schedule}" \
      --time-zone="${TIME_ZONE}" \
      --uri="${uri}" \
      --http-method=POST \
      --headers="Content-Type=application/json,X-Sync-Token=${SYNC_TOKEN}" \
      --message-body="${body}" \
      --attempt-deadline=1800s
  fi
}

upsert_job "refex-record-catchup-morning-itsm" "0 8 * * 1-5" "IT_Service_Management_A00"
upsert_job "refex-record-catchup-morning-pm" "10 8 * * 1-5" "Project_Management_Tracker_A00"
upsert_job "refex-record-catchup-morning-travel" "20 8 * * 1-5" "Expense_and_Travel_Management_A00"
upsert_job "refex-record-catchup-morning-lead" "30 8 * * 1-5" "Lead_Trcaker_A00"
upsert_job "refex-record-catchup-morning-solar" "40 8 * * 1-5" "Solar_Site_Expense_Governance_Syst_A00"
upsert_job "refex-record-catchup-morning-expense" "50 8 * * 1-5" "EMS_001_A00"

if gcloud scheduler jobs describe "refex-record-store-morning-catchup" --location="${GCP_REGION}" --project="${GCP_PROJECT}" >/dev/null 2>&1; then
  log "Pausing legacy all-app morning job"
  gcloud scheduler jobs pause "refex-record-store-morning-catchup" \
    --location="${GCP_REGION}" --project="${GCP_PROJECT}" --quiet || true
fi

log "Done. Morning record catch-up jobs are staggered by application."
