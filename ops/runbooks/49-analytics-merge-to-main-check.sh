#!/usr/bin/env bash
# ops/runbooks/49-analytics-merge-to-main-check.sh
#
# Safe merge gate for analytics/report-ui → main.
# Fails if the PR/diff touches anything outside the analytics allowlist
# (live APIs, credentials, schedulers, ingest, mirror writers, etc.).
#
# Usage:
#   bash ops/runbooks/49-analytics-merge-to-main-check.sh
#   bash ops/runbooks/49-analytics-merge-to-main-check.sh origin/main...HEAD
#   BASE=main HEAD=analytics/report-ui bash ops/runbooks/49-analytics-merge-to-main-check.sh
#
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

BASE_REF="${BASE:-origin/main}"
HEAD_REF="${HEAD:-HEAD}"
RANGE="${1:-}"
ALLOWLIST="${REPO_ROOT}/ops/runbooks/analytics-allowlist.txt"

log() { printf '[runbook-49] %s\n' "$*"; }
die() { log "FAIL: $*"; exit 1; }

command -v git >/dev/null 2>&1 || die "git required"
[[ -f "${ALLOWLIST}" ]] || die "Missing allowlist: ${ALLOWLIST}"

if [[ -z "${RANGE}" ]]; then
  if git rev-parse --verify "${BASE_REF}" >/dev/null 2>&1; then
    RANGE="${BASE_REF}...${HEAD_REF}"
  elif git rev-parse --verify main >/dev/null 2>&1; then
    RANGE="main...${HEAD_REF}"
  else
    die "Set BASE/HEAD or pass a git range (e.g. main...analytics/report-ui)"
  fi
fi

log "Checking diff range: ${RANGE}"
CHANGED=()
while IFS= read -r line; do
  [[ -z "${line}" ]] && continue
  CHANGED+=("${line}")
done < <(git diff --name-only "${RANGE}" 2>/dev/null || true)
if [[ "${#CHANGED[@]}" -eq 0 ]]; then
  log "No file changes in range — OK"
  exit 0
fi

# Load allowlist patterns (skip comments / blank)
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

FORBIDDEN_HITS=()
for f in "${CHANGED[@]}"; do
  if path_allowed "${f}"; then
    log "  allow  ${f}"
  else
    log "  BLOCK  ${f}"
    FORBIDDEN_HITS+=("${f}")
  fi
done

# Extra keyword scan on allowed *code* files only (docs may mention forbidden topics)
KEYWORD_HITS=()
for f in "${CHANGED[@]}"; do
  path_allowed "${f}" || continue
  [[ -f "${f}" ]] || continue
  case "${f}" in
    *.md|*.mdc|*.txt|*.sh) continue ;;
  esac
  if grep -nE 'force_live|forceLive|kissflowLive|/process/2/|KISSFLOW_KEY|KISSFLOW_SECRET|settings/kissflow|incremental-sync|schedule-runner' "${f}" >/dev/null 2>&1; then
    KEYWORD_HITS+=("${f}")
    log "  WARN keyword in ${f}"
  fi
done

echo
if [[ "${#FORBIDDEN_HITS[@]}" -gt 0 ]]; then
  log "Blocked paths (not on analytics allowlist):"
  printf '  - %s\n' "${FORBIDDEN_HITS[@]}"
  die "Refuse merge — analytics PRs may only change allowlisted dashboard/report UI + docs."
fi

if [[ "${#KEYWORD_HITS[@]}" -gt 0 ]]; then
  log "Blocked: allowlisted files contain live-API / deploy / credential keywords:"
  printf '  - %s\n' "${KEYWORD_HITS[@]}"
  die "Remove Kissflow live / scheduler / credential references before merge."
fi

log "PASS — analytics diff is allowlist-only; safe to merge to main (Admin UI deploy only)."
log "After merge: deploy Admin UI only — do NOT run schedule-runner or credential scripts."
exit 0
