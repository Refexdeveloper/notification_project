#!/usr/bin/env bash
# Route PostgreSQL schedule_id → app-specific render + send runbook.
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="${REPO_ROOT_OVERRIDE:-$(git -C "${SCRIPT_DIR}" rev-parse --show-toplevel 2>/dev/null || true)}"
if [[ -z "${REPO_ROOT}" || ! -f "${REPO_ROOT}/ops/runbooks/load-kissflow-creds.sh" ]]; then
  REPO_ROOT="$(cd "${SCRIPT_DIR}/../../../.." && pwd)"
fi

SCHEDULE_ID="${SCHEDULE_ID:-}"
export SCHEDULE_ID

PGDATABASE="${PGDATABASE:-engagement_reporting}"
PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-}"
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}"

log() { printf '\n[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
STOP_REASON=""
stop() { printf '\nSTOP: %s\n' "$*" >&2; STOP_REASON="$*"; exit 1; }

# Scheduled sends never give up silently: every Kissflow / render failure is noted, the
# schedule's last snapshot is sent instead, and the notes go to Send history.
DISPATCH_STATE_OWNED=false
if [[ -z "${DISPATCH_STATE_DIR:-}" ]]; then
  DISPATCH_STATE_DIR="$(mktemp -d)"
  DISPATCH_STATE_OWNED=true
fi
export DISPATCH_STATE_DIR
DISPATCH_FALLBACK_ONLY="${DISPATCH_FALLBACK_ONLY:-false}"
FAILURE_NOTES=()
[[ -z "${DISPATCH_FALLBACK_REASON:-}" ]] || FAILURE_NOTES+=("${DISPATCH_FALLBACK_REASON}")
CURRENT_STEP="loading schedule"

note_failure() {
  FAILURE_NOTES+=("$*")
  printf '%s\n' "$*" >> "${DISPATCH_STATE_DIR}/notes" 2>/dev/null || true
  log "WARNING: $*"
}

failure_summary() {
  local out="" note
  for note in "${FAILURE_NOTES[@]+"${FAILURE_NOTES[@]}"}"; do
    out="${out:+${out}; }${note}"
  done
  printf '%s' "${out}"
}

record_dispatch_failure() {
  local reason="$1"
  [[ "${TEST_SEND:-false}" != "true" ]] || return 0
  [[ -n "${APPLICATION_ID:-}" && -n "${TO_LIST:-}" ]] || return 0
  [[ ! -f "${DISPATCH_STATE_DIR}/recorded" ]] || return 0
  DELIVERY_STATUS=FAILED \
  RECIPIENTS="${TO_LIST}${CC:+,${CC}}${BCC:+,${BCC}}" \
  ERROR_MESSAGE="${reason}" \
  REPORT_RUN_ID="report-run-$(date -u +'%Y%m%dT%H%M%SZ')-${SCHEDULE_ID:0:8}" \
    bash "${REPO_ROOT}/ops/runbooks/record-report-delivery.sh" \
    || log "Warning: failed to record dispatch failure (non-fatal)"
  touch "${DISPATCH_STATE_DIR}/recorded"
}

on_dispatch_exit() {
  local rc=$?
  if [[ "${rc}" -ne 0 && ! -f "${DISPATCH_STATE_DIR}/sent" ]]; then
    record_exit_failure "${rc}"
  fi
  if [[ "${DISPATCH_STATE_OWNED}" == "true" ]]; then
    rm -rf "${DISPATCH_STATE_DIR}"
  fi
}

record_exit_failure() {
  local rc="$1" reason notes
  reason="${STOP_REASON:-Failed during ${CURRENT_STEP} (exit ${rc})}"
  notes="$(failure_summary)"
  [[ -z "${notes}" ]] || reason="${notes}; ${reason}"
  printf '%s' "${reason}" > "${DISPATCH_STATE_DIR}/failure" 2>/dev/null || true
  if [[ "${DISPATCH_DEFER_FAILURE_RECORD:-}" != "true" ]]; then
    record_dispatch_failure "${reason}"
  fi
}
trap on_dispatch_exit EXIT

command -v psql >/dev/null 2>&1 || stop "psql is not installed."
command -v jq >/dev/null 2>&1 || stop "jq is not installed."
[[ -n "${SCHEDULE_ID}" ]] || stop "SCHEDULE_ID is required"

log "Loading schedule ${SCHEDULE_ID} from PostgreSQL"
SCHEDULE_SQL="
  SELECT row_to_json(t)::text FROM (
    SELECT
      rs.report_schedule_id::text AS schedule_id,
      rd.name AS schedule_name,
      rdv.config->>'application_id' AS application_id,
      rdv.config->>'process_id' AS process_id,
      rdv.config->>'template_id' AS template_id,
      rdv.config->>'template_name' AS template_name,
      (
        SELECT tb.config->>'application_id'
        FROM engagement_reporting.report_definition_version tb
        WHERE tb.config->>'template_id' = rdv.config->>'template_id'
          AND tb.config->>'application_id' IS NOT NULL
        ORDER BY CASE WHEN tb.config->>'kind' = 'template_only' THEN 0 ELSE 1 END
        LIMIT 1
      ) AS template_application_id,
      rdv.config->>'subject' AS subject,
      rdv.config->>'from_email' AS from_email,
      rdv.config->>'website_filter' AS website_filter,
      rdv.config->>'company_filter' AS company_filter,
      rdv.config->>'user_group_filter' AS user_group_filter,
      rdv.config->>'entity_filter' AS entity_filter,
      rdv.config->>'group_slug' AS group_slug,
      COALESCE(
        json_agg(DISTINCT rr.recipient_email) FILTER (WHERE rr.recipient_type = 'TO'),
        '[]'::json
      ) AS recipients_to,
      COALESCE(
        json_agg(DISTINCT rr.recipient_email) FILTER (WHERE rr.recipient_type = 'CC'),
        '[]'::json
      ) AS recipients_cc,
      COALESCE(
        json_agg(DISTINCT rr.recipient_email) FILTER (WHERE rr.recipient_type = 'BCC'),
        '[]'::json
      ) AS recipients_bcc
    FROM engagement_reporting.report_schedule rs
    JOIN engagement_reporting.report_definition_version rdv
      ON rdv.report_definition_version_id = rs.report_definition_version_id
    JOIN engagement_reporting.report_definition rd
      ON rd.report_definition_id = rdv.report_definition_id
    LEFT JOIN engagement_reporting.report_recipient rr
      ON rr.report_schedule_id = rs.report_schedule_id
    WHERE rs.report_schedule_id = '${SCHEDULE_ID}'::uuid
    GROUP BY rs.report_schedule_id, rd.name, rdv.config
  ) t;
"
SCHEDULE_JSON=""
for schedule_load_attempt in 1 2 3 4 5; do
  if SCHEDULE_JSON="$(PGOPTIONS="-c statement_timeout=30000" psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "${SCHEDULE_SQL}")"; then
    [[ -n "${SCHEDULE_JSON}" ]] && break
  fi
  SCHEDULE_JSON=""
  log "Schedule load attempt ${schedule_load_attempt} failed; retrying"
  sleep 3
done
[[ -n "${SCHEDULE_JSON}" ]] || stop "Schedule not found: ${SCHEDULE_ID}"

APPLICATION_ID="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.application_id // empty')"
TEMPLATE_APP_ID="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.template_application_id // empty')"
TEMPLATE_NAME="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.template_name // empty')"
PROCESS_ID="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.process_id // empty')"
TO_LIST="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.recipients_to | join(",")')"
CC_LIST="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.recipients_cc | join(",")')"
BCC_LIST="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '(.recipients_bcc // []) | join(",")')"
export TEMPLATE_ID="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.template_id // empty')"
export TEMPLATE_NAME
export FROM_EMAIL="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.from_email // empty')"
export SUBJECT="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.subject // empty')"
export TO_LIST RECIPIENT="${TO_LIST}"

# Prefer live template name from PostgreSQL (Admin UI rename) over stale schedule config.
if [[ "${TEMPLATE_ID}" =~ ^[0-9a-fA-F-]{36}$ ]]; then
  LIVE_TEMPLATE_NAME="$(PGOPTIONS="-c statement_timeout=15000" psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
    SELECT COALESCE(NULLIF(rt.name, ''), '')
    FROM engagement_reporting.report_template rt
    WHERE rt.report_template_id = '${TEMPLATE_ID}'::uuid
    LIMIT 1;
  " 2>/dev/null | tr -d '\r' || true)"
  if [[ -n "${LIVE_TEMPLATE_NAME}" ]]; then
    export TEMPLATE_NAME="${LIVE_TEMPLATE_NAME}"
    log "Report title source: live template name '${TEMPLATE_NAME}'"
  fi
fi
if [[ -z "${TEMPLATE_NAME}" && -n "${SUBJECT}" ]]; then
  log "Report title source: schedule subject '${SUBJECT}'"
fi

if [[ -n "${TEMPLATE_APP_ID}" && "${TEMPLATE_APP_ID}" != "${APPLICATION_ID}" ]]; then
  log "Schedule config application_id=${APPLICATION_ID} does not match template binding (${TEMPLATE_APP_ID}). Using template application."
  APPLICATION_ID="${TEMPLATE_APP_ID}"
fi

if [[ -n "${TEST_RECIPIENT:-}" ]]; then
  export TEST_SEND=true
  export RECIPIENT="${TEST_RECIPIENT}"
  export TO_LIST="${TEST_RECIPIENT}"
  export CC=""
  export BCC=""
  log "Test send: delivering only to ${RECIPIENT} (Cc and Bcc cleared)"
else
  export TEST_SEND=false
  export RECIPIENT="${TO_LIST}"
  export CC="${CC_LIST}"
  export BCC="${BCC_LIST}"
fi

# Run one ingest/render runbook for a scheduled send. Failures are noted, never fatal.
run_step() {
  local label="$1" budget="$2"
  shift 2
  CURRENT_STEP="${label}"
  if [[ "${DISPATCH_FALLBACK_ONLY}" == "true" ]]; then
    log "Skipping ${label} — sending the last snapshot"
    return 1
  fi
  local rc=0
  if [[ "${budget}" =~ ^[0-9]+$ && "${budget}" -gt 0 ]] && command -v timeout >/dev/null 2>&1; then
    timeout -k 15s "${budget}" bash "$@" || rc=$?
  else
    bash "$@" || rc=$?
  fi
  if [[ "${rc}" -ne 0 ]]; then
    if [[ "${rc}" -eq 124 || "${rc}" -eq 137 ]]; then
      note_failure "${label} timed out after ${budget}s"
    else
      note_failure "${label} failed (exit ${rc})"
    fi
    return 1
  fi
  return 0
}

# Render into a clean file so a stale *-latest.html from another schedule is never mailed.
render_report() {
  local label="$1" script="$2" latest="$3"
  rm -f "${latest}"
  if run_step "${label}" "${RENDER_BUDGET_SEC:-1200}" "${script}"; then
    [[ -s "${latest}" ]] && return 0
    note_failure "${label} produced no report"
  fi
  rm -f "${latest}"
  return 1
}

pg_scalar() {
  psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "$1" 2>/dev/null \
    | tr -d '\r' | head -n 1 || true
}

scheduled_stored_records_ready() {
  [[ "${TEST_SEND:-false}" == "true" ]] && return 1
  [[ -n "${SCHEDULE_ID:-}" ]] || return 1
  local script="${REPO_ROOT}/services/engagement-pipeline/scripts/check-stored-report-ready.js"
  local json=""
  if [[ -f "${script}" ]] && command -v node >/dev/null 2>&1; then
    json="$(
      APPLICATION_ID="${APPLICATION_ID}" \
      ENVIRONMENT="${ENVIRONMENT:-production}" \
      node "${script}" 2>/dev/null || true
    )"
    if [[ -n "${json}" ]] && jq -e '.ready == true' >/dev/null 2>&1 <<< "${json}"; then
      return 0
    fi
    log "Stored records not ready for ${APPLICATION_ID}: ${json:-check_failed}"
    return 1
  fi
  local n
  n="$(pg_scalar "SELECT COALESCE(jsonb_array_length(source_payload->'engagement_cache'->'records'),0)::text FROM engagement_reporting.application WHERE environment='${ENVIRONMENT:-production}' AND application_id='${APPLICATION_ID}' AND is_current = true")"
  [[ "${n:-0}" =~ ^[0-9]+$ ]] && [[ "${n}" -gt 0 ]]
}

