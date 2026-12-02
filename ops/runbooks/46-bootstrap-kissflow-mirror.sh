#!/usr/bin/env bash
# ops/runbooks/46-bootstrap-kissflow-mirror.sh
#
# Apply migration 006 (if needed) and bootstrap kissflow_mirror from
# engagement_reporting latest snapshots. Safe to re-run.
#
# Usage:
#   # SQL migration (Cloud SQL / local):
#   psql "$DATABASE_URL" -f db/migrations/006-kissflow-mirror-and-analytics-role.sql
#
#   # Bootstrap via backend-api:
#   DEPLOY_APPROVED=true bash ops/runbooks/46-bootstrap-kissflow-mirror.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

BACKEND_URL="${BACKEND_URL:-https://refex-backend-api-645830234926.asia-south1.run.app}"
SYNC_TOKEN="${INCREMENTAL_SYNC_TOKEN:-refex-incremental-sync-master-diorama-489103-u2}"
ENVIRONMENT="${ENVIRONMENT:-production}"
APPLICATION_ID="${APPLICATION_ID:-}"

log() { printf '[runbook-46-bootstrap] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ "${DEPLOY_APPROVED:-}" == "true" ]] || die "Set DEPLOY_APPROVED=true"

URI="${BACKEND_URL}/api/v1/ops/mirror-bootstrap?environment=${ENVIRONMENT}&token=${SYNC_TOKEN}"
BODY='{"environment":"'"${ENVIRONMENT}"'"'
if [[ -n "${APPLICATION_ID}" ]]; then
  BODY="${BODY},\"application_id\":\"${APPLICATION_ID}\""
fi
BODY="${BODY}}"

log "POST ${BACKEND_URL}/api/v1/ops/mirror-bootstrap"
curl -sS -X POST "${URI}" \
  -H "Content-Type: application/json" \
  -H "X-Sync-Token: ${SYNC_TOKEN}" \
  -d "${BODY}"
printf '\n'
log "Done."
