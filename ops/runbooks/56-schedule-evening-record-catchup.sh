#!/usr/bin/env bash
# ops/runbooks/56-schedule-evening-record-catchup.sh
#
# Create/update evening Cloud Scheduler jobs that refresh stored Kissflow
# lists one application at a time before 17:00 scheduled reports.
#
# Usage (only after deploy approval):
#   DEPLOY_APPROVED=true bash ops/runbooks/56-schedule-evening-record-catchup.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

GCP_PROJECT="${GCP_PROJECT:-master-diorama-489103-u2}"
GCP_REGION="${GCP_REGION:-asia-south1}"
BACKEND_URL="${BACKEND_URL:-https://refex-backend-api-dhwffeu7pq-el.a.run.app}"
SYNC_TOKEN="${INCREMENTAL_SYNC_TOKEN:-refex-incremental-sync-${GCP_PROJECT}}"
TIME_ZONE="${TIME_ZONE:-Asia/Kolkata}"

log() { printf '[runbook-56] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

upsert_job() {
  local job_name="$1" schedule="$2" application_id="$3"
  local uri="${BACKEND_URL}/api/v1/ops/record-timestamp-catchup?environment=production&application_id=${application_id}&mode=evening_catchup&token=${SYNC_TOKEN}"
  local body
  body="$(printf '{"environment":"production","application_id":"%s","mode":"evening_catchup"}' "${application_id}")"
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

# Daily so weekend 17:00 reports also read a fresh store.
upsert_job "refex-record-catchup-evening-itsm" "0 16 * * *" "IT_Service_Management_A00"
upsert_job "refex-record-catchup-evening-pm" "10 16 * * *" "Project_Management_Tracker_A00"
upsert_job "refex-record-catchup-evening-travel" "20 16 * * *" "Expense_and_Travel_Management_A00"
upsert_job "refex-record-catchup-evening-lead" "30 16 * * *" "Lead_Trcaker_A00"
upsert_job "refex-record-catchup-evening-solar" "40 16 * * *" "Solar_Site_Expense_Governance_Syst_A00"
upsert_job "refex-record-catchup-evening-expense" "50 16 * * *" "EMS_001_A00"

log "Done. Evening record catch-up jobs are staggered by application."