# Scheduled sends never pull Kissflow. Use the hourly/midnight store, else the last DB snapshot.
export_stored_records_ready() {
  if scheduled_stored_records_ready; then
    export STORED_RECORDS_READY=true
    return 0
  fi
  export STORED_RECORDS_READY=false
  return 1
}

scheduled_use_store_or_snapshot() {
  local has_snapshot_fn="${1:-}"
  if export_stored_records_ready; then
    log "Scheduled send uses PostgreSQL engagement_cache records for ${APPLICATION_ID}"
    return 0
  fi
  if [[ -n "${has_snapshot_fn}" ]] && "${has_snapshot_fn}"; then
    log "Stored records not ready — rendering from the existing PostgreSQL snapshot (no Kissflow pull)"
    return 0
  fi
  if process_has_snapshot "${PROCESS_ID:-}"; then
    log "Stored records not ready — rendering from the existing PostgreSQL snapshot (no Kissflow pull)"
    return 0
  fi
  note_failure "Stored records not ready and no PostgreSQL snapshot for ${APPLICATION_ID}"
  return 1
}

ist_format() {
  printf "to_char((%s) AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM') || ' IST'" "$1"
}

cache_as_of() {
  pg_scalar "SELECT $(ist_format updated_at) FROM engagement_reporting.report_html_cache
             WHERE cache_key = '$(printf '%s' "$1" | sed "s/'/''/g")' LIMIT 1"
}

