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

log() { printf '\n[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
stop() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

command -v psql >/dev/null 2>&1 || stop "psql is not installed."
command -v jq >/dev/null 2>&1 || stop "jq is not installed."
[[ -n "${SCHEDULE_ID}" ]] || stop "SCHEDULE_ID is required"

log "Loading schedule ${SCHEDULE_ID} from PostgreSQL"
SCHEDULE_JSON="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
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
")"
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
  LIVE_TEMPLATE_NAME="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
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

# T-10m readiness gate: if mirror/snapshot has no data, do not send mail.
# Test sends always bypass. Intentionally exits 0 so Cloud Scheduler does not retry.
enforce_mail_data_gate() {
  if [[ "${TEST_SEND:-false}" == "true" ]]; then
    log "Mail data gate skipped (test send)"
    return 0
  fi
  if [[ "${SKIP_MAIL_DATA_GATE:-}" == "true" ]]; then
    log "Mail data gate skipped (SKIP_MAIL_DATA_GATE=true)"
    return 0
  fi

  local day
  day="$(TZ=Asia/Kolkata date +%F)"
  local gate_json=""
  local allow_send="true"
  local gate_reason=""
  local psql_conn="host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}"

  # Ensure gate table exists in Postgres (no separate SQL migration).
  psql "${psql_conn}" -v ON_ERROR_STOP=1 -c "
    CREATE TABLE IF NOT EXISTS engagement_reporting.mail_send_gate (
      report_schedule_id   uuid NOT NULL
        REFERENCES engagement_reporting.report_schedule (report_schedule_id) ON DELETE CASCADE,
      day                  date NOT NULL,
      environment          text NOT NULL DEFAULT 'production',
      allow_send           boolean NOT NULL,
      reason               text,
      mirror_item_count    integer NOT NULL DEFAULT 0,
      snapshot_item_count  integer NOT NULL DEFAULT 0,
      checked_at           timestamptz NOT NULL DEFAULT now(),
      report_run_id        text,
      PRIMARY KEY (report_schedule_id, day, environment)
    );
  " >/dev/null 2>&1 || true

  gate_json="$(psql "${psql_conn}" -t -A -c "
    SELECT row_to_json(g)::text
    FROM engagement_reporting.mail_send_gate g
    WHERE g.report_schedule_id = '${SCHEDULE_ID}'::uuid
      AND g.environment = '${ENVIRONMENT:-production}'
      AND g.day = '${day}'::date
    LIMIT 1;
  " 2>/dev/null | tr -d '\r' || true)"

  if [[ -n "${gate_json}" ]]; then
    allow_send="$(printf '%s' "${gate_json}" | jq -r '.allow_send // true')"
    gate_reason="$(printf '%s' "${gate_json}" | jq -r '.reason // empty')"
  fi

  # Live re-check in case T-10m job missed or data appeared/disappeared.
  local mirror_n=0
  local snap_n=0
  mirror_n="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
    SELECT COUNT(*)::text
    FROM kissflow_mirror.item
    WHERE environment = '${ENVIRONMENT:-production}'
      AND application_id = '${APPLICATION_ID}'
      AND is_deleted = false
      $( [[ -n "${PROCESS_ID}" ]] && printf "AND process_id = '%s'" "${PROCESS_ID}" )
  " 2>/dev/null | tr -d '[:space:]' || echo 0)"
  snap_n="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
    SELECT COALESCE(SUM(item_record_count), 0)::text
    FROM engagement_reporting.snapshot_run
    WHERE environment = '${ENVIRONMENT:-production}'
      AND application_id = '${APPLICATION_ID}'
      AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
      AND (load_completed_at AT TIME ZONE 'Asia/Kolkata')::date
          >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date - 2
      $( [[ -n "${PROCESS_ID}" ]] && printf "AND process_id = '%s'" "${PROCESS_ID}" )
  " 2>/dev/null | tr -d '[:space:]' || echo 0)"
  [[ "${mirror_n}" =~ ^[0-9]+$ ]] || mirror_n=0
  [[ "${snap_n}" =~ ^[0-9]+$ ]] || snap_n=0

  if [[ "${allow_send}" == "false" || ( "${mirror_n}" -eq 0 && "${snap_n}" -eq 0 ) ]]; then
    local reason="${gate_reason:-No data available 10 minutes before send — mail suppressed}"
    if [[ "${mirror_n}" -eq 0 && "${snap_n}" -eq 0 ]]; then
      reason="No data available 10 minutes before send — mail suppressed (mirror=${mirror_n}, snapshot_items=${snap_n})"
    fi
    log "SKIPPED SEND: ${reason}"

    local backend="${BACKEND_URL:-${BACKEND_API_URL:-}}"
    local token="${INCREMENTAL_SYNC_TOKEN:-}"
    if [[ -n "${backend}" && -n "${token}" ]]; then
      curl -sS -m 60 -X POST \
        "${backend}/api/v1/ops/mail-readiness?environment=${ENVIRONMENT:-production}&schedule_id=${SCHEDULE_ID}&token=${token}" \
        -H "Content-Type: application/json" \
        -H "X-Sync-Token: ${token}" \
        -d "{\"environment\":\"${ENVIRONMENT:-production}\",\"schedule_id\":\"${SCHEDULE_ID}\"}" \
        >/tmp/ne-mail-readiness.json 2>/tmp/ne-mail-readiness.err || true
    fi

    printf '\nSKIPPED: %s\n' "${reason}"
    exit 0
  fi

  log "Mail data gate OK (mirror=${mirror_n}, snapshot_items=${snap_n})"
}

enforce_mail_data_gate

# After Kissflow → engagement_reporting ingest, refresh kissflow_mirror for analytics + mail plane.
# Prefer backend-api ops (has mirrorStore). Non-fatal if unreachable — T-2h / 05:30 jobs still reconcile.
apply_kissflow_mirror_for_mail() {
  if [[ "${TEST_SEND:-false}" == "true" ]]; then
    return 0
  fi
  if [[ "${SKIP_MIRROR_APPLY:-}" == "true" ]]; then
    return 0
  fi
  local backend="${BACKEND_URL:-${BACKEND_API_URL:-}}"
  local token="${INCREMENTAL_SYNC_TOKEN:-}"
  if [[ -z "${backend}" || -z "${token}" ]]; then
    log "Mirror apply skipped (BACKEND_URL / INCREMENTAL_SYNC_TOKEN not set on schedule-runner)"
    return 0
  fi
  log "Refreshing kissflow_mirror for ${APPLICATION_ID} after ingest"
    if curl -sS -m 120 -X POST \
    "${backend}/api/v1/ops/mirror-reconcile?environment=${ENVIRONMENT:-production}&application_id=${APPLICATION_ID}&token=${token}" \
    -H "Content-Type: application/json" \
    -H "X-Sync-Token: ${token}" \
    -d "{\"environment\":\"${ENVIRONMENT:-production}\",\"application_id\":\"${APPLICATION_ID}\"}" \
    >/tmp/ne-mirror-reconcile.json 2>/tmp/ne-mirror-reconcile.err; then
    log "Mirror reconcile accepted for ${APPLICATION_ID}"
    # Opt-in: only skip live Kissflow overlay when schedule-runner sets USE_MIRROR_FOR_MAIL=true
    # (after mirror KPI parity is verified for that app).
    if [[ "${USE_MIRROR_FOR_MAIL:-false}" == "true" ]]; then
      export SKIP_LIVE_KPI_OVERLAY=true
      log "SKIP_LIVE_KPI_OVERLAY=true (mail KPIs from snapshot/mirror plane)"
    fi
  else
    log "WARNING: mirror reconcile call failed (non-fatal): $(head -c 200 /tmp/ne-mirror-reconcile.err 2>/dev/null || true)"
  fi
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
    log "Step 1/3: Ingest latest Kissflow data for ${app_name}"
    if process_has_snapshot "${PROCESS_ID}"; then
      export FULL_INGEST=false
      log "Incremental sync for ${PROCESS_ID} (delta since last watermark; includes RIL_RMC)"
    else
      export FULL_INGEST=true
      log "No snapshot yet — FULL_INGEST for ${PROCESS_ID}"
    fi
    if ! bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/22-ingest-process-and-load.sh"; then
      if process_has_snapshot "${PROCESS_ID}"; then
        log "WARNING: ingest failed for ${app_name} — rendering from existing snapshot (entity=${ENTITY_FILTER:-common})"
      else
        stop "Ingest failed and no ${app_name} snapshot exists"
      fi
    fi
    apply_kissflow_mirror_for_mail
    log "Step 2/3: Rendering ${app_name} report"
    bash "${render_script}"
    log "Step 3/3: Sending ${app_name} report"
    send_cached_report "${latest}"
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
    if bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/22-ingest-process-and-load.sh"; then
      ok=$((ok + 1))
    else
      failed+=("${pid}")
      log "WARNING: ingest failed for ${APPLICATION_ID}/${pid}"
    fi
  done
  export FULL_INGEST="${saved_full}"
  if [[ "${ok}" -eq 0 ]]; then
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
    export TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-Travel_Management_A02}"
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
    log "Step 1/3: Incremental Travel sync (delta since last watermark; carry-forward prior items)"
    export FULL_INGEST=false
    ingest_travel_processes || stop "Travel ingest failed for every process"
    apply_kissflow_mirror_for_mail
    log "Step 2/3: Rendering ${ENTITY_FILTER} Travel usage report"
    bash "${render_script}"
    log "Step 3/3: Sending ${ENTITY_FILTER} Travel usage report"
    send_cached_report "${latest}"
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

send_cached_report() {
  local report_file="$1"
  [[ -f "${report_file}" ]] || stop "No cached report at ${report_file}. Run a full scheduled send once, then retry test email."
  export REPORT_CACHE_KEY="$(report_cache_key)"
  export REPORT_CACHE_KEY_SCHEDULE="$(schedule_cache_key)"
  export REPORT_FILE_OVERRIDE="${report_file}"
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
  export TRAVEL_PROCESS_IDS="${TRAVEL_PROCESS_IDS:-Advance_Payment_Request_Process_A01 Expense_Management_A03 Travel_Management_A02}"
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
    log "Lead Tracker: live Kissflow counts (same Website + FY + no-draft rules as the dashboard)"
    if [[ "${TEST_SEND}" == "true" ]]; then
      send_test_report \
        "${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html" \
        "$(report_cache_key)" \
        "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/17-render-lead-tracker-html-report.sh" \
        "lead-tracker:"
      log "Lead Tracker test send completed"
    else
      log "Step 2/3: Rendering Lead Tracker report"
      bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/17-render-lead-tracker-html-report.sh"
      log "Step 3/3: Sending Lead Tracker report"
      send_cached_report "${REPO_ROOT}/templates/generated/lead-tracker-${GROUP_SLUG}-latest.html"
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
      case "${ITSM_PROCESS_ID}" in
        *Extrovis*|*extrovis*)
          log "Step 1/3: Skip ingest for Extrovis-process entity report (live overlay in render)"
          ;;
        *)
          log "Step 1/3: Incremental Kissflow sync (only items modified since last watermark)"
          if itsm_snapshot_healthy; then
            export FULL_INGEST=false
          else
            log "Snapshot sparse/missing — FULL_INGEST for ${ITSM_PROCESS_ID}"
            export FULL_INGEST=true
          fi
          ITSM_INGEST_BUDGET_SEC="${ITSM_INGEST_BUDGET_SEC:-600}"
          if command -v timeout >/dev/null 2>&1; then
            timeout -k 15s "${ITSM_INGEST_BUDGET_SEC}" bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/09-ingest-and-load.sh" \
              || log "WARNING: ITSM ingest failed/timed out after ${ITSM_INGEST_BUDGET_SEC}s — rendering with live Kissflow overlay + existing snapshot"
          else
            bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/09-ingest-and-load.sh" \
              || log "WARNING: ITSM ingest failed — rendering with live Kissflow overlay + existing snapshot"
          fi
          ;;
      esac
      log "Step 2/3: Rendering ITSM report"
      ITSM_RENDER_BUDGET_SEC="${ITSM_RENDER_BUDGET_SEC:-900}"
      if command -v timeout >/dev/null 2>&1; then
        timeout -k 15s "${ITSM_RENDER_BUDGET_SEC}" bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/06-render-html-report.sh"
      else
        bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/06-render-html-report.sh"
      fi
      log "Step 3/3: Sending ITSM report"
      send_cached_report "${REPO_ROOT}/templates/generated/report-latest.html"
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
      if [[ "${pm_entity_key}" == "rilrmc" ]] && process_has_snapshot "${PROCESS_ID}"; then
        log "Step 1/3: Incremental Kissflow sync for RIL_RMC PM (delta since last watermark)"
        export FULL_INGEST=false
        bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/12-ingest-pm-and-load.sh" \
          || log "WARNING: RIL_RMC PM incremental ingest failed — rendering from existing snapshot"
        log "Step 1b/3: Incremental PM sub-tasks (${PM_SUBTASK_PROCESS_ID})"
        (
          export PROCESS_ID="${PM_SUBTASK_PROCESS_ID}"
          export PM_PROCESS_ID="${PM_SUBTASK_PROCESS_ID}"
          export PROCESS_NAME="Sub Task"
          export FULL_INGEST=false
          bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/12-ingest-pm-and-load.sh"
        ) || log "WARNING: sub-task ingest failed — rendering from existing snapshot"
      else
        log "Step 1/3: Ingest latest Kissflow PM tasks into PostgreSQL"
        export FULL_INGEST=true
        bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/12-ingest-pm-and-load.sh"
        log "Step 1b/3: Ingest PM sub-tasks (${PM_SUBTASK_PROCESS_ID})"
        (
          export PROCESS_ID="${PM_SUBTASK_PROCESS_ID}"
          export PM_PROCESS_ID="${PM_SUBTASK_PROCESS_ID}"
          export PROCESS_NAME="Sub Task"
          export FULL_INGEST=true
          bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/12-ingest-pm-and-load.sh"
        ) || log "WARNING: sub-task ingest failed — live portfolio overlay still counts Sub_Task_Process_A00"
      fi
      log "Step 2/3: Rendering PM portfolio report"
      bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/14-render-pm-html-report.sh"
      log "Step 3/3: Sending PM report"
      send_cached_report "${REPO_ROOT}/templates/generated/pm-report-latest.html"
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
      log "Step 1/3: Ingest latest Kissflow Solar Reinvestment Request data"
      export FULL_INGEST=true
      bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/20-ingest-solar-and-load.sh"
      log "Step 2/3: Rendering Solar report"
      bash "${REPO_ROOT}/services/engagement-pipeline/ops/runbooks/21-render-solar-html-report.sh"
      log "Step 3/3: Sending Solar report"
      send_cached_report "${REPO_ROOT}/templates/generated/solar-report-latest.html"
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
