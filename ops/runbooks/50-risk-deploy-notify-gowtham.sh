#!/usr/bin/env bash
# ops/runbooks/50-risk-deploy-notify-gowtham.sh
#
# Classify git diff vs analytics allowlist.
# - analytics-only / empty → OK (no mail)
# - touches main/secure paths (APIs, DB, schedulers, ingest, …) → RISK
#   → email Gowtham (required) + CC Pravin & Aasik
#
# Usage:
#   bash ops/runbooks/50-risk-deploy-notify-gowtham.sh
#   bash ops/runbooks/50-risk-deploy-notify-gowtham.sh origin/main...HEAD
#   RISK_NOTIFY_DRY_RUN=true bash ops/runbooks/50-risk-deploy-notify-gowtham.sh
#   RISK_NOTIFY=false bash …   # skip send (still prints classification)
#
# Env:
#   RISK_TO       default gowtham.s@refex.co.in
#   RISK_CC       default pravinkumar.raja@refex.co.in,mohamedaasik.m@refex.co.in
#   RISK_NOTIFY_DRY_RUN=true  — print body, do not SMTP
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

BASE_REF="${BASE:-origin/main}"
HEAD_REF="${HEAD:-HEAD}"
RANGE="${1:-}"
ALLOWLIST="${REPO_ROOT}/ops/runbooks/analytics-allowlist.txt"
RISK_TO="${RISK_TO:-gowtham.s@refex.co.in}"
RISK_CC="${RISK_CC:-pravinkumar.raja@refex.co.in,mohamedaasik.m@refex.co.in}"
RISK_NOTIFY="${RISK_NOTIFY:-true}"
DRY="${RISK_NOTIFY_DRY_RUN:-false}"

log() { printf '[runbook-50] %s\n' "$*"; }
die() { log "ERROR: $*"; exit 1; }

[[ -f "${ALLOWLIST}" ]] || die "Missing ${ALLOWLIST}"

if [[ -z "${RANGE}" ]]; then
  if git rev-parse --verify "${BASE_REF}" >/dev/null 2>&1; then
    RANGE="${BASE_REF}...${HEAD_REF}"
  elif git rev-parse --verify main >/dev/null 2>&1; then
    RANGE="main...${HEAD_REF}"
  else
    RANGE="HEAD~1...HEAD"
  fi
fi

ALLOW_PATTERNS=()
while IFS= read -r line || [[ -n "${line}" ]]; do
  line="${line%%#*}"
  line="$(echo "${line}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  [[ -z "${line}" ]] && continue
  ALLOW_PATTERNS+=("${line}")
done < "${ALLOWLIST}"