snapshot_as_of() {
  pg_scalar "SELECT $(ist_format 'MAX(COALESCE(load_completed_at, extraction_completed_at, created_at))')
             FROM engagement_reporting.snapshot_run
             WHERE application_id = '${APPLICATION_ID}'
               AND environment = '${ENVIRONMENT:-production}'
               AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')"
}

report_cache_key() {
  case "${APPLICATION_ID}" in
    Lead_Trcaker_A00)
      website_key="$(printf '%s' "${WEBSITE_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      entity_key="$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      if [[ "${website_key}" == "rmc" && "${entity_key}" == "rilrmc" ]]; then
        echo "lead-tracker:rmc:ril_rmc"
      else
        echo "lead-tracker:${GROUP_SLUG:-modepro}"
      fi
      ;;
    IT_Service_Management_A00)
      # v6: Source panels built via Node (raw HTML styles) for Refex + Extrovis
      echo "itsm:v6:${ITSM_PROCESS_ID:-Live_IT_Service_Request_A00}:${ENTITY_FILTER:-all}:${ENVIRONMENT:-production}"
      ;;
    Project_Management_Tracker_A00)
      echo "pm:v2:$(printf '%s' "${ENTITY_FILTER:-common}" | tr '[:upper:]' '[:lower:]'):${ENVIRONMENT:-production}"
      ;;
    Solar_Site_Expense_Governance_Syst_A00)
      echo "solar:v1:${SOLAR_PROCESS_ID:-${PROCESS_ID:-Technician_Reimbursement__YTLM}}:${ENVIRONMENT:-production}"
      ;;
    EMS_001_A00)
      echo "expense:v2:$(printf '%s' "${ENTITY_FILTER:-common}" | tr '[:upper:]' '[:lower:]'):${ENVIRONMENT:-production}"
      ;;
    Expense_and_Travel_Management_A00)
      echo "travel:v5:${ENTITY_FILTER:-Venwind}:${ENVIRONMENT:-production}"
      ;;
    *) echo "${APPLICATION_ID}:${ENVIRONMENT:-production}" ;;
  esac
}

process_has_snapshot() {
  local process_id="${1:-${PROCESS_ID}}"
  local n
  n="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
    SELECT count(*)::text
    FROM engagement_reporting.snapshot_run
    WHERE application_id = '${APPLICATION_ID}'
      AND process_id = '${process_id}'
      AND environment = '${ENVIRONMENT:-production}'
      AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
  " 2>/dev/null | tr -d '[:space:]')"
  [[ "${n:-0}" =~ ^[0-9]+$ ]] && [[ "${n}" -gt 0 ]]
}

dispatch_pm_style_process() {
  local slug="$1"
  local default_process="$2"
  local app_name="$3"
  local process_name="$4"
  local default_subject="$5"
  local report_body="$6"
  local render_script="${7:-${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/23-render-process-html-report.sh}"
  export REPORT_SLUG="${slug}"
  if [[ -z "${PROCESS_ID}" ]]; then
    export PROCESS_ID="${default_process}"
  fi
  export APPLICATION_NAME="${app_name}"
  export PROCESS_NAME="${process_name}"
  export SUBJECT="${SUBJECT:-${default_subject}}"
  export REPORT_BODY="${report_body}"
  local latest="${REPO_ROOT}/templates/generated/${slug}-report-latest.html"
  if [[ "${TEST_SEND}" == "true" ]]; then
    log "Test send: live Kissflow ingest for ${APPLICATION_ID}/${PROCESS_ID}"
    # Prefer incremental when a snapshot exists (fast). Full only on first load.
    if process_has_snapshot "${PROCESS_ID}"; then
      export FULL_INGEST=false
    else
      export FULL_INGEST=true
    fi
    if ! bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/22-ingest-process-and-load.sh"; then
      if process_has_snapshot "${PROCESS_ID}"; then
        log "Live ingest failed for ${app_name} — rendering from existing snapshot (entity=${ENTITY_FILTER:-common})"
      else
        stop "Live ingest failed and no ${app_name} snapshot exists. Fix ingest, then retry Test Send."
      fi
    fi
    send_test_report \
      "${latest}" \
      "$(report_cache_key)" \
      "${render_script}"
    log "${app_name} test send completed"
  else
    log "Step 1/3: Load stored records for ${app_name}"
    local can_render=1
    if ! scheduled_use_store_or_snapshot; then
      can_render=0
    fi
    log "Step 2/3: Rendering ${app_name} report"
    if [[ "${can_render}" -eq 1 ]]; then
      render_report "${app_name} render" "${render_script}" "${latest}" || true
    else
      rm -f "${latest}"
    fi
    log "Step 3/3: Sending ${app_name} report"
    send_cached_report "${latest}" "$(report_cache_key)"
    log "${app_name} ingest-render-send completed"
  fi
}

