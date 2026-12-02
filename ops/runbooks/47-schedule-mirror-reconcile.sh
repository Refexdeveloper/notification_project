#!/usr/bin/env bash
# ops/runbooks/47-schedule-mirror-reconcile.sh
#
# Create/update Cloud Scheduler jobs for kissflow_mirror reconcile:
#   - 00:00 Asia/Kolkata (nightly)
#   - 05:30 Asia/Kolkata (morning baseline for mail)
#
# Usage:
#   DEPLOY_APPROVED=true bash ops/runbooks/47-schedule-mirror-reconcile.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

GCP_PROJECT="${GCP_PROJECT:-master-diorama-489103-u2}"
GCP_REGION="${GCP_REGION:-asia-south1}"
BACKEND_URL="${BACKEND_URL:-https://refex-backend-api-645830234926.asia-south1.run.app}"
SYNC_TOKEN="${INCREMENTAL_SYNC_TOKEN:-refex-incremental-sync-${GCP_PROJECT}}"
TIME_ZONE="${TIME_ZONE:-Asia/Kolkata}"

log() { printf '[runbook-47] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

upsert_job() {
  local job_name="$1"
  local schedule="$2"
  local uri="${BACKEND_URL}/api/v1/ops/mirror-reconcile?environment=production&token=${SYNC_TOKEN}"

  if gcloud scheduler jobs describe "${job_name}" --location="${GCP_REGION}" --project="${GCP_PROJECT}" >/dev/null 2>&1; then
    log "Updating ${job_name} (${schedule})"
    gcloud scheduler jobs update http "${job_name}" \
      --project="${GCP_PROJECT}" \
      --location="${GCP_REGION}" \
      --schedule="${schedule}" \
      --time-zone="${TIME_ZONE}" \
      --uri="${uri}" \
      --http-method=POST \
      --update-headers="Content-Type=application/json,X-Sync-Token=${SYNC_TOKEN}" \
      --message-body='{"environment":"production"}' \
      --attempt-deadline=1800s
  else
    log "Creating ${job_name} (${schedule})"
    gcloud scheduler jobs create http "${job_name}" \
      --project="${GCP_PROJECT}" \
      --location="${GCP_REGION}" \
      --schedule="${schedule}" \
      --time-zone="${TIME_ZONE}" \
      --uri="${uri}" \
      --http-method=POST \
      --headers="Content-Type=application/json,X-Sync-Token=${SYNC_TOKEN}" \
      --message-body='{"environment":"production"}' \
      --attempt-deadline=1800s
  fi
}

upsert_job "refex-mirror-reconcile-midnight" "0 0 * * *"
upsert_job "refex-mirror-reconcile-0530" "30 5 * * *"

log "Done. Jobs: refex-mirror-reconcile-midnight (00:00), refex-mirror-reconcile-0530 (05:30) ${TIME_ZONE}"
