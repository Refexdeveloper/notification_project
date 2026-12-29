#!/usr/bin/env bash
# Shared helpers: load published template HTML from PostgreSQL (or seed fallback) and render placeholders.

report_template_repo_root() {
  local lib_dir candidate override
  override="${REPO_ROOT_OVERRIDE:-}"

  if [[ -n "${override}" && -d "${override}/db/seeds" ]]; then
    printf '%s' "${override}"
    return 0
  fi

  if [[ -n "${REPO_ROOT:-}" && -d "${REPO_ROOT}/db/seeds" ]]; then
    printf '%s' "${REPO_ROOT}"
    return 0
  fi

  lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  for candidate in \
    "$(cd "${lib_dir}/../.." && pwd)" \
    "$(cd "${lib_dir}/../../.." && pwd)" \
    "${override}" \
    "${REPO_ROOT:-}" \
    "/app"; do
    [[ -n "${candidate}" && -d "${candidate}/db/seeds" ]] || continue
    printf '%s' "${candidate}"
    return 0
  done

  printf '%s' "${override:-${REPO_ROOT:-/app}}"
}

# shellcheck source=/dev/null
if [[ -f "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/refresh-user-last-sign-in.sh" ]]; then
  source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/refresh-user-last-sign-in.sh"
fi

report_template_pg_conn() {
  printf 'host=%s port=%s dbname=%s user=%s' \
    "${PGHOST:-localhost}" "${PGPORT:-5432}" "${PGDATABASE:-engagement_reporting}" "${PGUSER:-postgres}"
}