# Travel Management: ingest ALL registered processes, then render one entity-scoped report.
ingest_travel_processes() {
  local pid ok=0 failed=()
  local saved_full="${FULL_INGEST:-false}"
  for pid in ${TRAVEL_PROCESS_IDS}; do
    [[ -n "${pid}" ]] || continue
    export PROCESS_ID="${pid}"
    if process_has_snapshot "${pid}"; then
      export FULL_INGEST="${saved_full}"
      log "Travel ingest ${pid} (incremental unless FULL_INGEST=true)"
    else
      export FULL_INGEST=true
      log "No snapshot for ${pid} — full Kissflow ingest"
    fi
    if [[ "${TEST_SEND}" == "true" ]]; then
      if bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/22-ingest-process-and-load.sh"; then
        ok=$((ok + 1))
      else
        failed+=("${pid}")
        log "WARNING: ingest failed for ${APPLICATION_ID}/${pid}"
      fi
    elif run_step "Travel Kissflow ingest ${pid}" "${INGEST_BUDGET_SEC:-1200}" \
      "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/22-ingest-process-and-load.sh"; then
      ok=$((ok + 1))
    else
      failed+=("${pid}")
    fi
  done
  export FULL_INGEST="${saved_full}"
  if [[ "${ok}" -eq 0 ]]; then
    local snap=0 pid2
    for pid2 in ${TRAVEL_PROCESS_IDS}; do
      if process_has_snapshot "${pid2}"; then
        snap=1
        break
      fi
    done
    if [[ "${snap}" -eq 1 ]]; then
      log "WARNING: Travel Kissflow ingest failed for every process — rendering from the latest PostgreSQL snapshot"
      return 0
    fi
    return 1
  fi
  if [[ ${#failed[@]} -gt 0 ]]; then
    log "Continuing with ${ok} process snapshot(s); failed: ${failed[*]}"
  fi
  return 0
}

dispatch_travel_usage_report() {
  export REPORT_SLUG="travel"
  export APPLICATION_NAME="Travel Management"
  export PROCESS_NAME="Travel Management (combined)"
  local travel_desk=0
  case "$(printf '%s' "${SUBJECT:-} ${SCHEDULE_NAME:-} ${TEMPLATE_NAME:-}" | tr '[:upper:]' '[:lower:]')" in
    *travel\ desk*) travel_desk=1 ;;
  esac
  export SUBJECT="${SUBJECT:-Kissflow - ${ENTITY_FILTER:-Venwind} Travel Management Daily Usage Report}"
  if [[ "$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]')" == "ril_rmc" ]]; then
    export SUBJECT="RMC - Travel Management - Report ($(LC_TIME=C TZ=Asia/Kolkata date +'%d-%b-%Y'))"
  fi
  if [[ "${travel_desk}" == "1" ]]; then
    export SUBJECT="${SUBJECT:-Refex Travel Desk Daily Usage Report}"
    if [[ "${SUBJECT}" != *[Tt]ravel*[Dd]esk* ]]; then
      export SUBJECT="Refex Travel Desk Daily Usage Report"
    fi
    export APPLICATION_NAME="Travel Desk"
    export PROCESS_NAME="Travel Request"
    export REPORT_BODY="Refex only. Travel Desk = Travel Request process. Does not include Travel Advance or Travel Expense."
    export TRAVEL_PROCESS_IDS="Travel_Management_A02"
  elif [[ "$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]')" == "ril_rmc" ]]; then
    export REPORT_BODY="RIL_RMC only. Travel Request, Travel Expense, and Travel Advance whose entity code is RIL_RMC. Venwind and Refex reports exclude this entity code."
    export TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-Advance_Payment_Request_Process_A01 Expense_Management_A03 Travel_Management_A02}"
  else
    export REPORT_BODY="${ENTITY_FILTER:-Venwind} only. Combines Travel Request, Travel Expense, and Travel Advance."
    export TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-Advance_Payment_Request_Process_A01 Expense_Management_A03 Travel_Management_A02}"
  fi
  local latest="${REPO_ROOT}/templates/generated/travel-report-latest.html"
  local render_script="${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/24-render-travel-html-report.sh"
  if [[ "${TEST_SEND}" == "true" ]]; then
    export PROCESS_ID="Travel_Management_A02"
    if [[ "${FULL_INGEST:-false}" == "true" ]]; then
      log "Test send: FULL_INGEST — full Kissflow pull for all Travel processes (entity=${ENTITY_FILTER})"
      ingest_travel_processes || true
    else
      export FULL_INGEST=false
      log "Test send: incremental Travel sync (delta since watermark; same as PM/ITSM test send)"
      ingest_travel_processes || true
    fi
    log "Test send: render + cache Travel report (same path as scheduled send)"
    bash "${render_script}"
    [[ -f "${latest}" ]] || stop "Render did not produce ${latest}"
    bash "${REPO_ROOT}/ops/runbooks/cache-report-html.sh" "${latest}" "$(report_cache_key)" \
      || log "Warning: failed to cache rendered report (non-fatal)"
    bash "${REPO_ROOT}/ops/runbooks/cache-report-html.sh" "${latest}" "$(schedule_cache_key)" \
      || true
    export REPORT_FILE_OVERRIDE="${latest}"
    export DELIVERY_KIND="test"
    bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/07-send-email-report.sh"
    log "Travel Management test send completed (${ENTITY_FILTER})"
  else
    log "Step 1/3: Load stored Travel records"
    export FULL_INGEST=false
    local can_render=1
    if export_stored_records_ready; then
      log "Scheduled Travel send uses PostgreSQL engagement_cache records"
    else
      local travel_snap=0 pid
      for pid in ${TRAVEL_PROCESS_IDS}; do
        if process_has_snapshot "${pid}"; then
          travel_snap=1
          break
        fi
      done
      if [[ "${travel_snap}" -eq 1 ]]; then
        log "Travel stored records not ready — rendering from the existing PostgreSQL snapshot (no Kissflow pull)"
      else
        note_failure "No Travel snapshot to render from"
        can_render=0
      fi
    fi
    log "Step 2/3: Rendering ${ENTITY_FILTER} Travel usage report"
    if [[ "${can_render}" -eq 1 ]]; then
      render_report "Travel render" "${render_script}" "${latest}" || true
    else
      rm -f "${latest}"
    fi
    log "Step 3/3: Sending ${ENTITY_FILTER} Travel usage report"
    send_cached_report "${latest}" "$(report_cache_key)"
    log "Travel Management ingest-render-send completed (${ENTITY_FILTER})"
  fi
}

schedule_cache_key() {
  echo "schedule:${SCHEDULE_ID}"
}

resolve_test_report_file() {
  local report_file="$1"
  local cache_key="$2"
  local cache_prefix="${3:-}"
  mkdir -p "$(dirname "${report_file}")"

  local key
  for key in "$(schedule_cache_key)" "${cache_key}"; do
    if bash "${REPO_ROOT}/ops/runbooks/load-cached-report-html.sh" "${key}" "${report_file}"; then
      log "Test send: loaded cached report from PostgreSQL (${key})"
      return 0
    fi
  done

  if bash "${REPO_ROOT}/ops/runbooks/load-latest-cached-report-html.sh" \
    "${APPLICATION_ID}" "${report_file}" "${cache_prefix}"; then
    log "Test send: loaded latest cached report for ${APPLICATION_ID}${cache_prefix:+ (${cache_prefix}*)}"
    return 0
  fi

  if [[ -f "${report_file}" ]]; then
    log "Test send: using on-disk report ${report_file}"
    return 0
  fi
  return 1
}

