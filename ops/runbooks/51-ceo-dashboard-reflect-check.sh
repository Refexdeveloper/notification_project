#!/usr/bin/env bash
# ops/runbooks/51-ceo-dashboard-reflect-check.sh
#
# After an analytics (or mixed) PR, print which CEO paths likely need a reflect.
#
# Usage:
#   bash ops/runbooks/51-ceo-dashboard-reflect-check.sh
#   bash ops/runbooks/51-ceo-dashboard-reflect-check.sh origin/main...HEAD
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

BASE_REF="${BASE:-origin/main}"
HEAD_REF="${HEAD:-HEAD}"
RANGE="${1:-}"

log() { printf '[runbook-51] %s\n' "$*"; }

if [[ -z "${RANGE}" ]]; then
  if git rev-parse --verify "${BASE_REF}" >/dev/null 2>&1; then
    RANGE="${BASE_REF}...${HEAD_REF}"
  else
    RANGE="main...${HEAD_REF}"
  fi
fi

log "Diff range: ${RANGE}"
log "CEO host: https://refex-ceo-dashboards-dhwffeu7pq-el.a.run.app"
log "Full steps: ops/runbooks/51-ceo-dashboard-reflect.md"
echo

NEED_PRESENTATION=0
NEED_CONDITION=0
CHANGED=()
while IFS= read -r line; do
  [[ -z "${line}" ]] && continue
  CHANGED+=("${line}")
done < <(git diff --name-only "${RANGE}" 2>/dev/null || true)

if [[ "${#CHANGED[@]}" -eq 0 ]]; then
  log "No file changes — nothing to reflect"
  exit 0
fi

for f in "${CHANGED[@]}"; do
  case "${f}" in
    *AppDashboardTab*|*EmbedKpiCard*|*PremiumKPICard*|*neKpi*|*RecordsTab*|*EngagementTab*|*pages/dashboard*)
      NEED_PRESENTATION=1
      log "presentation  ${f}"
      ;;
    *appDashboard.js|*appRecords.js|*dashboardOverview.js|*appDashboardClientFilter*|*neGcpDashboard*|*ceoDashboard*)
      NEED_CONDITION=1
      log "condition     ${f}"
      ;;
    *)
      log "other         ${f}"
      ;;
  esac
done

echo
log "CEO paths to spot-check after host redeploy:"
log "  /techhelpdesk  /travel  /expense  /solar"
echo

if [[ "${NEED_CONDITION}" -eq 1 ]]; then
  log "ACTION: KPI/condition files changed — update NE main+embed AND refex-ceo-dashboards math, then redeploy CEO host."
  log "Notify: bash ops/runbooks/50-risk-deploy-notify-gowtham.sh ${RANGE}"
  exit 2
fi

if [[ "${NEED_PRESENTATION}" -eq 1 ]]; then
  log "ACTION: presentation-only — copy UI to refex-ceo-dashboards if CEO should match, redeploy CEO host."
  exit 0
fi

log "No dashboard UI/condition files in range — CEO reflect may not be needed."
exit 0