# Last sign-in from the user row, then Kissflow payload fallbacks.
# Expects table/alias `u` on engagement_reporting."user".
REPORT_USER_LAST_SIGN_IN_SQL="COALESCE(
  u.last_sign_in,
  CASE
    WHEN coalesce(u.source_payload #>> '{LastLoggedInAt,v}', '') ~ '^[0-9]{4}-'
      THEN (u.source_payload #>> '{LastLoggedInAt,v}')::timestamptz
    WHEN coalesce(u.source_payload #>> '{LastLoggedInAt,dv}', '') ~ '^[0-9]{4}-'
      THEN (u.source_payload #>> '{LastLoggedInAt,dv}')::timestamptz
    WHEN jsonb_typeof(u.source_payload->'LastLoggedInAt') = 'string'
     AND coalesce(u.source_payload->>'LastLoggedInAt','') ~ '^[0-9]{4}-'
      THEN (u.source_payload->>'LastLoggedInAt')::timestamptz
    WHEN coalesce(u.source_payload #>> '{Last_Signin,v}', '') ~ '^[0-9]{4}-'
      THEN (u.source_payload #>> '{Last_Signin,v}')::timestamptz
    WHEN coalesce(u.source_payload #>> '{_last_access,v}', '') ~ '^[0-9]{4}-'
      THEN (u.source_payload #>> '{_last_access,v}')::timestamptz
    ELSE NULL
  END
)"
REPORT_USER_LAST_SIGN_IN_IST_SQL="to_char((${REPORT_USER_LAST_SIGN_IN_SQL}) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI')"
# Prefer the user row with the newest last-sign-in across all snapshots (not the latest ingest).
REPORT_BEST_USER_ORDER_SQL="COALESCE(
  u0.last_sign_in,
  CASE
    WHEN coalesce(u0.source_payload #>> '{LastLoggedInAt,v}', '') ~ '^[0-9]{4}-'
      THEN (u0.source_payload #>> '{LastLoggedInAt,v}')::timestamptz
    WHEN coalesce(u0.source_payload #>> '{LastLoggedInAt,dv}', '') ~ '^[0-9]{4}-'
      THEN (u0.source_payload #>> '{LastLoggedInAt,dv}')::timestamptz
    WHEN jsonb_typeof(u0.source_payload->'LastLoggedInAt') = 'string'
     AND coalesce(u0.source_payload->>'LastLoggedInAt','') ~ '^[0-9]{4}-'
      THEN (u0.source_payload->>'LastLoggedInAt')::timestamptz
    WHEN coalesce(u0.source_payload #>> '{Last_Signin,v}', '') ~ '^[0-9]{4}-'
      THEN (u0.source_payload #>> '{Last_Signin,v}')::timestamptz
    ELSE NULL
  END
) DESC NULLS LAST,
  u0.snapshot_at DESC"
REPORT_BEST_USER_FROM_SQL="(
  SELECT DISTINCT ON (u0.user_id)
    u0.user_id, u0.user_name, u0.last_sign_in, u0.ever_logged_in, u0.source_payload
  FROM engagement_reporting.\"user\" u0
  WHERE u0.environment = 'production'
  ORDER BY u0.user_id, ${REPORT_BEST_USER_ORDER_SQL}
) u"

# Parse a Kissflow datetime jsonb value (ISO string, {v}/{dv}, naive IST).
# Arg: jsonb expression such as source_payload->'_created_at'
report_kf_ts_sql() {
  local col="${1:?jsonb datetime expression required}"
  cat <<EOF
CASE
  WHEN jsonb_typeof(${col}) = 'number' THEN
    CASE
      WHEN (${col} #>> '{}')::numeric > 1000000000000
        THEN to_timestamp(((${col} #>> '{}')::numeric) / 1000.0)
      WHEN (${col} #>> '{}')::numeric > 1000000000
        THEN to_timestamp((${col} #>> '{}')::numeric)
      ELSE NULL
    END
  WHEN jsonb_typeof(${col}) = 'string'
   AND (${col} #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN
    CASE
      WHEN (${col} #>> '{}') ~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
        THEN (${col} #>> '{}')::timestamptz
      ELSE (${col} #>> '{}')::timestamp AT TIME ZONE 'Asia/Kolkata'
    END
  WHEN jsonb_typeof(${col}) = 'object'
   AND coalesce(${col}->>'v', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN
    CASE
      WHEN (${col}->>'v') ~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
        THEN (${col}->>'v')::timestamptz
      ELSE (${col}->>'v')::timestamp AT TIME ZONE 'Asia/Kolkata'
    END
  WHEN jsonb_typeof(${col}) = 'object'
   AND coalesce(${col}->>'dv', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN
    CASE
      WHEN (${col}->>'dv') ~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
        THEN (${col}->>'dv')::timestamptz
      ELSE (${col}->>'dv')::timestamp AT TIME ZONE 'Asia/Kolkata'
    END
  ELSE NULL
END
EOF
}

# Item created-at. Kissflow system field is _created_at; some apps only set Requested_Date.
report_item_created_at_sql() {
  local src="${1:-source_payload}"
  cat <<EOF
COALESCE(
  $(report_kf_ts_sql "${src}->'_created_at'"),
  $(report_kf_ts_sql "${src}->'Requested_Date'"),
  $(report_kf_ts_sql "${src}->'Requester_Date__Time'"),
  $(report_kf_ts_sql "${src}->'_submitted_at'"),
  $(report_kf_ts_sql "${src}->'CreatedAt'"),
  $(report_kf_ts_sql "${src}->'Created_On'"),
  $(report_kf_ts_sql "${src}->'Lead_Created_Date'")
)
EOF
}

# Item completed-at. Kissflow process list payloads omit _completed_at —
# use _modified_at when the item is business-closed (Completed / reopen hold).
# ITSM reopen hold (IT Tech Reopen / ReOpen Window / Employee Feedback) prefers
# _modified_at first — matches aasik_ITSM getRefexClosedAtRaw.
# Arg1: source_payload expression. Arg2: table qualifier prefix (e.g. "i." or "").
report_item_completed_at_sql() {
  local src="${1:-source_payload}"
  local q="${2:-}"
  local step_expr="lower(trim(coalesce(${q}current_step, ${src}->>'_current_step', '')))"
  local reopen_sql="(
    ${q}process_status = 'InProgress'
    AND (
      ${step_expr} LIKE '%it tech reopen%'
      OR ${step_expr} LIKE '%reopen window%'
      OR ${step_expr} LIKE '%employee feedback%'
      OR ${step_expr} LIKE '%employee verification%'
      OR ${step_expr} = 'ticket reopen'
      OR (${step_expr} LIKE '%ticket reopen%' AND ${step_expr} NOT LIKE '%reopened%')
    )
    AND ${step_expr} NOT LIKE '%it agent pickup%'
    AND ${step_expr} NOT LIKE '%it agent solution%'
    AND ${step_expr} NOT LIKE '%dependency%'
  )"
  cat <<EOF
CASE
  WHEN ${reopen_sql} THEN
    COALESCE(
      $(report_kf_ts_sql "${src}->'_modified_at'"),
      $(report_kf_ts_sql "${src}->'_completed_at'"),
      $(report_kf_ts_sql "${src}->'_closed_at'"),
      $(report_kf_ts_sql "${src}->'Completed_On'"),
      $(report_kf_ts_sql "${src}->'Closed_On'"),
      $(report_kf_ts_sql "${src}->'Completed_Date'"),
      $(report_kf_ts_sql "${src}->'Closed_Date'")
    )
  ELSE
    COALESCE(
      $(report_kf_ts_sql "${src}->'_completed_at'"),
      $(report_kf_ts_sql "${src}->'_closed_at'"),
      $(report_kf_ts_sql "${src}->'Completed_On'"),
      $(report_kf_ts_sql "${src}->'Closed_On'"),
      $(report_kf_ts_sql "${src}->'Completed_Date'"),
      $(report_kf_ts_sql "${src}->'Closed_Date'"),
      CASE
        WHEN ${q}process_status = 'Completed'
          OR lower(coalesce(${q}process_status, '')) IN ('completed', 'complete')
          OR lower(trim(coalesce(${src}->>'Lead_Status', ''))) IN ('close', 'closed', 'completed', 'done')
        THEN $(report_kf_ts_sql "${src}->'_modified_at'")
        ELSE NULL
      END
    )
END
EOF
}

REPORT_ITEM_CREATED_AT_SQL="$(report_item_created_at_sql source_payload)"
REPORT_ITEM_COMPLETED_AT_SQL="$(report_item_completed_at_sql source_payload '')"
REPORT_ITEM_CREATED_AT_I_SQL="$(report_item_created_at_sql i.source_payload)"
REPORT_ITEM_COMPLETED_AT_I_SQL="$(report_item_completed_at_sql i.source_payload 'i.')"
REPORT_IST_TODAY_SQL="(now() AT TIME ZONE 'Asia/Kolkata')::date"

# One compact JSON object, safe for jq --argjson.
# A second document, a raw newline, or other invalid text becomes {}.
report_json_object() {
  local raw="${1:-}"
  local out=""
  if [[ -n "${raw}" ]]; then
    out="$(printf '%s' "${raw}" | jq -c -s '.[0] | if type == "object" then . else {} end' 2>/dev/null || true)"
  fi
  out="${out//$'\n'/}"
  if [[ -z "${out}" || "${out}" != "{"* ]]; then
    printf '%s' '{}'
  else
    printf '%s' "${out}"
  fi
}

report_is_scheduled_send() {
  [[ -n "${SCHEDULE_ID:-}" && "${TEST_SEND:-false}" != "true" ]]
}

report_scheduled_stored_mode() {
  report_is_scheduled_send || return 1
  [[ "${STORED_RECORDS_READY:-}" == "true" ]]
}

# Overlay last_sign_in from the hourly engagement_cache user rows.
# Arg1: users JSON array. Prints the same array with fresher last_sign_in values.
report_overlay_stored_signins() {
  local users_json="${1:-[]}"
  report_scheduled_stored_mode || { printf '%s' "${users_json}"; return 0; }
  local script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/overlay-stored-signins.js"
  [[ -f "${script}" ]] || { printf '%s' "${users_json}"; return 0; }
  local merged
  merged="$(
    APPLICATION_ID="${APPLICATION_ID:-}" \
    USERS_JSON="${users_json}" \
    node "${script}" 2>/dev/null || true
  )"
  if [[ -n "${merged}" && "${merged}" == \[* ]]; then
    printf '%s' "${merged}"
  else
    printf '%s' "${users_json}"
  fi
}

# Overlay open Deadline SLA from stored records (Solar / Expense scheduled sends).
report_overlay_stored_deadline_sla() {
  local current="${1:-0}"
  report_scheduled_stored_mode || { printf '%s' "${current}"; return 0; }
  local script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/count-stored-deadline-sla.js"
  [[ -f "${script}" ]] || script="$(report_template_repo_root)/services/engagement-pipeline/scripts/count-stored-deadline-sla.js"
  [[ -f "${script}" ]] || { printf '%s' "${current}"; return 0; }
  local json
  json="$(
    APPLICATION_ID="${APPLICATION_ID:-}" \
    PROCESS_ID="${PROCESS_ID:-${SOLAR_PROCESS_ID:-${PM_PROCESS_ID:-}}}" \
    ENTITY_FILTER="${ENTITY_FILTER:-}" \
    node "${script}" 2>/dev/null || true
  )"
  local stored
  stored="$(jq -r '.sla_breached // empty' <<< "${json}" 2>/dev/null || true)"
  if [[ "${stored}" =~ ^[0-9]+$ ]]; then
    printf '%s' "${stored}"
  else
    printf '%s' "${current}"
  fi
}

# Overlay ticket KPIs from live Kissflow list (Lead Tracker pattern).
# Scheduled sends read the hourly/midnight PostgreSQL store instead.
# Sets REPORT_LIVE_* counts and REPORT_LIVE_SOURCE_JSON (source_all / source_opened_today).
# Args: process_id, application_id (optional), entity_filter (optional).
report_live_today_kpis() {
  # Analytics / mirror mail plane: skip Kissflow live overlay when explicitly gated.
  if [[ "${SKIP_LIVE_KPI_OVERLAY:-}" == "true" || "${USE_MIRROR_FOR_MAIL:-}" == "true" ]]; then
    log "Skipping live today KPI overlay (SKIP_LIVE_KPI_OVERLAY / USE_MIRROR_FOR_MAIL)"
    return 1
  fi
  local process_id="${1:-}"
  local application_id="${2:-}"
  local entity_filter="${3:-}"
  REPORT_LIVE_OPENED_TODAY=""
  REPORT_LIVE_CLOSED_TODAY=""
  REPORT_LIVE_TOTAL_TICKETS=""
  REPORT_LIVE_OPEN_TICKETS=""
  REPORT_LIVE_CLOSED_TICKETS=""
  REPORT_LIVE_SOURCE_JSON=""
  REPORT_LIVE_BY_USER_OPEN_JSON=""
  REPORT_LIVE_BY_USER_CLOSED_JSON=""
  REPORT_LIVE_BY_USER_PEOPLE_JSON=""
  REPORT_LIVE_SAP_TICKETS=""
  REPORT_LIVE_SAP_OPEN=""
  REPORT_LIVE_SAP_CLOSED=""
  REPORT_LIVE_SAP_AGENTS_JSON=""
  [[ -n "${process_id}" ]] || return 1
  local script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/count-live-today-kpis.js"
  if report_scheduled_stored_mode; then
    script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/count-stored-today-kpis.js"
  elif report_is_scheduled_send; then
    log "Scheduled send store not ready — skipping Kissflow KPI overlay and using PostgreSQL snapshot counts"
    return 1
  fi
  if [[ ! -f "${script}" ]]; then
    script="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/services/engagement-pipeline/scripts/$(basename "${script}")"
  fi
  [[ -f "${script}" ]] || return 1
  command -v node >/dev/null 2>&1 || return 1
  local json
  # Cap live pull so a hung Kissflow page cannot block the whole scheduled email.
  local timeout_sec="${LIVE_KPI_TIMEOUT_SEC:-180}"
  if report_scheduled_stored_mode; then
    timeout_sec="${STORED_KPI_TIMEOUT_SEC:-60}"
  fi
  if command -v timeout >/dev/null 2>&1; then
    json="$(
      PROCESS_ID="${process_id}" \
      APPLICATION_ID="${application_id}" \
      ENTITY_FILTER="${entity_filter}" \
      timeout -k 10s "${timeout_sec}" node "${script}" 2>/dev/null
    )" || return 1
  else
    json="$(
      PROCESS_ID="${process_id}" \
      APPLICATION_ID="${application_id}" \
      ENTITY_FILTER="${entity_filter}" \
      node "${script}" 2>/dev/null
    )" || return 1
  fi
  REPORT_LIVE_OPENED_TODAY="$(jq -r '.opened_today // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_CLOSED_TODAY="$(jq -r '.closed_today // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_TOTAL_TICKETS="$(jq -r '.total_tickets // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_OPEN_TICKETS="$(jq -r '.open_tickets // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_CLOSED_TICKETS="$(jq -r '.closed_tickets // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_SOURCE_JSON="$(jq -c '{source_all:(.source_all//{}),source_open:(.source_open//{}),source_opened_today:(.source_opened_today//{})}' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_BY_USER_OPEN_JSON="$(report_json_object "$(jq -c '.by_user_open // {}' <<< "${json}" 2>/dev/null || true)")"
  REPORT_LIVE_BY_USER_CLOSED_JSON="$(report_json_object "$(jq -c '.by_user_closed // {}' <<< "${json}" 2>/dev/null || true)")"
  REPORT_LIVE_BY_USER_PEOPLE_JSON="$(jq -c '.by_user_people // []' <<< "${json}" 2>/dev/null || true)"
  if [[ "${REPORT_LIVE_BY_USER_PEOPLE_JSON}" != \[* ]]; then
    REPORT_LIVE_BY_USER_PEOPLE_JSON='[]'
  fi
  REPORT_LIVE_SAP_TICKETS="$(jq -r '.sap_tickets // 0' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_SAP_OPEN="$(jq -r '.sap_open // 0' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_SAP_CLOSED="$(jq -r '.sap_closed // 0' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_SAP_AGENTS_JSON="$(jq -c '.sap_agents // []' <<< "${json}" 2>/dev/null || true)"
  if [[ "${REPORT_LIVE_SAP_AGENTS_JSON}" != \[* ]]; then
    REPORT_LIVE_SAP_AGENTS_JSON='[]'
  fi
  [[ -n "${REPORT_LIVE_OPENED_TODAY}${REPORT_LIVE_CLOSED_TODAY}${REPORT_LIVE_TOTAL_TICKETS}" ]] || return 1
  return 0
}

# ITSM SLA Breached Open · Closed from the live Kissflow process report — same rule as the
# aasik_ITSM IT Admin dashboard. Sets REPORT_LIVE_SLA_OPEN / _CLOSED and
# REPORT_LIVE_SLA_BY_USER_JSON ({kissflow_user_id: open_breached_count}).
# Args: process_id, entity_filter (optional).
report_live_itsm_sla() {
  if [[ "${SKIP_LIVE_KPI_OVERLAY:-}" == "true" || "${USE_MIRROR_FOR_MAIL:-}" == "true" ]]; then
    log "Skipping live ITSM SLA overlay (SKIP_LIVE_KPI_OVERLAY / USE_MIRROR_FOR_MAIL)"
    return 1
  fi
  if report_is_scheduled_send && ! report_scheduled_stored_mode; then
    log "Scheduled send store not ready — skipping Kissflow SLA overlay and using PostgreSQL snapshot SLA counts"
    return 1
  fi
  if report_scheduled_stored_mode; then
    local stored_script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/count-stored-itsm-sla-kpis.js"
    [[ -f "${stored_script}" ]] || return 1
    local stored_json
    stored_json="$(
      PROCESS_ID="${1:-}" \
      APPLICATION_ID="${ITSM_APP_ID:-IT_Service_Management_A00}" \
      ENTITY_FILTER="${2:-}" \
      node "${stored_script}" 2>/dev/null
    )" || return 1
    REPORT_LIVE_SLA_OPEN="$(jq -r '.sla_breached_open // empty' <<< "${stored_json}" 2>/dev/null || true)"
    REPORT_LIVE_SLA_CLOSED="$(jq -r '.sla_breached_closed // empty' <<< "${stored_json}" 2>/dev/null || true)"
    REPORT_LIVE_SLA_BY_USER_JSON="$(report_json_object "$(jq -c '.by_user // {}' <<< "${stored_json}" 2>/dev/null || true)")"
    [[ "${REPORT_LIVE_SLA_OPEN}" =~ ^[0-9]+$ && "${REPORT_LIVE_SLA_CLOSED}" =~ ^[0-9]+$ ]] || return 1
    return 0
  fi
  local process_id="${1:-}"
  local entity_filter="${2:-}"
  REPORT_LIVE_SLA_OPEN=""
  REPORT_LIVE_SLA_CLOSED=""
  REPORT_LIVE_SLA_BY_USER_JSON=""
  [[ -n "${process_id}" ]] || return 1
  local script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/count-itsm-sla-kpis.js"
  if [[ ! -f "${script}" ]]; then
    script="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/services/engagement-pipeline/scripts/count-itsm-sla-kpis.js"
  fi
  [[ -f "${script}" ]] || return 1
  command -v node >/dev/null 2>&1 || return 1
  local json
  if command -v timeout >/dev/null 2>&1; then
    json="$(
      PROCESS_ID="${process_id}" \
      ENTITY_FILTER="${entity_filter}" \
      timeout -k 10s 180s node "${script}" 2>/dev/null
    )" || return 1
  else
    json="$(
      PROCESS_ID="${process_id}" \
      ENTITY_FILTER="${entity_filter}" \
      node "${script}" 2>/dev/null
    )" || return 1
  fi
  REPORT_LIVE_SLA_OPEN="$(jq -r '.sla_breached_open // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_SLA_CLOSED="$(jq -r '.sla_breached_closed // empty' <<< "${json}" 2>/dev/null || true)"
  REPORT_LIVE_SLA_BY_USER_JSON="$(report_json_object "$(jq -c '.by_user // {}' <<< "${json}" 2>/dev/null || true)")"
  [[ "${REPORT_LIVE_SLA_OPEN}" =~ ^[0-9]+$ && "${REPORT_LIVE_SLA_CLOSED}" =~ ^[0-9]+$ ]] || return 1
  return 0
}

# Prefer live overlay when present; keep SQL value as fallback.
report_prefer_live_today() {
  local sql_val="${1:-0}"
  local live_val="${2:-}"
  if [[ -n "${live_val}" && "${live_val}" =~ ^[0-9]+$ ]]; then
    printf '%s' "${live_val}"
  else
    printf '%s' "${sql_val:-0}"
  fi
}

# Prefer the newest completed snapshot (scheduled ingest writes this just before render).
# item_record_count is only a tie-breaker so a sparse same-second run cannot win over a fuller one.
# Arg1: application_id SQL literal (already quoted). Arg2: process_id SQL literal.
report_latest_snapshot_cte() {
  local app_lit="${1:?application_id literal required}"
  local proc_lit="${2:?process_id literal required}"
  cat <<EOF
latest AS (
  SELECT snapshot_run_id
  FROM engagement_reporting.snapshot_run
  WHERE application_id = ${app_lit}
    AND process_id = ${proc_lit}
    AND environment = 'production'
    AND status NOT IN ('IN_PROGRESS', 'PENDING', 'FAILED')
  ORDER BY
    COALESCE(load_completed_at, extraction_completed_at, created_at) DESC,
    COALESCE(item_record_count, 0) DESC
  LIMIT 1
)
EOF
}

# Pending-request JSON for the RMC MIS table.
# Args: application_id SQL literal, process_id SQL literal, extra WHERE (alias i).
# Workflow step is Kissflow _current_step. i.current_step is often a category array
# such as ["Local Conveyance"] and must not be shown as the step.
report_mis_pending_detail_json() {
  local app_lit="${1:?application_id literal required}"
  local proc_lit="${2:?process_id literal required}"
  local extra_sql="${3:-true}"
  local json
  if report_scheduled_stored_mode; then
    local stored_script="${REPO_ROOT:-}/services/engagement-pipeline/scripts/build-stored-pending-detail.js"
    [[ -f "${stored_script}" ]] || stored_script="$(report_template_repo_root)/services/engagement-pipeline/scripts/build-stored-pending-detail.js"
    if [[ -f "${stored_script}" ]] && command -v node >/dev/null 2>&1; then
      json="$(
        APPLICATION_ID="${APPLICATION_ID:-}" \
        PROCESS_ID="$(printf '%s' "${proc_lit}" | tr -d "'")" \
        ENTITY_FILTER="${ENTITY_FILTER:-}" \
        node "${stored_script}" 2>/dev/null || true
      )"
      if [[ -n "${json}" && "${json}" == \[* ]]; then
        printf '%s' "${json}"
        return 0
      fi
    fi
  fi
  json="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
WITH $(report_latest_snapshot_cte "${app_lit}" "${proc_lit}")
SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json)
FROM (
  SELECT
    COALESCE(
      NULLIF(trim(i.source_payload->'Requester'->>'Name'), ''),
      NULLIF(trim(i.source_payload->'_created_by'->>'Name'), ''),
      NULLIF(trim(i.source_payload->>'Requester'), ''),
      '—'
    ) AS raised_by,
    COALESCE(
      NULLIF(trim(i.source_payload #>> '{_current_assigned_to,0,Name}'), ''),
      NULLIF(trim(i.source_payload->'Assigned_To'->>'Name'), ''),
      NULLIF(trim(pend.user_name), ''),
      '—'
    ) AS pending_with,
    COALESCE(
      NULLIF(trim(i.source_payload->>'_current_step'), ''),
      NULLIF(trim(i.source_payload->'_current_step'->>'Name'), ''),
      NULLIF(trim(i.source_payload->>'Current_Step'), ''),
      NULLIF(trim(i.source_payload->>'Step'), ''),
      CASE
        WHEN coalesce(i.current_step, '') ~ '^\\s*\\[' THEN NULL
        ELSE NULLIF(trim(i.current_step), '')
      END,
      '—'
    ) AS pending_step,
    CASE
      WHEN (${REPORT_ITEM_CREATED_AT_SQL}) IS NULL THEN NULL
      ELSE GREATEST(
        0,
        ((now() AT TIME ZONE 'Asia/Kolkata')::date
          - ((${REPORT_ITEM_CREATED_AT_SQL}) AT TIME ZONE 'Asia/Kolkata')::date)
      )
    END AS days_pending
  FROM engagement_reporting.item i
  JOIN latest l ON i.snapshot_run_id = l.snapshot_run_id
  LEFT JOIN LATERAL (
    SELECT u.user_name
    FROM engagement_reporting.item_assignment ia
    JOIN engagement_reporting.\"user\" u
      ON u.user_id = ia.principal_id
     AND u.environment = 'production'
    WHERE ia.instance_id = i.instance_id
      AND ia.snapshot_run_id = i.snapshot_run_id
      AND ia.principal_type = 'USER'
    ORDER BY u.user_name
    LIMIT 1
  ) pend ON true
  WHERE i.process_id = ${proc_lit}
    AND i.process_status = 'InProgress'
    AND (${extra_sql})
  ORDER BY days_pending DESC NULLS LAST
  LIMIT 200
) t;
" 2>/dev/null | tr -d '\r' || true)"
  if [[ -z "${json}" || "${json}" != \[* ]]; then
    json='[]'
  fi
  printf '%s' "${json}"
}

# Kept for callers that still want the standalone pending-request section.
report_mis_pending_detail_html() {
  local repo json
  repo="$(report_template_repo_root)"
  json="$(report_mis_pending_detail_json "$@")"
  MIS_PENDING_JSON="${json}" node "${repo}/services/engagement-pipeline/scripts/mis-pending-detail.js" || true
}

# Insert {{PendingDetailHtml}} into a published template that predates this section.
report_template_ensure_pending_detail() {
  local html_file="$1"
  [[ -f "${html_file}" ]] || return 0
  python3 - "${html_file}" <<'PY'
import pathlib, sys
path = pathlib.Path(sys.argv[1])
html = path.read_text(encoding='utf-8')
if '{{PendingDetailHtml}}' in html:
    sys.exit(0)
marker = '{{ReportBody}}'
idx = html.find(marker)
if idx < 0:
    sys.exit(0)
tr = html.rfind('<tr', 0, idx)
if tr < 0:
    sys.exit(0)
path.write_text(html[:tr] + '{{PendingDetailHtml}}' + html[tr:], encoding='utf-8')
PY
}

# MIS table row background: green when last_sign_in (YYYY-MM-DD …) is today IST.
# Usage inside jq with --arg today "${TODAY_IST}".
REPORT_MIS_ROW_BG_JQ='(if ((.value.last_sign_in // "") | tostring | startswith($today)) then "#dcfce7" elif (.key % 2 == 0) then "#faf9f7" else "#ffffff" end)'
REPORT_MIS_SIGNIN_CELL_JQ='(if ((.value.last_sign_in // "") | tostring | startswith($today)) then "padding:12px 14px; border-bottom:1px solid #bbf7d0; color:#166534 !important; font-weight:bold;" else "padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" end)'

# Exact entity-code match for RIL_RMC. OR across fields so a display name
# (Refex / Venwind) does not hide Entity_Code. Keep aligned with
# services/engagement-pipeline/scripts/entity-code.js.
# Args: $1 item alias (default i). $2 mode: ril_rmc | exclude | off.
report_entity_code_predicate() {
  local alias="${1:-i}"
  local mode
  mode="$(printf '%s' "${2:-off}" | tr '[:upper:]' '[:lower:]')"
  local p="${alias}.source_payload"
  local match
  match="(lower(trim(coalesce(${alias}.entity, ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Entity_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'EntityCode', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'entity_code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity_Code'->>'Name', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity_Code'->>'Value', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity_Code'->>'v', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity_Code'->>'Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Company_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Legal_Entity_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Org_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Organisation_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Organization_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Employee_Entity_Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity'->>'Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity'->>'code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity'->>'Id', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Entity', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity'->>'Name', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity'->>'Value', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Entity'->>'v', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Company'->>'Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Employee_entity'->>'Code', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'Employee_entity', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->'Employee_entity'->>'Name', ''))) = 'ril_rmc'"
  match+=" OR lower(trim(coalesce(${p}->>'employee_entity', ''))) = 'ril_rmc')"
  case "${mode}" in
    ril_rmc) printf '%s' "${match}" ;;
    exclude|common) printf 'NOT %s' "${match}" ;;
    *) printf 'true' ;;
  esac
}

# Project Management scope. ril_rmc = entity code RIL_RMC or an RMC project
# (project code PRJ-RIL_RMC-… or a name such as "Kalyan RMC Plant"; sub-tasks via Task_ID).
# Other modes are the plain entity-code rule, so the common PM report is unchanged.
# Keep aligned with recordInPmRmcScope in services/engagement-pipeline/scripts/entity-code.js.
report_pm_rmc_scope_predicate() {
  local alias="${1:-i}"
  local mode
  mode="$(printf '%s' "${2:-off}" | tr '[:upper:]' '[:lower:]')"
  if [[ "${mode}" != "ril_rmc" ]]; then
    report_entity_code_predicate "${alias}" "${mode}"
    return 0
  fi
  local p="${alias}.source_payload"
  local project_text="concat_ws(' ',"
  project_text+=" ${p}->>'Project_ID_Hidden', ${p}->>'Project_ID_Details', ${p}->>'Project_Name', ${p}->>'Project',"
  project_text+=" ${p}->'Project_ID'->>'Project_ID', ${p}->'Project_ID'->>'Project_Name', ${p}->'Project_ID'->>'Name',"
  project_text+=" ${p}->'Task_ID'->>'Project', ${p}->'Task_ID'->>'Subtaxk_id')"
  printf '(%s OR %s ~* %s)' \
    "$(report_entity_code_predicate "${alias}" ril_rmc)" \
    "${project_text}" \
    "'(^|[^a-z0-9])rmc([^a-z0-9]|$)'"
}

report_template_seed_for_app() {
  case "${1:-}" in
    IT_Service_Management_A00)
      # Extrovis-family process: pick entity-specific seed when ENTITY_FILTER is set.
      if [[ "${ITSM_PROCESS_ID:-${PROCESS_ID:-}}" == *[Ee]xtrovis* ]]; then
        _itsm_entity="$(printf '%s' "${ENTITY_FILTER:-${ENTITY_NAME:-}}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
        case "${_itsm_entity}" in
          *kavis*) printf '%s' 'db/seeds/itsm-kavispharma-engagement-template.html' ;;
          *modepro*) printf '%s' 'db/seeds/itsm-modepro-engagement-template.html' ;;
          *) printf '%s' 'db/seeds/itsm-extrovis-engagement-template.html' ;;
        esac
      else
        printf '%s' 'db/seeds/itsm-engagement-template.html'
      fi
      ;;
    Project_Management_Tracker_A00)
      case "${ENTITY_FILTER:-${ENTITY_NAME:-}}" in
        RIL_RMC|ril_rmc) printf '%s' 'db/seeds/pm-ril-rmc-template.html' ;;
        *) printf '%s' 'db/seeds/pm-engagement-template.html' ;;
      esac
      ;;
    Solar_Site_Expense_Governance_Syst_A00) printf '%s' 'db/seeds/solar-reinvestment-template.html' ;;
    Lead_Trcaker_A00)
      website_key="$(printf '%s' "${WEBSITE_FILTER:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      entity_key="$(printf '%s' "${ENTITY_FILTER:-${ENTITY_NAME:-}}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
      if [[ "${website_key}" == "rmc" && "${entity_key}" == "rilrmc" ]]; then
        printf '%s' 'db/seeds/lead-rmc-ril-rmc-template.html'
      else
        printf '%s' 'db/seeds/lead-tracker-report-template.html'
      fi
      ;;
    EMS_001_A00)
      case "${ENTITY_FILTER:-${ENTITY_NAME:-}}" in
        RIL_RMC|ril_rmc) printf '%s' 'db/seeds/expense-ril-rmc-template.html' ;;
        *) printf '%s' 'db/seeds/expense-engagement-template.html' ;;
      esac
      ;;
    Expense_and_Travel_Management_A00)
      # Entity-scoped Travel seeds. RIL_RMC is an entity code, not a name bucket.
      case "${ENTITY_FILTER:-${ENTITY_NAME:-}}" in
        RIL_RMC|ril_rmc) printf '%s' 'db/seeds/travel-ril-rmc-template.html' ;;
        [Rr]efex*) printf '%s' 'db/seeds/travel-refex-template.html' ;;
        [Vv]enwind*) printf '%s' 'db/seeds/travel-venwind-template.html' ;;
        *) printf '%s' 'db/seeds/travel-engagement-template.html' ;;
      esac
      ;;
    *) return 1 ;;
  esac
}

report_template_file_looks_like_html() {
  local f="$1"
  [[ -s "${f}" ]] || return 1
  local head
  head="$(head -c 64 "${f}" | tr -d '\r' | sed 's/^[[:space:]]*//')"
  [[ "${head}" == \<* ]]
}

# Decode base64 payload from psql (-t -A) into $1. Avoids COPY text-format escaping
# which turns real newlines into literal "\n" visible in the emailed HTML.
report_template_decode_b64_to_file() {
  local out_file="$1"
  local b64
  b64="$(tr -d '\r\n[:space:]')"
  [[ -n "${b64}" ]] || return 1
  if command -v base64 >/dev/null 2>&1; then
    if printf '%s' "${b64}" | base64 --decode > "${out_file}" 2>/dev/null; then
      return 0
    fi
    if printf '%s' "${b64}" | base64 -d > "${out_file}" 2>/dev/null; then
      return 0
    fi
    if printf '%s' "${b64}" | base64 -D > "${out_file}" 2>/dev/null; then
      return 0
    fi
  fi
  # Fallback when base64 CLI is unavailable (Node is always present in schedule-runner).
  B64_PAYLOAD="${b64}" OUT_FILE="${out_file}" node -e \
    "require('fs').writeFileSync(process.env.OUT_FILE, Buffer.from(process.env.B64_PAYLOAD, 'base64'))" \
    2>/dev/null
}

# Prefer published inline HTML over stale seed file paths.
# Writes resolved template HTML to $1 (output file path).
report_template_load_html() {
  local out_file="$1"
  local repo
  repo="$(report_template_repo_root)"
  local pg_conn
  pg_conn="$(report_template_pg_conn)"
  local loaded=0
  local b64_tmp
  b64_tmp="$(mktemp)"

  # Stream latest template version as base64 (avoids shell truncation AND COPY \n escaping).
  if [[ -n "${TEMPLATE_ID:-}" ]]; then
    if psql "${pg_conn}" -v ON_ERROR_STOP=1 -t -A -c "
      SELECT encode(convert_to(content_ref, 'UTF8'), 'base64')
      FROM engagement_reporting.report_template_version
      WHERE report_template_id = '${TEMPLATE_ID}'::uuid
      ORDER BY
        CASE
          WHEN ltrim(content_ref) LIKE '<!%' THEN 0
          WHEN ltrim(content_ref) ILIKE '<html%' THEN 0
          WHEN ltrim(content_ref) LIKE '<%' THEN 0
          ELSE 1
        END,
        version_number DESC
      LIMIT 1
    " > "${b64_tmp}" 2>/dev/null \
      && report_template_decode_b64_to_file "${out_file}" < "${b64_tmp}" \
      && report_template_file_looks_like_html "${out_file}"; then
      loaded=1
    fi
  fi

  # Fallback: latest published template bound to this application (inline preferred).
  if [[ "${loaded}" -ne 1 && -n "${APPLICATION_ID:-}" ]]; then
    if psql "${pg_conn}" -v ON_ERROR_STOP=1 -t -A -c "
      SELECT encode(convert_to(rtv.content_ref, 'UTF8'), 'base64')
      FROM engagement_reporting.report_template_version rtv
      JOIN engagement_reporting.report_definition_version rdv
        ON rdv.config->>'template_id' = rtv.report_template_id::text
      WHERE rdv.config->>'application_id' = '${APPLICATION_ID}'
        AND COALESCE(rdv.config->>'status', 'published') = 'published'
      ORDER BY
        CASE
          WHEN ltrim(rtv.content_ref) LIKE '<!%' THEN 0
          WHEN ltrim(rtv.content_ref) ILIKE '<html%' THEN 0
          WHEN ltrim(rtv.content_ref) LIKE '<%' THEN 0
          ELSE 1
        END,
        rtv.version_number DESC,
        rdv.frozen_at DESC NULLS LAST
      LIMIT 1
    " > "${b64_tmp}" 2>/dev/null \
      && report_template_decode_b64_to_file "${out_file}" < "${b64_tmp}" \
      && report_template_file_looks_like_html "${out_file}"; then
      loaded=1
    fi
  fi

  rm -f "${b64_tmp}"

  if [[ "${loaded}" -eq 1 ]]; then
    return 0
  fi

  # Legacy: content_ref is a seed file path — copy from disk (may be stale vs Admin UI publish).
  local content_ref=""
  if [[ -n "${TEMPLATE_ID:-}" ]]; then
    content_ref="$(psql "${pg_conn}" -t -A -c "
      SELECT COALESCE((
        SELECT rtv.content_ref
        FROM engagement_reporting.report_template_version rtv
        WHERE rtv.report_template_id = '${TEMPLATE_ID}'::uuid
          AND ltrim(rtv.content_ref) NOT LIKE '<!%'
          AND ltrim(rtv.content_ref) NOT ILIKE '<html%'
          AND ltrim(rtv.content_ref) NOT LIKE '<%'
        ORDER BY rtv.version_number DESC
        LIMIT 1
      ), '');
    " 2>/dev/null | tr -d '\r' | head -c 512 || true)"
  fi

  if [[ -z "${content_ref}" || "${content_ref}" == \<* ]]; then
    content_ref="$(report_template_seed_for_app "${APPLICATION_ID:-}" || true)"
  fi

  [[ -n "${content_ref}" ]] || { rm -f "${out_file}"; return 1; }

  local abs="${content_ref}"
  if [[ "${abs}" != /* ]]; then
    abs="${repo}/${content_ref}"
  fi

  if [[ -f "${abs}" ]]; then
    cp "${abs}" "${out_file}"
    return 0
  fi

  rm -f "${out_file}"
  return 1
}

# Renders placeholders using apply-report-template.js
# Args: $1=output_html $2=vars_json_file $3=source_template_html_file
report_template_render() {
  local output_file="$1"
  local vars_file="$2"
  local template_file="$3"
  local repo script
  repo="$(report_template_repo_root)"
  script="${repo}/services/engagement-pipeline/scripts/apply-report-template.js"

  [[ -f "${script}" ]] || return 1
  [[ -f "${template_file}" ]] || return 1
  [[ -f "${vars_file}" ]] || return 1

  TEMPLATE_HTML_IN="${template_file}" \
  TEMPLATE_VARS_JSON="${vars_file}" \
  TEMPLATE_HTML_OUT="${output_file}" \
  node "${script}"
}

# Make the Total Users KPI subtitle readable in email: "3 of 32 today".
report_template_emphasize_users_kpi() {
  local html_file="$1"
  [[ -f "${html_file}" ]] || return 0
  python3 - "${html_file}" <<'PY'
import re
import sys
from pathlib import Path
path = Path(sys.argv[1])
html = path.read_text(encoding="utf-8")
html = re.sub(
    r"\{\{\s*SignedInToday\s*\}\}\s+signed in today",
    "{{SignedInToday}} of {{TotalUsers}} today",
    html,
    flags=re.IGNORECASE,
)
html = re.sub(
    r'font-size:9(?:\.5)?px;\s*color:#3f8f63\s*!important;\s*margin-top:2px;">(\{\{\s*SignedInToday\s*\}\})',
    r'font-size:11px; font-weight:bold; color:#14503a !important; margin-top:2px; line-height:1.25;">\1',
    html,
    flags=re.IGNORECASE,
)
path.write_text(html, encoding="utf-8")
PY
}