send_test_report() {
  local report_file="$1"
  local cache_key="$2"
  local render_runbook="${3:-}"
  local cache_prefix="${4:-}"
  export REPORT_CACHE_KEY="${cache_key}"
  export REPORT_CACHE_KEY_SCHEDULE="$(schedule_cache_key)"
  # Prefer re-render so a newly published template is used. Cached HTML is only a
  # fallback when no render runbook is available (avoids sending stale schedule:* cache).
  if [[ -n "${render_runbook}" ]]; then
    log "Test send: rendering from PostgreSQL snapshot (after incremental ingest)"
    bash "${render_runbook}"
    [[ -f "${report_file}" ]] || stop "Render did not produce ${report_file}"
    bash "${REPO_ROOT}/ops/runbooks/cache-report-html.sh" "${report_file}" "${cache_key}" \
      || log "Warning: failed to cache rendered report (non-fatal)"
    bash "${REPO_ROOT}/ops/runbooks/cache-report-html.sh" "${report_file}" "${REPORT_CACHE_KEY_SCHEDULE}" \
      || true
  elif ! resolve_test_report_file "${report_file}" "${cache_key}" "${cache_prefix}"; then
    stop "No cached report for ${cache_key}. Run one full scheduled send first, then retry test email."
  fi
  export REPORT_FILE_OVERRIDE="${report_file}"
  export DELIVERY_KIND="test"
  bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/07-send-email-report.sh"
}

# Cache keys that hold this schedule's own last report, newest scope first. Travel keys are
# shared by schedules with different scope (Travel Desk vs Travel Daily), so only the
# schedule key is safe there. Never fall back to another entity's report.
fallback_cache_keys() {
  local cache_key="$1"
  schedule_cache_key
  if [[ -n "${cache_key}" && "${APPLICATION_ID}" != "Expense_and_Travel_Management_A00" ]]; then
    printf '%s\n' "${cache_key}"
  fi
}

skip_empty_scheduled_report() {
  local report_file="${1:-}"
  [[ "${TEST_SEND:-false}" == "true" ]] && return 1
  [[ -n "${SCHEDULE_ID:-}" ]] || return 1
  local total=""
  local html_script="${REPO_ROOT}/services/engagement-pipeline/scripts/read-scheduled-report-total.js"
  if [[ -n "${report_file}" && -s "${report_file}" && -f "${html_script}" ]]; then
    local html_json=""
    html_json="$(node "${html_script}" "${report_file}" 2>/dev/null || true)"
    if [[ -n "${html_json}" ]]; then
      total="$(jq -r '.total // empty' <<< "${html_json}" 2>/dev/null || true)"
    fi
  fi
  if [[ ! "${total}" =~ ^[0-9]+$ ]]; then
    local script="${REPO_ROOT}/services/engagement-pipeline/scripts/count-scheduled-report-total.js"
    [[ -f "${script}" ]] || return 1
    local json=""
    json="$(
      APPLICATION_ID="${APPLICATION_ID}" \
      PROCESS_ID="${PROCESS_ID:-}" \
      ENTITY_FILTER="${ENTITY_FILTER:-}" \
      WEBSITE_FILTER="${WEBSITE_FILTER:-}" \
      TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-}" \
      ENVIRONMENT="${ENVIRONMENT:-production}" \
      node "${script}" 2>/dev/null || true
    )"
    [[ -n "${json}" ]] || return 1
    total="$(jq -r '.total // empty' <<< "${json}" 2>/dev/null || true)"
  fi
  [[ "${total}" =~ ^[0-9]+$ ]] || return 1
  [[ "${total}" -eq 0 ]] || return 1
  log "Scheduled send skipped for ${SCHEDULE_ID}: total count is 0"
  DELIVERY_STATUS=SKIPPED \
  RECIPIENTS="${TO_LIST}${CC:+,${CC}}${BCC:+,${BCC}}" \
  ERROR_MESSAGE="Skipped: total count is 0" \
  REPORT_RUN_ID="report-run-$(date -u +'%Y%m%dT%H%M%SZ')-${SCHEDULE_ID:0:8}" \
    bash "${REPO_ROOT}/ops/runbooks/record-report-delivery.sh" \
    || log "Warning: failed to record skipped send (non-fatal)"
  if [[ -n "${DISPATCH_STATE_DIR:-}" && -d "${DISPATCH_STATE_DIR}" ]]; then
    touch "${DISPATCH_STATE_DIR}/sent" "${DISPATCH_STATE_DIR}/recorded"
  fi
  exit 0
}

send_cached_report() {
  local report_file="$1"
  local cache_key="${2:-}"
  local from_cache="" key as_of=""
  CURRENT_STEP="loading last snapshot"
  mkdir -p "$(dirname "${report_file}")"
  if [[ ! -s "${report_file}" ]]; then
    rm -f "${report_file}"
    while IFS= read -r key; do
      [[ -n "${key}" ]] || continue
      if bash "${REPO_ROOT}/ops/runbooks/load-cached-report-html.sh" "${key}" "${report_file}"; then
        from_cache="${key}"
        log "Scheduled send: using last snapshot from PostgreSQL (${key})"
        break
      fi
    done < <(fallback_cache_keys "${cache_key}")
  fi
  [[ -s "${report_file}" ]] || stop "Report could not be rendered and no earlier snapshot is cached for schedule ${SCHEDULE_ID}"
  skip_empty_scheduled_report "${report_file}"

  export REPORT_CACHE_KEY="$(report_cache_key)"
  export REPORT_CACHE_KEY_SCHEDULE="$(schedule_cache_key)"
  if [[ ${#FAILURE_NOTES[@]} -gt 0 || -n "${from_cache}" ]]; then
    if [[ -n "${from_cache}" ]]; then
      as_of="$(cache_as_of "${from_cache}")"
    else
      as_of="$(snapshot_as_of)"
      bash "${REPO_ROOT}/ops/runbooks/cache-report-html.sh" "${report_file}" "${REPORT_CACHE_KEY}" \
        || log "Warning: failed to cache rendered report (non-fatal)"
    fi
    as_of="${as_of:-the last successful refresh}"
    export ERROR_MESSAGE="Sent last snapshot (data as of ${as_of}). $(failure_summary)"
    log "Scheduled send: ${ERROR_MESSAGE}"
  fi
  export REPORT_FILE_OVERRIDE="${report_file}"
  CURRENT_STEP="sending email"
  bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/07-send-email-report.sh"
}

export APPLICATION_ID
export PROCESS_ID
export ENVIRONMENT="${ENVIRONMENT:-production}"
export ITSM_PROCESS_ID="${PROCESS_ID:-Live_IT_Service_Request_A00}"
export PM_PROCESS_ID="${PROCESS_ID:-Project_Sub_Task_A01}"
export PM_APP_ID="${PM_APP_ID:-Project_Management_Tracker_A00}"
export SOLAR_APP_ID="${SOLAR_APP_ID:-Solar_Site_Expense_Governance_Syst_A00}"
export SOLAR_PROCESS_ID="${PROCESS_ID:-Technician_Reimbursement__YTLM}"
export ITSM_APP_ID="${ITSM_APP_ID:-IT_Service_Management_A00}"

# Entity scope comes from the schedule.
# Live_IT_Service_Request_A00 always counts the whole process (no Entity=Refex).
# Travel defaults to Venwind (one email per entity; all three app processes are combined).
ENTITY_FILTER="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.entity_filter // empty')"
if [[ "${APPLICATION_ID}" == "IT_Service_Management_A00" ]]; then
  if [[ "${ITSM_PROCESS_ID}" == "Live_IT_Service_Request_A00" ]]; then
    ENTITY_FILTER=""
  fi
  if [[ "${ENTITY_FILTER}" == "all" || "${ENTITY_FILTER}" == "*" ]]; then
    ENTITY_FILTER=""
  fi
elif [[ "${APPLICATION_ID}" == "Expense_and_Travel_Management_A00" ]]; then
  case "$(printf '%s' "${SUBJECT:-} ${SCHEDULE_NAME:-} ${TEMPLATE_NAME:-}" | tr '[:upper:]' '[:lower:]')" in
    *travel\ desk*)
      export TRAVEL_PROCESS_IDS="Travel_Management_A02"
      ;;
    *)
      export TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-Advance_Payment_Request_Process_A01 Expense_Management_A03 Travel_Management_A02}"
      ;;
  esac
  local_entity="$(printf '%s' "${ENTITY_FILTER}" | tr '[:upper:]' '[:lower:]')"
  if [[ -z "${ENTITY_FILTER}" || "${local_entity}" == "all" || "${local_entity}" == "*" || "${local_entity}" == "both" ]]; then
    ENTITY_FILTER="Venwind"
  fi