path_allowed() {
  local f="$1" pat prefix
  for pat in "${ALLOW_PATTERNS[@]}"; do
    if [[ "${pat}" == */** ]]; then
      prefix="${pat%/\*\*}"
      [[ "${f}" == "${prefix}" || "${f}" == "${prefix}/"* ]] && return 0
      continue
    fi
    if [[ "${pat}" == *\* ]]; then
      case "${f}" in
        ${pat}) return 0 ;;
      esac
      continue
    fi
    [[ "${f}" == "${pat}" ]] && return 0
  done
  return 1
}

CHANGED=()
while IFS= read -r line; do
  [[ -z "${line}" ]] && continue
  CHANGED+=("${line}")
done < <(git diff --name-only "${RANGE}" 2>/dev/null || true)

ALLOWED_HITS=()
RISK_HITS=()
for f in "${CHANGED[@]:-}"; do
  if path_allowed "${f}"; then
    ALLOWED_HITS+=("${f}")
  else
    RISK_HITS+=("${f}")
  fi
done

COMMIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
AUTHOR="$(git log -1 --format='%an <%ae>' 2>/dev/null || echo unknown)"
SUBJECT_LINE="$(git log -1 --format='%s' 2>/dev/null || echo '(no commit)')"

log "Range: ${RANGE}"
log "Commit: ${COMMIT_SHA} — ${SUBJECT_LINE}"
log "Allowed (analytics UI): ${#ALLOWED_HITS[@]}  Risk (main/secure): ${#RISK_HITS[@]}"

if [[ "${#CHANGED[@]}" -eq 0 ]]; then
  log "No changes — no notify"
  exit 0
fi

if [[ "${#RISK_HITS[@]}" -eq 0 ]]; then
  log "ANALYTICS_ONLY — dashboard/KPI UI allowlist only; Gowtham mail skipped"
  exit 0
fi

log "RISK deploy / merge — main DB, APIs, schedulers, or non-UI paths touched"
printf '  RISK  %s\n' "${RISK_HITS[@]}"

BODY_FILE="$(mktemp)"
{
  echo "NE risk deploy / merge alert"
  echo
  echo "Commit: ${COMMIT_SHA}"
  echo "Author: ${AUTHOR}"
  echo "Subject: ${SUBJECT_LINE}"
  echo "Range: ${RANGE}"
  echo
  echo "These paths are OUTSIDE the analytics allowlist (main/secure lane):"
  printf '  - %s\n' "${RISK_HITS[@]}"
  echo
  if [[ "${#ALLOWED_HITS[@]}" -gt 0 ]]; then
    echo "Also includes allowlisted UI files:"
    printf '  - %s\n' "${ALLOWED_HITS[@]}"
    echo
  fi
  echo "Action: Pravin / Aasik review before live traffic."
  echo "Gowtham: FYI — main/secure surface changed (not mirror-only analytics UI)."
  echo
  echo "CEO parity: if KPI conditions changed, also update refex-ceo-dashboards and redeploy"
  echo "(see ops/runbooks/51-ceo-dashboard-reflect.md)."
  echo
  echo "Safe UI-only path: analytics/report-ui + runbook 49 check."
} > "${BODY_FILE}"

if [[ "${RISK_NOTIFY}" != "true" ]]; then
  log "RISK_NOTIFY=false — mail suppressed"
  cat "${BODY_FILE}"
  rm -f "${BODY_FILE}"
  exit 0
fi

if [[ "${DRY}" == "true" ]]; then
  log "DRY RUN — would send To=${RISK_TO} Cc=${RISK_CC}"
  cat "${BODY_FILE}"
  rm -f "${BODY_FILE}"
  exit 0
fi

# shellcheck source=/dev/null
source "${REPO_ROOT}/ops/runbooks/load-smtp-creds.sh"

FROM_EMAIL="${FROM_EMAIL:-${SMTP_USER}}"
MIME_FILE="$(mktemp)"
SUBJECT="[NE RISK] main/secure deploy ${COMMIT_SHA} — review required"

{
  echo "From: ${FROM_EMAIL}"
  echo "To: ${RISK_TO}"
  echo "Cc: ${RISK_CC}"
  echo "Subject: ${SUBJECT}"
  echo "MIME-Version: 1.0"
  echo "Content-Type: text/plain; charset=UTF-8"
  echo
  cat "${BODY_FILE}"
} > "${MIME_FILE}"

RCPT_ARGS=(--mail-rcpt "${RISK_TO}")
IFS=',' read -r -a CC_ARR <<< "${RISK_CC}"
for cc in "${CC_ARR[@]}"; do
  cc="$(echo "${cc}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  [[ -z "${cc}" ]] && continue
  RCPT_ARGS+=(--mail-rcpt "${cc}")
done

log "Sending risk mail To=${RISK_TO} Cc=${RISK_CC}"
if curl --silent --show-error \
  --url "smtps://smtp.gmail.com:465" \
  --ssl-reqd \
  --mail-from "${FROM_EMAIL}" \
  "${RCPT_ARGS[@]}" \
  --user "${SMTP_USER}:${SMTP_APP_PASSWORD}" \
  --upload-file "${MIME_FILE}"; then
  log "Risk notify SENT"
else
  log "WARN: risk notify SMTP failed (deploy may continue)"
fi

rm -f "${BODY_FILE}" "${MIME_FILE}"
exit 0
