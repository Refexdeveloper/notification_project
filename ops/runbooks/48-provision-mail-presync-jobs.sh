#!/usr/bin/env bash
# ops/runbooks/48-provision-mail-presync-jobs.sh
#
# Reconcile Cloud Scheduler jobs from PostgreSQL report_schedule rows AND
# create/update companion T-2h kissflow_mirror dirty pre-sync jobs
# (via backend-api cloudSchedulerSync.syncScheduleCloudJob).
#
# Usage:
#   DEPLOY_APPROVED=true bash ops/runbooks/48-provision-mail-presync-jobs.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

BACKEND_URL="${BACKEND_URL:-https://refex-backend-api-645830234926.asia-south1.run.app}"
SYNC_TOKEN="${INCREMENTAL_SYNC_TOKEN:-refex-incremental-sync-master-diorama-489103-u2}"
ENVIRONMENT="${ENVIRONMENT:-production}"

log() { printf '[runbook-48] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

URI="${BACKEND_URL}/api/v1/ops/sync-cloud-schedulers?environment=${ENVIRONMENT}&token=${SYNC_TOKEN}"

log "POST sync-cloud-schedulers (mail jobs + T-2h mirror-presync companions)"
curl -sS -X POST "${URI}" \
  -H "Content-Type: application/json" \
  -H "X-Sync-Token: ${SYNC_TOKEN}" \
  -d "{\"environment\":\"${ENVIRONMENT}\"}"
printf '\n'
log "Done. Each active schedule should have ne-presync-<id> at cron−2h."