fi
export ENTITY_FILTER
export TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-}"

[[ -n "${APPLICATION_ID}" ]] || stop "Schedule ${SCHEDULE_ID} has no application_id in config"
if [[ "${TEST_SEND}" != "true" ]]; then
  [[ -n "${TO_LIST}" ]] || stop "No To recipients on schedule ${SCHEDULE_ID}. Configure in Admin UI first."
fi
if [[ "${APPLICATION_ID}" == "Lead_Trcaker_A00" ]]; then
  rmc_website="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.website_filter // .company_filter // empty' | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
  rmc_entity="$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
  if [[ "${rmc_website}" == "rmc" && "${rmc_entity}" == "rilrmc" ]]; then
    export SUBJECT="RMC - Lead Management - Report ($(LC_TIME=C TZ=Asia/Kolkata date +'%d-%b-%Y'))"
  fi
fi
[[ -n "${FROM_EMAIL}" ]] || stop "No from_email on schedule ${SCHEDULE_ID}. Configure in Admin UI first."

# Fallback must send the saved report without another Kissflow pull.
send_last_saved_report() {
  local latest=""
  case "${APPLICATION_ID}" in
    Lead_Trcaker_A00)
      export GROUP_SLUG="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.group_slug // empty')"
      export GROUP_NAME="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.user_group_filter // .company_filter // .website_filter // .schedule_name // empty')"
      export WEBSITE_FILTER="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.website_filter // .company_filter // empty')"
      [[ -n "${WEBSITE_FILTER}" ]] || stop "Lead Tracker schedule ${SCHEDULE_ID} has no website filter — will not send the full report."
      [[ -n "${GROUP_SLUG}" ]] || export GROUP_SLUG="$(printf '%s' "${WEBSITE_FILTER}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-')"
      website_key="$(printf '%s' "${WEBSITE_FILTER}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      entity_key="$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      if [[ "${website_key}" == "rmc" && "${entity_key}" == "rilrmc" ]]; then
        export WEBSITE_FILTER="RMC"
        export ENTITY_FILTER="RIL_RMC"
        export GROUP_SLUG="rmc"
      fi
      latest="${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html"
      ;;
    IT_Service_Management_A00)
      latest="${REPO_ROOT}/templates/generated/report-latest.html"
      ;;
    Project_Management_Tracker_A00)
      latest="${REPO_ROOT}/templates/generated/pm-report-latest.html"
      ;;
    Solar_Site_Expense_Governance_Syst_A00)
      export SOLAR_PROCESS_ID="${PROCESS_ID:-Technician_Reimbursement__YTLM}"
      latest="${REPO_ROOT}/templates/generated/solar-report-latest.html"
      ;;
    EMS_001_A00)
      latest="${REPO_ROOT}/templates/generated/expense-report-latest.html"
      ;;
    Expense_and_Travel_Management_A00)
      latest="${REPO_ROOT}/templates/generated/travel-report-latest.html"
      ;;
    *)
      latest="${REPO_ROOT}/templates/generated/$(printf '%s' "${APPLICATION_ID}" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-')-report-latest.html"
      ;;
  esac
  rm -f "${latest}"
  send_cached_report "${latest}" "$(report_cache_key)"
}

if [[ "${DISPATCH_FALLBACK_ONLY}" == "true" && "${TEST_SEND}" != "true" ]]; then
  log "Kissflow refresh did not finish — sending the last saved report to the configured recipients"
  # shellcheck source=/dev/null
  source "${REPO_ROOT}/ops/runbooks/load-smtp-creds.sh"
  send_last_saved_report
  log "Last saved report sent for schedule ${SCHEDULE_ID}"
  exit 0
fi

if [[ "${APPLICATION_ID}" == "Expense_and_Travel_Management_A00" ]]; then
  log "Dispatching ${APPLICATION_ID} schedule ${SCHEDULE_ID}${TEMPLATE_NAME:+ · template ${TEMPLATE_NAME}} · processes ${TRAVEL_PROCESS_IDS} · entity ${ENTITY_FILTER}"
else
  log "Dispatching ${APPLICATION_ID} schedule ${SCHEDULE_ID}${TEMPLATE_NAME:+ · template ${TEMPLATE_NAME}}${PROCESS_ID:+ · process ${PROCESS_ID}}${ENTITY_FILTER:+ · entity ${ENTITY_FILTER}}"
fi

# shellcheck source=/dev/null
source "${REPO_ROOT}/ops/runbooks/load-kissflow-creds.sh"
# shellcheck source=/dev/null
source "${REPO_ROOT}/ops/runbooks/load-smtp-creds.sh"

