#!/usr/bin/env bash
# ops/runbooks/54-schedule-record-timestamp-catchup.sh
#
# Create/update the midnight Cloud Scheduler job that refreshes stored
# Kissflow lists and fills closed_at / modified_at on those records.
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
JOB_NAME="${JOB_NAME:-refex-record-timestamp-catchup-midnight}"
SCHEDULE="${SCHEDULE:-0 0 * * *}"
URI="${BACKEND_URL}/api/v1/ops/record-timestamp-catchup?environment=production&token=${SYNC_TOKEN}"

log() { printf '[runbook-54] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

if gcloud scheduler jobs describe "${JOB_NAME}" --location="${GCP_REGION}" --project="${GCP_PROJECT}" >/dev/null 2>&1; then
  log "Updating ${JOB_NAME} (${SCHEDULE} ${TIME_ZONE})"
  gcloud scheduler jobs update http "${JOB_NAME}" \
    --project="${GCP_PROJECT}" \
    --location="${GCP_REGION}" \
    --schedule="${SCHEDULE}" \
    --time-zone="${TIME_ZONE}" \
    --uri="${URI}" \
    --http-method=POST \
    --update-headers="Content-Type=application/json,X-Sync-Token=${SYNC_TOKEN}" \
    --message-body='{"environment":"production"}' \
    --attempt-deadline=1800s
else
  log "Creating ${JOB_NAME} (${SCHEDULE} ${TIME_ZONE})"
  gcloud scheduler jobs create http "${JOB_NAME}" \
    --project="${GCP_PROJECT}" \
    --location="${GCP_REGION}" \
    --schedule="${SCHEDULE}" \
    --time-zone="${TIME_ZONE}" \
    --uri="${URI}" \
    --http-method=POST \
    --headers="Content-Type=application/json,X-Sync-Token=${SYNC_TOKEN}" \
    --message-body='{"environment":"production"}' \
    --attempt-deadline=1800s
fi

log "Done. Job: ${JOB_NAME} (${SCHEDULE} ${TIME_ZONE})"
