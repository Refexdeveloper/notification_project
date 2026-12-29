#!/usr/bin/env bash
# ops/runbooks/54-schedule-record-timestamp-catchup.sh
#
# Create/update midnight Cloud Scheduler jobs that refresh stored Kissflow
# lists one application at a time. An all-app request exceeds the Cloud Run
# 1800s timeout, so each app gets its own job.
#
# Usage:
#   DEPLOY_APPROVED=true bash ops/runbooks/54-schedule-record-timestamp-catchup.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

GCP_PROJECT="${GCP_PROJECT:-master-diorama-489103-u2}"
GCP_REGION="${GCP_REGION:-asia-south1}"
BACKEND_URL="${BACKEND_URL:-https://refex-backend-api-dhwffeu7pq-el.a.run.app}"
SYNC_TOKEN="${INCREMENTAL_SYNC_TOKEN:-refex-incremental-sync-${GCP_PROJECT}}"
TIME_ZONE="${TIME_ZONE:-Asia/Kolkata}"

log() { printf '[runbook-54] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

upsert_job() {
  local job_name="$1" schedule="$2" application_id="$3"
  local uri="${BACKEND_URL}/api/v1/ops/record-timestamp-catchup?environment=production&application_id=${application_id}&mode=midnight_full_sync&token=${SYNC_TOKEN}"
  local body
  body="$(printf '{"environment":"production","application_id":"%s","mode":"midnight_full_sync"}' "${application_id}")"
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

# Stagger apps so midnight list refresh stays inside one Cloud Run request each.
upsert_job "refex-record-catchup-midnight-itsm" "0 0 * * *" "IT_Service_Management_A00"
upsert_job "refex-record-catchup-midnight-pm" "10 0 * * *" "Project_Management_Tracker_A00"
upsert_job "refex-record-catchup-midnight-travel" "20 0 * * *" "Expense_and_Travel_Management_A00"
upsert_job "refex-record-catchup-midnight-lead" "30 0 * * *" "Lead_Trcaker_A00"
upsert_job "refex-record-catchup-midnight-solar" "40 0 * * *" "Solar_Site_Expense_Governance_Syst_A00"
upsert_job "refex-record-catchup-midnight-expense" "50 0 * * *" "EMS_001_A00"

# Retire the old all-app job if it was created earlier.
if gcloud scheduler jobs describe "refex-record-timestamp-catchup-midnight" --location="${GCP_REGION}" --project="${GCP_PROJECT}" >/dev/null 2>&1; then
  log "Pausing legacy all-app midnight job"
  gcloud scheduler jobs pause "refex-record-timestamp-catchup-midnight" \
    --location="${GCP_REGION}" --project="${GCP_PROJECT}" --quiet || true
fi

log "Done. Midnight record catch-up jobs are staggered by application."