case "${APPLICATION_ID}" in
  Lead_Trcaker_A00)
    export GROUP_SLUG="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.group_slug // empty')"
    export GROUP_NAME="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.user_group_filter // .company_filter // .website_filter // .schedule_name // empty')"
    export WEBSITE_FILTER="$(printf '%s' "${SCHEDULE_JSON}" | jq -r '.website_filter // .company_filter // empty')"
    export PROCESS_ID="${PROCESS_ID:-Lead_tracker_1_A00}"
    [[ -n "${WEBSITE_FILTER}" ]] || stop "Lead Tracker schedule ${SCHEDULE_ID} has no website filter — will not send the full report."
    [[ -n "${GROUP_SLUG}" ]] || export GROUP_SLUG="$(printf '%s' "${WEBSITE_FILTER}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-')"
    website_key="$(printf '%s' "${WEBSITE_FILTER}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
    entity_key="$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
    if [[ "${website_key}" == "rmc" && "${entity_key}" == "rilrmc" ]]; then
      export WEBSITE_FILTER="RMC"
      export ENTITY_FILTER="RIL_RMC"
      export GROUP_NAME="RMC"
      export GROUP_SLUG="rmc"
      export SUBJECT="RMC - Lead Management - Report ($(LC_TIME=C TZ=Asia/Kolkata date +'%d-%b-%Y'))"
      log "Lead Management RMC report: Form/Website RMC and entity code RIL_RMC"
    fi
    if [[ "${TEST_SEND}" == "true" ]]; then
      log "Lead Tracker: live Kissflow counts (same Website + FY + no-draft rules as the dashboard)"
    else
      log "Lead Tracker: stored PostgreSQL records (same Website + FY + no-draft rules as the dashboard)"
    fi
    if [[ "${TEST_SEND}" == "true" ]]; then
      send_test_report \
        "${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html" \
        "$(report_cache_key)" \
        "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/17-render-lead-tracker-html-report.sh" \
        "lead-tracker:"
      log "Lead Tracker test send completed"
    else
      log "Step 2/3: Rendering Lead Tracker report"
      if scheduled_use_store_or_snapshot; then
        render_report "Lead Tracker render" \
          "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/17-render-lead-tracker-html-report.sh" \
          "${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html" || true
      else
        rm -f "${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html"
      fi
      log "Step 3/3: Sending Lead Tracker report"
      send_cached_report "${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html" "$(report_cache_key)"
      log "Lead Tracker ingest-render-send completed"
    fi
    ;;
  IT_Service_Management_A00)
    export SUBJECT="${SUBJECT:-Kissflow - User Signin Report}"
    itsm_has_snapshot() {
      local n
      n="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
        SELECT count(*)::text
        FROM engagement_reporting.snapshot_run
        WHERE application_id = '${ITSM_APP_ID}'
          AND process_id = '${ITSM_PROCESS_ID}'
          AND environment = '${ENVIRONMENT:-production}'
          AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
      " 2>/dev/null | tr -d '[:space:]')"
      [[ "${n:-0}" =~ ^[0-9]+$ ]] && [[ "${n}" -gt 0 ]]
    }
    # Healthy = recent completed/partial run with items (avoids sparse deltas).
    # Extrovis process is small (often <10 tickets) — do not force FULL_INGEST forever.
    itsm_snapshot_healthy() {
      local n min_count=10
      case "${ITSM_PROCESS_ID}" in
        *Extrovis*|*extrovis*) min_count=1 ;;
      esac
      n="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
        SELECT COALESCE(MAX(item_record_count), 0)::text
        FROM engagement_reporting.snapshot_run
        WHERE application_id = '${ITSM_APP_ID}'
          AND process_id = '${ITSM_PROCESS_ID}'
          AND environment = '${ENVIRONMENT:-production}'
          AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
          AND COALESCE(load_completed_at, extraction_completed_at, created_at) > now() - interval '7 days'
      " 2>/dev/null | tr -d '[:space:]')"
      [[ "${n:-0}" =~ ^[0-9]+$ ]] && [[ "${n}" -ge "${min_count}" ]]
    }
    if [[ "${TEST_SEND}" == "true" ]]; then
      # Fast path: render from PostgreSQL. Live Today/SLA/Source still overlay in 06-render.
      # Extrovis-process entity emails (Extrovis / Kavis / ModePro): never FULL_INGEST on
      # test-send — same as scheduled path (ingest hangs / 504 / empties KPI SQL).
      case "${ITSM_PROCESS_ID}" in
        *Extrovis*|*extrovis*)
          log "Test send: skip ingest for Extrovis-process entity report (live overlay in render)"
          ;;
        *)
          if ! itsm_has_snapshot || ! itsm_snapshot_healthy; then
            log "Test send: snapshot missing/sparse for ${ITSM_PROCESS_ID} — one-time FULL_INGEST"
            export FULL_INGEST=true
            bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/09-ingest-and-load.sh" \
              || log "WARNING: ITSM ingest failed — rendering from existing snapshot"
          else
            log "Test send: using PostgreSQL snapshot for ${ITSM_PROCESS_ID} (no Kissflow pull — fast)"
          fi
          ;;
      esac
      send_test_report \
        "${REPO_ROOT}/templates/generated/report-latest.html" \
        "$(report_cache_key)" \
        "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/06-render-html-report.sh"
      log "ITSM test send completed"
    else
      # Extrovis-process entity emails (Extrovis / Kavis / Modepro): FULL_INGEST hangs and
      # was 504'ing the runner before send. KPI source of truth is live overlay in 06-render —
      # skip blocking ingest here (does not change dashboard incremental sync).
      itsm_can_render=1
      if export_stored_records_ready; then
        log "Step 1/3: Scheduled ITSM send uses PostgreSQL engagement_cache records"
      elif itsm_has_snapshot; then
        log "Step 1/3: Stored records not ready — rendering ITSM from the existing PostgreSQL snapshot (no Kissflow pull)"
      else
        note_failure "Stored ITSM records not ready and no snapshot exists"
        itsm_can_render=0
      fi
      log "Step 2/3: Rendering ITSM report"
      if [[ "${itsm_can_render}" -eq 1 ]]; then
        RENDER_BUDGET_SEC="${ITSM_RENDER_BUDGET_SEC:-900}" render_report "ITSM render" \
          "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/06-render-html-report.sh" \
          "${REPO_ROOT}/templates/generated/report-latest.html" || true
      else
        rm -f "${REPO_ROOT}/templates/generated/report-latest.html"
      fi
      log "Step 3/3: Sending ITSM report"
      send_cached_report "${REPO_ROOT}/templates/generated/report-latest.html" "$(report_cache_key)"
      log "ITSM ingest-render-send completed"
    fi
    ;;
  Project_Management_Tracker_A00)
    if [[ "$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]')" == "ril_rmc" ]]; then
      export SUBJECT="RMC - Project Management - Report ($(LC_TIME=C TZ=Asia/Kolkata date +'%d-%b-%Y'))"
    else
      export SUBJECT="${SUBJECT:-Kissflow - Project Management Portfolio Report}"
    fi
    export PM_SUBTASK_PROCESS_ID="${PM_SUBTASK_PROCESS_ID:-Sub_Task_Process_A00}"
    export PM_PROJECT_BOARD_ID="${PM_PROJECT_BOARD_ID:-Project_Management_A01}"
    if [[ "${TEST_SEND}" == "true" ]]; then
      send_test_report \
        "${REPO_ROOT}/templates/generated/pm-report-latest.html" \
        "$(report_cache_key)" \
        "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/14-render-pm-html-report.sh"
      log "PM test send completed"
    else
      export PROCESS_ID="${PROCESS_ID:-Project_Sub_Task_A01}"
      pm_entity_key="$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      pm_can_render=1
      pm_ingest="${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/12-ingest-pm-and-load.sh"
      if export_stored_records_ready; then
        log "Step 1/3: Scheduled PM send uses PostgreSQL engagement_cache records"
      elif process_has_snapshot "${PROCESS_ID}"; then
        log "Step 1/3: Stored PM records not ready — rendering from the existing PostgreSQL snapshot (no Kissflow pull)"
      else
        note_failure "No PM snapshot to render from"
        pm_can_render=0
      fi
      log "Step 2/3: Rendering PM portfolio report"
      if [[ "${pm_can_render}" -eq 1 ]]; then
        render_report "PM render" \
          "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/14-render-pm-html-report.sh" \
          "${REPO_ROOT}/templates/generated/pm-report-latest.html" || true
      else
        rm -f "${REPO_ROOT}/templates/generated/pm-report-latest.html"
      fi
      log "Step 3/3: Sending PM report"
      send_cached_report "${REPO_ROOT}/templates/generated/pm-report-latest.html" "$(report_cache_key)"
      log "PM ingest-render-send completed"
    fi
    ;;
  Solar_Site_Expense_Governance_Syst_A00)
    export SUBJECT="${SUBJECT:-Kissflow - Solar Reinvestment Request Report}"
    export SOLAR_APP_ID="${APPLICATION_ID}"
    export SOLAR_PROCESS_ID="${PROCESS_ID:-Technician_Reimbursement__YTLM}"
    solar_has_snapshot() {
      local n
      n="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
        SELECT count(*)::text
        FROM engagement_reporting.snapshot_run
        WHERE application_id = '${SOLAR_APP_ID}'
          AND process_id = '${SOLAR_PROCESS_ID}'
          AND environment = '${ENVIRONMENT:-production}'
          AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
      " 2>/dev/null | tr -d '[:space:]')"
      [[ "${n:-0}" =~ ^[0-9]+$ ]] && [[ "${n}" -gt 0 ]]
    }
    if [[ "${TEST_SEND}" == "true" ]]; then
      if ! solar_has_snapshot; then
        log "No usable Solar snapshot for ${SOLAR_PROCESS_ID} — running full Kissflow ingest before test send"
        export FULL_INGEST=true
        bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/20-ingest-solar-and-load.sh"
      fi
      send_test_report \
        "${REPO_ROOT}/templates/generated/solar-report-latest.html" \
        "$(report_cache_key)" \
        "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/21-render-solar-html-report.sh"
      log "Solar test send completed"
    else
      if export_stored_records_ready; then
        log "Step 1/3: Scheduled Solar send uses PostgreSQL engagement_cache records"
      elif solar_has_snapshot; then
        log "Step 1/3: Stored Solar records not ready — rendering from the existing PostgreSQL snapshot (no Kissflow pull)"
      else
        note_failure "No Solar snapshot to render from"
      fi
      solar_can_render=1
      if [[ "${STORED_RECORDS_READY}" != "true" ]] && ! solar_has_snapshot; then
        solar_can_render=0
      fi
      log "Step 2/3: Rendering Solar report"
      if [[ "${solar_can_render}" -eq 1 ]]; then
        render_report "Solar render" \
          "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/21-render-solar-html-report.sh" \
          "${REPO_ROOT}/templates/generated/solar-report-latest.html" || true
      else
        rm -f "${REPO_ROOT}/templates/generated/solar-report-latest.html"
      fi
      log "Step 3/3: Sending Solar report"
      send_cached_report "${REPO_ROOT}/templates/generated/solar-report-latest.html" "$(report_cache_key)"
      log "Solar ingest-render-send completed"
    fi
    ;;
  EMS_001_A00)
    if [[ "$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]')" == "ril_rmc" ]]; then
      export SUBJECT="RMC - Expense Management - Report ($(LC_TIME=C TZ=Asia/Kolkata date +'%d-%b-%Y'))"
      dispatch_pm_style_process \
        "expense" \
        "Travel_Expense_A00" \
        "Expense Management System" \
        "Expense Request" \
        "RMC - Expense Management - Report ($(LC_TIME=C TZ=Asia/Kolkata date +'%d-%b-%Y'))" \
        "RIL_RMC only. Pending and closed claims whose entity code is RIL_RMC. Other entities stay on the common Expense report."
    else
      dispatch_pm_style_process \
        "expense" \
        "Travel_Expense_A00" \
        "Expense Management System" \
        "Expense Request" \
        "Kissflow - Expense Management Report" \
        "Expense Management covers pending and closed claims from Kissflow."
    fi
    ;;
  Expense_and_Travel_Management_A00)
    dispatch_travel_usage_report
    ;;
  *)
    FALLBACK_SLUG="$(printf '%s' "${APPLICATION_ID}" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-')"
    FALLBACK_SLUG="${FALLBACK_SLUG#-}"
    FALLBACK_SLUG="${FALLBACK_SLUG%-}"
    [[ -n "${PROCESS_ID}" ]] || stop "Unsupported application_id for scheduled send: ${APPLICATION_ID} (no process_id on the schedule)"
    log "No dedicated dispatcher for ${APPLICATION_ID} — using generic process ingest/render (${FALLBACK_SLUG})"
    dispatch_pm_style_process \
      "${FALLBACK_SLUG:-process}" \
      "${PROCESS_ID}" \
      "${APPLICATION_ID}" \
      "${PROCESS_ID}" \
      "${SUBJECT:-Kissflow Report}" \
      "Live Kissflow process data for this application."
    ;;
esac
