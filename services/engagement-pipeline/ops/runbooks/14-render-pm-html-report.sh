#!/usr/bin/env bash
set -Eeuo pipefail

REPO_ROOT="${REPO_ROOT_OVERRIDE:-/app}"
TEMPLATES_DIR="${REPO_ROOT}/templates/generated"
AUDIT_DIR="${REPO_ROOT}/data/audit/runbook-14"

# shellcheck source=/dev/null
source "${REPO_ROOT}/ops/runbooks/report-template-lib.sh"

PGDATABASE="${PGDATABASE:-engagement_reporting}"
PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-}"
export PGOPTIONS="-c statement_timeout=600000"

TIMESTAMP="$(date -u +'%Y%m%dT%H%M%SZ')"
OUTPUT_FILE="${TEMPLATES_DIR}/pm-report-${TIMESTAMP}.html"
LATEST_FILE="${TEMPLATES_DIR}/pm-report-latest.html"
AUDIT_FILE="${AUDIT_DIR}/runbook-14-${TIMESTAMP}.json"

LOGO_URL="https://storage.googleapis.com/aasik-refex-report-assets/refexone-logo.png"
DIVIDER_GIF_URL="https://storage.googleapis.com/aasik-refex-report-assets/refex-shimmer-divider-green.gif"
REFEXONE_LOGO_URL="${LOGO_URL}"

PG_CONN_STRING="host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}"

apply_template_branding_from_pg() {
  local template_id="${TEMPLATE_ID:-}"
  [[ -z "${template_id}" ]] && return 0

  local content_ref
  content_ref="$(psql "${PG_CONN_STRING}" -t -A -c "
    SELECT COALESCE(
      (
        SELECT rtv.content_ref
        FROM engagement_reporting.report_template_version rtv
        WHERE rtv.report_template_id = '${template_id}'::uuid
        ORDER BY rtv.version_number DESC
        LIMIT 1
      ),
      ''
    );
  " 2>/dev/null || true)"
  [[ -n "${content_ref}" ]] || return 0

  local extracted_logo
  extracted_logo="$(printf '%s' "${content_ref}" | sed -n 's/.*src="\([^"]*\)".*/\1/p' | grep -i 'refexone-logo' | head -1 || true)"
  if [[ -n "${extracted_logo}" ]]; then
    LOGO_URL="${extracted_logo}"
    log "Using refexOne logo from published template ${template_id}"
  fi
}

ensure_refexone_logo() {
  if [[ "${LOGO_URL}" == *"refex-logo.png"* ]] || [[ "${LOGO_URL}" != *"refexone"* ]]; then
    LOGO_URL="${REFEXONE_LOGO_URL}"
  fi
}

PM_APP_ID="${PM_APP_ID:-Project_Management_Tracker_A00}"
PM_PROCESS_ID="${PM_PROCESS_ID:-${PROCESS_ID:-Project_Sub_Task_A01}}"
APPLICATION_ID="${APPLICATION_ID:-${PM_APP_ID}}"

# Project Management splits RIL_RMC onto its own template. The common report
# keeps every other entity code.
ENTITY_CODE_MODE="exclude"
case "$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]')" in
  ril_rmc) ENTITY_CODE_MODE="ril_rmc" ;;
esac
ENTITY_CODE_SQL="$(report_pm_rmc_scope_predicate i "${ENTITY_CODE_MODE}")"

log() { printf '\n[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
stop() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

command -v jq >/dev/null 2>&1 || stop "jq is not installed."
command -v psql >/dev/null 2>&1 || stop "psql is not installed."

mkdir -p "${TEMPLATES_DIR}" "${AUDIT_DIR}"

if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  log "RIL_RMC PM fast path — seed template, RMC entity code or RMC project, live Kissflow KPIs"
  export PGOPTIONS="-c statement_timeout=600000"
  PM_SUMMARY_JSON="$(psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" -t -A -c "
    WITH $(report_latest_snapshot_cte "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'")
    SELECT json_build_object(
      'total_tasks', count(*),
      'pending_tasks', count(*) FILTER (WHERE i.process_status = 'InProgress'),
      'completed_tasks', count(*) FILTER (WHERE i.process_status = 'Completed'),
      'opened_today', 0,
      'closed_today', 0
    )
    FROM engagement_reporting.item i, latest l
    WHERE i.environment = 'production'
      AND i.snapshot_run_id = l.snapshot_run_id
      AND i.process_id = '${PM_PROCESS_ID}'
      AND (${ENTITY_CODE_SQL});
  " | tr -d '\r')"
  if ! jq -e . >/dev/null 2>&1 <<< "${PM_SUMMARY_JSON:-}"; then
    stop "RIL_RMC PM snapshot summary failed — not sending a zeroed report."
  fi
  export PGOPTIONS="-c statement_timeout=600000"
  TODAY_IST="$(TZ='Asia/Kolkata' date +'%Y-%m-%d')"
  log "Building RIL_RMC PM user table from the snapshot (pending step, pending with, days, completed)"
  PM_USERS_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH $(report_latest_snapshot_cte "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'"),
activity AS (
  SELECT user_id, SUM(pending_count)::int AS pending_count, SUM(completed_count)::int AS completed_count
  FROM (
    SELECT ia.principal_id AS user_id, count(*)::int AS pending_count, 0 AS completed_count
    FROM engagement_reporting.item_assignment ia
    JOIN engagement_reporting.item i
      ON i.environment = ia.environment
     AND i.process_id = ia.process_id
     AND i.instance_id = ia.instance_id
     AND i.snapshot_at = ia.snapshot_at
    WHERE ia.environment = 'production'
      AND ia.process_id = '${PM_PROCESS_ID}'
      AND ia.principal_type = 'USER'
      AND i.process_status = 'InProgress'
      AND ia.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND i.process_id = '${PM_PROCESS_ID}'
      AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND (${ENTITY_CODE_SQL})
      AND ia.principal_id IS NOT NULL
      AND trim(ia.principal_id) <> ''
    GROUP BY ia.principal_id
    UNION ALL
    SELECT assignee_id AS user_id, 0 AS pending_count, count(*)::int AS completed_count
    FROM (
      SELECT DISTINCT ON (i.instance_id)
        i.instance_id,
        COALESCE(
          NULLIF(i.source_payload->'Assigned_To'->>'_id', ''),
          NULLIF(ia.principal_id, ''),
          NULLIF(i.source_payload->'_modified_by'->>'_id', ''),
          NULLIF(i.source_payload->'_created_by'->>'_id', '')
        ) AS assignee_id
      FROM engagement_reporting.item i
      LEFT JOIN engagement_reporting.item_assignment ia
        ON ia.environment = i.environment
       AND ia.process_id = i.process_id
       AND ia.instance_id = i.instance_id
       AND ia.snapshot_at = i.snapshot_at
       AND ia.principal_type = 'USER'
       AND ia.snapshot_run_id = i.snapshot_run_id
      WHERE i.environment = 'production'
        AND i.process_id = '${PM_PROCESS_ID}'
        AND i.process_status = 'Completed'
        AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
        AND (${ENTITY_CODE_SQL})
      ORDER BY i.instance_id, ia.principal_id NULLS LAST
    ) completed_items
    WHERE assignee_id IS NOT NULL
    GROUP BY assignee_id
  ) counts
  GROUP BY user_id
)
SELECT COALESCE(json_agg(t), '[]'::json) FROM (
  SELECT
    COALESCE(NULLIF(trim(u.user_name), ''), a.user_id) AS user_name,
    ${REPORT_USER_LAST_SIGN_IN_IST_SQL} AS last_sign_in,
    a.pending_count,
    a.completed_count
  FROM activity a
  LEFT JOIN LATERAL (
    SELECT u0.user_name, u0.last_sign_in, u0.ever_logged_in, u0.source_payload
    FROM engagement_reporting.\"user\" u0
    WHERE u0.user_id = a.user_id
      AND u0.environment = 'production'
    ORDER BY
      ${REPORT_BEST_USER_ORDER_SQL}
    LIMIT 1
  ) u ON true
  WHERE (a.pending_count > 0 OR a.completed_count > 0)
  ORDER BY a.pending_count DESC, a.completed_count DESC
) t;
" | psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" | tr -d "\r" | grep -v "^Output format" || true)"
  if ! jq -e . >/dev/null 2>&1 <<< "${PM_USERS_JSON:-}"; then
    PM_USERS_JSON='[]'
  fi
  PM_USERS_JSON="$(report_overlay_stored_signins "${PM_USERS_JSON}")"
  MIS_PENDING_JSON="$(report_mis_pending_detail_json "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'" "${ENTITY_CODE_SQL}")"
  PM_ROWS_HTML="$(
    USERS_JSON="${PM_USERS_JSON}" \
    MIS_PENDING_JSON="${MIS_PENDING_JSON}" \
    TODAY_IST="${TODAY_IST}" \
    MIS_MATCH="pending_with" \
    node "$(report_template_repo_root)/services/engagement-pipeline/scripts/mis-pending-detail.js"
  )"
  if [[ -z "${PM_ROWS_HTML}" ]]; then
    PM_ROWS_HTML='<tr><td colspan="6" style="padding:14px; color:#6b6b6b;">No users with pending or completed items in this snapshot.</td></tr>'
  fi
  PM_MIS_COUNTS="$(jq -c --arg today "${TODAY_IST}" '
    [ .[] | select((.user_name // "") | tostring | length > 0) ] as $rows
    | {
        total: ($rows | length),
        signed_in_today: (
          [$rows[] | select((.last_sign_in // "") | tostring | startswith($today))] | length
        )
      }
  ' <<< "${PM_USERS_JSON}")"
  PM_TOTAL_USERS="$(jq -r '.total // 0' <<< "${PM_MIS_COUNTS}")"
  PM_SIGNED_IN_TODAY="$(jq -r '.signed_in_today // 0' <<< "${PM_MIS_COUNTS}")"
  PM_TOTAL="$(jq -r '.total_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
  PM_PENDING="$(jq -r '.pending_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
  PM_COMPLETED="$(jq -r '.completed_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
  [[ "${PM_TOTAL}" =~ ^[0-9]+$ ]] || PM_TOTAL=0
  [[ "${PM_PENDING}" =~ ^[0-9]+$ ]] || PM_PENDING=0
  [[ "${PM_COMPLETED}" =~ ^[0-9]+$ ]] || PM_COMPLETED=0
  PM_OPENED_TODAY="0"
  PM_CLOSED_TODAY="0"
  PM_TOTAL_PROJECTS="0"
  PM_OPEN_PROJECTS="0"
  PM_COMPLETED_PROJECTS="0"
  PM_LINKED_TASKS="0"
  PM_INDIVIDUAL="0"
  PM_INDIVIDUAL_PENDING="0"
  PM_INDIVIDUAL_COMPLETED="0"
  PM_TOTAL_SUBTASKS="0"
  PM_PENDING_SUBTASKS="0"
  PM_COMPLETED_SUBTASKS="0"
  PM_SLA_TASKS="0"
  PM_SLA_SUBTASKS="0"
  PM_AT_RISK="0"
  PM_SLA_NOTE=""
  RMC_PORTFOLIO_SCRIPT="$(report_template_repo_root)/services/engagement-pipeline/scripts/count-pm-portfolio-kpis.js"
  if report_scheduled_stored_mode; then
    RMC_PORTFOLIO_SCRIPT="$(report_template_repo_root)/services/engagement-pipeline/scripts/count-stored-pm-portfolio-kpis.js"
  elif report_is_scheduled_send; then
    RMC_PORTFOLIO_SCRIPT=""
    log "RIL_RMC PM scheduled send store not ready — using snapshot task totals"
  fi
  if [[ -n "${RMC_PORTFOLIO_SCRIPT}" && -f "${RMC_PORTFOLIO_SCRIPT}" ]] && command -v node >/dev/null 2>&1 && PM_PORTFOLIO_JSON="$(
    PROCESS_ID="${PM_PROCESS_ID}" \
    PM_TASK_PROCESS_ID="${PM_PROCESS_ID}" \
    PM_SUBTASK_PROCESS_ID="${PM_SUBTASK_PROCESS_ID:-Sub_Task_Process_A00}" \
    PM_PROJECT_BOARD_ID="${PM_PROJECT_BOARD_ID:-Project_Management_A01}" \
    ENTITY_FILTER="${ENTITY_FILTER:-}" \
    node "${RMC_PORTFOLIO_SCRIPT}" 2>/dev/null
  )" && jq -e . >/dev/null 2>&1 <<< "${PM_PORTFOLIO_JSON}"; then
    log "RIL_RMC live PM portfolio: projects=$(jq -r '.total_projects' <<< "${PM_PORTFOLIO_JSON}") tasks=$(jq -r '.total_tasks' <<< "${PM_PORTFOLIO_JSON}") individual=$(jq -r '.individual_tasks' <<< "${PM_PORTFOLIO_JSON}") subtasks=$(jq -r '.total_subtasks' <<< "${PM_PORTFOLIO_JSON}")"
    PM_TOTAL_PROJECTS="$(jq -r '.total_projects // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_OPEN_PROJECTS="$(jq -r '.open_projects // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_COMPLETED_PROJECTS="$(jq -r '.completed_projects // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_TOTAL="$(jq -r '.total_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_PENDING="$(jq -r '.pending_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_COMPLETED="$(jq -r '.completed_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_LINKED_TASKS="$(jq -r '.linked_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_INDIVIDUAL="$(jq -r '.individual_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_INDIVIDUAL_PENDING="$(jq -r '.individual_pending // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_INDIVIDUAL_COMPLETED="$(jq -r '.individual_completed // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_TOTAL_SUBTASKS="$(jq -r '.total_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_PENDING_SUBTASKS="$(jq -r '.pending_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_COMPLETED_SUBTASKS="$(jq -r '.completed_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_SLA_TASKS="$(jq -r '.sla_breached_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_SLA_SUBTASKS="$(jq -r '.sla_breached_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_AT_RISK="$(jq -r '.at_risk_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_SLA_NOTE="$(jq -r '.sla_late_note // ""' <<< "${PM_PORTFOLIO_JSON}")"
  else
    log "RIL_RMC live PM portfolio unavailable — using snapshot task totals"
  fi
  if report_live_today_kpis "${PM_PROCESS_ID}" "${PM_APP_ID}" "${ENTITY_FILTER:-}"; then
    log "RIL_RMC live today KPIs: opened=${REPORT_LIVE_OPENED_TODAY:-?} closed=${REPORT_LIVE_CLOSED_TODAY:-?}"
    PM_OPENED_TODAY="$(report_prefer_live_today "${PM_OPENED_TODAY}" "${REPORT_LIVE_OPENED_TODAY}")"
    PM_CLOSED_TODAY="$(report_prefer_live_today "${PM_CLOSED_TODAY}" "${REPORT_LIVE_CLOSED_TODAY}")"
  fi
  GENERATED_AT_DISPLAY="$(TZ='Asia/Kolkata' date +'%Y-%m-%d %H:%M IST')"
  TEMPLATE_SRC="$(mktemp)"
  VARS_JSON="$(mktemp)"
  trap 'rm -f "${TEMPLATE_SRC}" "${VARS_JSON}"' EXIT
  RIL_SEED="$(report_template_repo_root)/db/seeds/pm-ril-rmc-template.html"
  [[ -f "${RIL_SEED}" ]] || stop "Missing ${RIL_SEED}"
  cp "${RIL_SEED}" "${TEMPLATE_SRC}"
  jq -n \
    --arg ReportTitle "RMC - Project Management - Report" \
    --arg ReportDate "${GENERATED_AT_DISPLAY}" \
    --arg TotalProjects "${PM_TOTAL_PROJECTS}" \
    --arg OpenProjects "${PM_OPEN_PROJECTS}" \
    --arg CompletedProjects "${PM_COMPLETED_PROJECTS}" \
    --arg TotalTasks "${PM_TOTAL}" \
    --arg PendingTasks "${PM_PENDING}" \
    --arg CompletedTasks "${PM_COMPLETED}" \
    --arg LinkedTasks "${PM_LINKED_TASKS}" \
    --arg IndividualTasks "${PM_INDIVIDUAL}" \
    --arg IndividualPending "${PM_INDIVIDUAL_PENDING}" \
    --arg IndividualCompleted "${PM_INDIVIDUAL_COMPLETED}" \
    --arg TotalSubTasks "${PM_TOTAL_SUBTASKS}" \
    --arg PendingSubTasks "${PM_PENDING_SUBTASKS}" \
    --arg CompletedSubTasks "${PM_COMPLETED_SUBTASKS}" \
    --arg SlaBreachedTasks "${PM_SLA_TASKS:-0}" \
    --arg SlaBreachedSubTasks "${PM_SLA_SUBTASKS:-0}" \
    --arg AtRiskTasks "${PM_AT_RISK:-0}" \
    --arg SlaLateNote "${PM_SLA_NOTE:-}" \
    --arg OpenedToday "${PM_OPENED_TODAY}" \
    --arg ClosedToday "${PM_CLOSED_TODAY}" \
    --arg TotalUsers "${PM_TOTAL_USERS}" \
    --arg SignedInToday "${PM_SIGNED_IN_TODAY}" \
    --arg UserTableHtml "${PM_ROWS_HTML}" \
    --arg PendingDetailHtml "" \
    --arg ReportBody "" \
    --arg EntityCode "" \
    --arg EntityName "" \
    --arg EntityScope "" \
    '{
      ReportTitle:$ReportTitle, ReportDate:$ReportDate, EntityCode:$EntityCode, EntityName:$EntityName, EntityScope:$EntityScope,
      TotalProjects:$TotalProjects, OpenProjects:$OpenProjects, CompletedProjects:$CompletedProjects,
      TotalTasks:$TotalTasks, PendingTasks:$PendingTasks, CompletedTasks:$CompletedTasks, LinkedTasks:$LinkedTasks,
      IndividualTasks:$IndividualTasks, IndividualPending:$IndividualPending, IndividualCompleted:$IndividualCompleted,
      TotalSubTasks:$TotalSubTasks, PendingSubTasks:$PendingSubTasks, CompletedSubTasks:$CompletedSubTasks,
      SlaBreachedTasks:$SlaBreachedTasks, SlaBreachedSubTasks:$SlaBreachedSubTasks, AtRiskTasks:$AtRiskTasks, SlaLateNote:$SlaLateNote,
      OpenedToday:$OpenedToday, ClosedToday:$ClosedToday, TotalUsers:$TotalUsers, SignedInToday:$SignedInToday,
      UserTableHtml:$UserTableHtml, PendingDetailHtml:$PendingDetailHtml, ReportBody:$ReportBody
    }' > "${VARS_JSON}"
  report_template_render "${OUTPUT_FILE}" "${VARS_JSON}" "${TEMPLATE_SRC}" \
    || stop "Failed to render RIL_RMC PM template."
  cp "${OUTPUT_FILE}" "${LATEST_FILE}"
  mkdir -p "${AUDIT_DIR}"
  printf '{"action":"RENDER_PM_HTML_REPORT","mode":"ril_rmc_fast","summary":%s}\n' "${PM_SUMMARY_JSON}" > "${AUDIT_FILE}"
  log "PM report rendered successfully (RIL_RMC fast path)"
  printf '\nOutput file:\n%s\n' "${OUTPUT_FILE}"
  printf '\nLatest (stable path):\n%s\n' "${LATEST_FILE}"
  exit 0
fi

apply_template_branding_from_pg
if report_is_scheduled_send; then
  log "Scheduled PM send — last-sign-in from stored cache (no Kissflow refresh)"
elif [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  log "RIL_RMC PM — budgeted 25s last-sign-in refresh"
  LOGIN_REFRESH_BUDGET_SEC=25 refresh_user_last_sign_ins_for_process "${PM_APP_ID}" "${PM_PROCESS_ID}" || true
else
  refresh_user_last_sign_ins_for_process "${PM_APP_ID}" "${PM_PROCESS_ID}"
fi

log "Querying Project Management task summary"

if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  log "RIL_RMC PM — lightweight snapshot counts (skip process-wide user SQL)"
  PM_SUMMARY_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH $(report_latest_snapshot_cte "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'"),
tasks AS (
  SELECT
    instance_id,
    process_status,
    (${REPORT_ITEM_CREATED_AT_SQL}) AS created_at,
    (${REPORT_ITEM_COMPLETED_AT_SQL}) AS completed_at
  FROM engagement_reporting.item i, latest l
  WHERE i.environment = 'production'
    AND i.snapshot_run_id = l.snapshot_run_id
    AND i.process_id = '${PM_PROCESS_ID}'
    AND (${ENTITY_CODE_SQL})
)
SELECT json_build_object(
  'total_tasks', (SELECT count(*) FROM tasks),
  'assigned_tasks', (SELECT count(*) FROM tasks),
  'pending_tasks', (SELECT count(*) FROM tasks WHERE process_status = 'InProgress'),
  'completed_tasks', (SELECT count(*) FROM tasks WHERE process_status = 'Completed'),
  'opened_today', (
    SELECT count(*) FROM tasks
    WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
  ),
  'closed_today', (
    SELECT count(*) FROM tasks
    WHERE completed_at IS NOT NULL
      AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
  ),
  'total_app_users', 0,
  'signed_in_today', 0
);
" | psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" | tr -d "\r" | grep -v "^Output format")"
  PM_USERS_JSON='[]'
else
PM_SUMMARY_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH $(report_latest_snapshot_cte "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'"),
tasks AS (
  SELECT
    instance_id,
    process_status,
    current_step,
    (${REPORT_ITEM_CREATED_AT_SQL}) AS created_at,
    (${REPORT_ITEM_COMPLETED_AT_SQL}) AS completed_at
  FROM engagement_reporting.item i, latest l
  WHERE i.environment = 'production'
    AND i.snapshot_run_id = l.snapshot_run_id
    AND i.process_id = '${PM_PROCESS_ID}'
    AND (${ENTITY_CODE_SQL})
),
latest_users AS (
  SELECT snapshot_run_id
  FROM engagement_reporting.\"user\"
  ORDER BY snapshot_at DESC
  LIMIT 1
),
pm_process_roles AS (
  SELECT DISTINCT ia.principal_id AS role_id
  FROM engagement_reporting.item_assignment ia, latest l
  WHERE ia.snapshot_run_id = l.snapshot_run_id
    AND ia.process_id = '${PM_PROCESS_ID}'
    AND ia.principal_type = 'APP_ROLE'
),
pm_role_members AS (
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  WHERE pu.application_id = '${PM_APP_ID}'
    AND pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
    AND pu.user_id IS NOT NULL
    AND trim(pu.user_id) <> ''
  UNION
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  JOIN pm_process_roles pr ON pr.role_id = pu.principal_id
  WHERE pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
    AND pu.user_id IS NOT NULL
    AND trim(pu.user_id) <> ''
),
pm_app_users AS (
  SELECT user_id FROM pm_role_members
  UNION
  SELECT DISTINCT ia.principal_id AS user_id
  FROM engagement_reporting.item_assignment ia, latest l
  WHERE ia.snapshot_run_id = l.snapshot_run_id
    AND ia.process_id = '${PM_PROCESS_ID}'
    AND ia.principal_type = 'USER'
    AND ia.principal_id IS NOT NULL
    AND trim(ia.principal_id) <> ''
    AND NOT EXISTS (SELECT 1 FROM pm_role_members)
)
SELECT json_build_object(
  'total_tasks', (SELECT count(*) FROM tasks),
  'assigned_tasks', (
    SELECT count(DISTINCT ia.instance_id)
    FROM engagement_reporting.item_assignment ia, latest l
    WHERE ia.snapshot_run_id = l.snapshot_run_id
      AND ia.process_id = '${PM_PROCESS_ID}'
  ),
  'pending_tasks', (SELECT count(*) FROM tasks WHERE process_status = 'InProgress'),
  'completed_tasks', (SELECT count(*) FROM tasks WHERE process_status = 'Completed'),
  'opened_today', (
    SELECT count(*) FROM tasks
    WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
  ),
  'closed_today', (
    SELECT count(*) FROM tasks
    WHERE completed_at IS NOT NULL
      AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
  ),
  'total_app_users', (SELECT count(*) FROM pm_app_users),
  'signed_in_today', (
    SELECT count(*)
    FROM pm_app_users pu
    LEFT JOIN LATERAL (
      SELECT u0.last_sign_in, u0.source_payload
      FROM engagement_reporting.\"user\" u0
      WHERE u0.user_id = pu.user_id
        AND u0.environment = 'production'
      ORDER BY
        ${REPORT_BEST_USER_ORDER_SQL}
      LIMIT 1
    ) u ON true
    WHERE ${REPORT_USER_LAST_SIGN_IN_SQL} IS NOT NULL
      AND (${REPORT_USER_LAST_SIGN_IN_SQL} AT TIME ZONE 'Asia/Kolkata')::date
        = (now() AT TIME ZONE 'Asia/Kolkata')::date
  )
);
" | psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" | tr -d "\r" | grep -v "^Output format")"

log "Querying Project Management per-user breakdown"

PM_USERS_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH $(report_latest_snapshot_cte "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'"),
latest_users AS (
  SELECT snapshot_run_id
  FROM engagement_reporting.\"user\"
  WHERE environment = 'production'
  ORDER BY snapshot_at DESC
  LIMIT 1
),
activity AS (
  SELECT user_id, SUM(pending_count)::int AS pending_count, SUM(completed_count)::int AS completed_count
  FROM (
    SELECT ia.principal_id AS user_id, count(*)::int AS pending_count, 0 AS completed_count
    FROM engagement_reporting.item_assignment ia
    JOIN engagement_reporting.item i
      ON i.environment = ia.environment
     AND i.process_id = ia.process_id
     AND i.instance_id = ia.instance_id
     AND i.snapshot_at = ia.snapshot_at
    WHERE ia.environment = 'production'
      AND ia.process_id = '${PM_PROCESS_ID}'
      AND ia.principal_type = 'USER'
      AND i.process_status = 'InProgress'
      AND ia.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND (${ENTITY_CODE_SQL})
      AND ia.principal_id IS NOT NULL
      AND trim(ia.principal_id) <> ''
    GROUP BY ia.principal_id
    UNION ALL
    SELECT assignee_id AS user_id, 0 AS pending_count, count(*)::int AS completed_count
    FROM (
      SELECT DISTINCT ON (i.instance_id)
        i.instance_id,
        COALESCE(
          NULLIF(i.source_payload->'Assigned_To'->>'_id', ''),
          NULLIF(ia.principal_id, ''),
          NULLIF(i.source_payload->'_modified_by'->>'_id', '')
        ) AS assignee_id
      FROM engagement_reporting.item i
      LEFT JOIN engagement_reporting.item_assignment ia
        ON ia.environment = i.environment
       AND ia.process_id = i.process_id
       AND ia.instance_id = i.instance_id
       AND ia.snapshot_at = i.snapshot_at
       AND ia.principal_type = 'USER'
       AND ia.snapshot_run_id = i.snapshot_run_id
      WHERE i.environment = 'production'
        AND i.process_id = '${PM_PROCESS_ID}'
        AND i.process_status = 'Completed'
        AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
        AND (${ENTITY_CODE_SQL})
      ORDER BY i.instance_id, ia.principal_id NULLS LAST
    ) completed_items
    WHERE assignee_id IS NOT NULL
    GROUP BY assignee_id
  ) counts
  GROUP BY user_id
)
SELECT COALESCE(json_agg(t), '[]'::json) FROM (
  SELECT
    COALESCE(NULLIF(trim(u.user_name), ''), a.user_id) AS user_name,
    ${REPORT_USER_LAST_SIGN_IN_IST_SQL} AS last_sign_in,
    a.pending_count,
    a.completed_count
  FROM activity a
  LEFT JOIN LATERAL (
    SELECT u0.user_name, u0.last_sign_in, u0.ever_logged_in, u0.source_payload
    FROM engagement_reporting.\"user\" u0
    WHERE u0.user_id = a.user_id
      AND u0.environment = 'production'
    ORDER BY
      ${REPORT_BEST_USER_ORDER_SQL}
    LIMIT 1
  ) u ON true
  WHERE (a.pending_count > 0 OR a.completed_count > 0)
  ORDER BY a.pending_count DESC, a.completed_count DESC
) t;
" | psql "host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}" | tr -d "\r" | grep -v "^Output format")"
fi

[[ -n "${PM_SUMMARY_JSON}" ]] || stop "Failed to retrieve PM summary."
[[ -n "${PM_USERS_JSON}" ]] || stop "Failed to retrieve PM user breakdown."
PM_USERS_JSON="$(report_overlay_stored_signins "${PM_USERS_JSON}")"

log "Rendering PM HTML report"

TODAY_IST="$(TZ='Asia/Kolkata' date +'%Y-%m-%d')"
PM_ROWS_HTML="$(jq -r --arg today "${TODAY_IST}" '
  def signed_today: ((.value.last_sign_in // "") | tostring | startswith($today));
  def row_bg: if signed_today then "#dcfce7" elif (.key % 2 == 0) then "#faf9f7" else "#ffffff" end;
  def signin_style: if signed_today then "padding:12px 14px; border-bottom:1px solid #bbf7d0; color:#166534 !important; font-weight:bold;" else "padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" end;
  to_entries | map(
    "<tr style=\"background-color:" + row_bg + ";\" bgcolor=\"" + row_bg + "\">" +
    "<td style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;\">" + (.value.user_name // "Unknown") + "</td>" +
    "<td style=\"" + signin_style + "\">" + ((.value.last_sign_in // "") | if . == "" or . == "Never" then "-" else . end) + "</td>" +
    "<td style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;\" align=\"center\"><b>" + (.value.pending_count | tostring) + "</b></td>" +
    "<td style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;\" align=\"center\">" + (.value.completed_count | tostring) + "</td>" +
    "</tr>"
  ) | join("")
' <<< "${PM_USERS_JSON}")"
if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  MIS_PENDING_JSON="$(report_mis_pending_detail_json "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'" "${ENTITY_CODE_SQL}")"
  PM_ROWS_HTML="$(
    USERS_JSON="${PM_USERS_JSON}" \
    MIS_PENDING_JSON="${MIS_PENDING_JSON}" \
    TODAY_IST="${TODAY_IST}" \
    MIS_MATCH="pending_with" \
    node "$(report_template_repo_root)/services/engagement-pipeline/scripts/mis-pending-detail.js"
  )"
fi
PM_MIS_COUNTS="$(jq -c --arg today "${TODAY_IST}" '
  [ .[] | select((.user_name // "") | tostring | length > 0) ] as $rows
  | {
      total: ($rows | length),
      signed_in_today: (
        [$rows[] | select((.last_sign_in // "") | tostring | startswith($today))] | length
      )
    }
' <<< "${PM_USERS_JSON}")"
PM_TOTAL="$(jq -r '.total_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
PM_PENDING="$(jq -r '.pending_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
PM_COMPLETED="$(jq -r '.completed_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
PM_OPENED_TODAY="$(jq -r '.opened_today // 0' <<< "${PM_SUMMARY_JSON}")"
PM_CLOSED_TODAY="$(jq -r '.closed_today // 0' <<< "${PM_SUMMARY_JSON}")"
# Defaults until live portfolio overlay runs
PM_TOTAL_PROJECTS="0"
PM_OPEN_PROJECTS="0"
PM_COMPLETED_PROJECTS="0"
PM_LINKED_TASKS="0"
PM_INDIVIDUAL="0"
PM_INDIVIDUAL_PENDING="0"
PM_INDIVIDUAL_COMPLETED="0"
PM_TOTAL_SUBTASKS="0"
PM_PENDING_SUBTASKS="0"
PM_COMPLETED_SUBTASKS="0"
PM_SLA_TASKS="0"
PM_SLA_SUBTASKS="0"
PM_AT_RISK="0"
PM_SLA_NOTE=""

PM_PORTFOLIO_SCRIPT="${REPO_ROOT}/services/engagement-pipeline/scripts/count-pm-portfolio-kpis.js"
if report_scheduled_stored_mode; then
  PM_PORTFOLIO_SCRIPT="${REPO_ROOT}/services/engagement-pipeline/scripts/count-stored-pm-portfolio-kpis.js"
elif report_is_scheduled_send; then
  PM_PORTFOLIO_SCRIPT=""
  log "Scheduled PM send store not ready — using snapshot task totals"
fi
if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  log "RIL_RMC PM — snapshot entity filter only (skip live Kissflow portfolio overlay)"
elif [[ -n "${PM_PORTFOLIO_SCRIPT}" && -f "${PM_PORTFOLIO_SCRIPT}" ]] && command -v node >/dev/null 2>&1; then
  if PM_PORTFOLIO_JSON="$(
    PROCESS_ID="${PM_PROCESS_ID}" \
    PM_TASK_PROCESS_ID="${PM_PROCESS_ID}" \
    PM_SUBTASK_PROCESS_ID="${PM_SUBTASK_PROCESS_ID:-Sub_Task_Process_A00}" \
    PM_PROJECT_BOARD_ID="${PM_PROJECT_BOARD_ID:-Project_Management_A01}" \
    ENTITY_FILTER="${ENTITY_FILTER:-}" \
    node "${PM_PORTFOLIO_SCRIPT}" 2>/dev/null
  )"; then
    log "Live PM portfolio: projects=$(jq -r '.total_projects' <<< "${PM_PORTFOLIO_JSON}") tasks=$(jq -r '.total_tasks' <<< "${PM_PORTFOLIO_JSON}") individual=$(jq -r '.individual_tasks' <<< "${PM_PORTFOLIO_JSON}") subtasks=$(jq -r '.total_subtasks' <<< "${PM_PORTFOLIO_JSON}")"
    PM_TOTAL_PROJECTS="$(jq -r '.total_projects // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_OPEN_PROJECTS="$(jq -r '.open_projects // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_COMPLETED_PROJECTS="$(jq -r '.completed_projects // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_TOTAL="$(jq -r '.total_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_PENDING="$(jq -r '.pending_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_COMPLETED="$(jq -r '.completed_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_LINKED_TASKS="$(jq -r '.linked_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_INDIVIDUAL="$(jq -r '.individual_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_INDIVIDUAL_PENDING="$(jq -r '.individual_pending // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_INDIVIDUAL_COMPLETED="$(jq -r '.individual_completed // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_TOTAL_SUBTASKS="$(jq -r '.total_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_PENDING_SUBTASKS="$(jq -r '.pending_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_COMPLETED_SUBTASKS="$(jq -r '.completed_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_SLA_TASKS="$(jq -r '.sla_breached_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_SLA_SUBTASKS="$(jq -r '.sla_breached_subtasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_AT_RISK="$(jq -r '.at_risk_tasks // 0' <<< "${PM_PORTFOLIO_JSON}")"
    PM_SLA_NOTE="$(jq -r '.sla_late_note // ""' <<< "${PM_PORTFOLIO_JSON}")"
  else
    log "Live PM portfolio overlay unavailable — using snapshot task totals only"
  fi
fi
if [[ "${ENTITY_CODE_MODE}" != "ril_rmc" ]] && report_live_today_kpis "${PM_PROCESS_ID}" "${PM_APP_ID}" "${ENTITY_FILTER:-}"; then
  log "Live Kissflow today KPIs: opened=${REPORT_LIVE_OPENED_TODAY:-?} closed=${REPORT_LIVE_CLOSED_TODAY:-?}"
  PM_OPENED_TODAY="$(report_prefer_live_today "${PM_OPENED_TODAY}" "${REPORT_LIVE_OPENED_TODAY}")"
  if [[ -n "${REPORT_LIVE_CLOSED_TODAY}" && "${REPORT_LIVE_CLOSED_TODAY}" =~ ^[0-9]+$ && "${REPORT_LIVE_CLOSED_TODAY}" -ge "${PM_CLOSED_TODAY}" ]]; then
    PM_CLOSED_TODAY="${REPORT_LIVE_CLOSED_TODAY}"
  fi
fi
PM_TOTAL_USERS="$(jq -r '.total' <<< "${PM_MIS_COUNTS}")"
PM_SIGNED_IN_TODAY="$(jq -r '.signed_in_today' <<< "${PM_MIS_COUNTS}")"

GENERATED_AT_DISPLAY="$(TZ='Asia/Kolkata' date +'%Y-%m-%d %H:%M IST')"

log "Rendering PM HTML from published template (PostgreSQL or seed fallback)"

TEMPLATE_SRC="$(mktemp)"
VARS_JSON="$(mktemp)"
trap 'rm -f "${TEMPLATE_SRC}" "${VARS_JSON}"' EXIT

report_template_load_html "${TEMPLATE_SRC}" || stop "Failed to load PM report template HTML."
PENDING_DETAIL_HTML=""
if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  RIL_SEED="$(report_template_repo_root)/db/seeds/pm-ril-rmc-template.html"
  if [[ -f "${RIL_SEED}" ]]; then
    log "RIL_RMC Project Management schedule — using entity template ${RIL_SEED}"
    cp "${RIL_SEED}" "${TEMPLATE_SRC}"
  fi
fi
# Prefer portfolio seed when published Admin HTML is still the old tasks-only layout.
if ! grep -q '{{TotalProjects}}' "${TEMPLATE_SRC}" 2>/dev/null; then
  if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
    PM_SEED="$(report_template_repo_root)/db/seeds/pm-ril-rmc-template.html"
  else
    PM_SEED="$(report_template_repo_root)/db/seeds/pm-engagement-template.html"
  fi
  if [[ -f "${PM_SEED}" ]]; then
    log "Published PM template lacks portfolio placeholders — using seed ${PM_SEED}"
    cp "${PM_SEED}" "${TEMPLATE_SRC}"
  fi
fi
if ! grep -q '{{SlaBreachedTasks}}' "${TEMPLATE_SRC}" 2>/dev/null || ! grep -q '{{AtRiskTasks}}' "${TEMPLATE_SRC}" 2>/dev/null || ! grep -q '{{SlaBreachedSubTasks}}' "${TEMPLATE_SRC}" 2>/dev/null; then
  if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
    PM_SEED="$(report_template_repo_root)/db/seeds/pm-ril-rmc-template.html"
  else
    PM_SEED="$(report_template_repo_root)/db/seeds/pm-engagement-template.html"
  fi
  if [[ -f "${PM_SEED}" ]]; then
    log "Published PM template lacks the task SLA card — using seed ${PM_SEED}"
    cp "${PM_SEED}" "${TEMPLATE_SRC}"
  fi
fi
report_template_emphasize_users_kpi "${TEMPLATE_SRC}"

REPORT_TITLE="${TEMPLATE_NAME:-}"
if [[ -z "${REPORT_TITLE}" ]]; then
  REPORT_TITLE="${SUBJECT:-Project Management Portfolio Report}"
fi
REPORT_BODY_TEXT="${REPORT_BODY:-Today’s activity first, then Total / In Progress / Completed for projects, all tasks, individual tasks, and sub-tasks.}"
ENTITY_CODE_LABEL=""
ENTITY_NAME_LABEL=""
ENTITY_SCOPE_LABEL=""
if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  REPORT_TITLE="RMC - Project Management - Report"
  ENTITY_CODE_LABEL=""
  ENTITY_NAME_LABEL=""
  ENTITY_SCOPE_LABEL=""
  REPORT_BODY_TEXT=""
fi

jq -n \
  --arg ReportTitle "${REPORT_TITLE}" \
  --arg ReportDate "${GENERATED_AT_DISPLAY}" \
  --arg EntityCode "${ENTITY_CODE_LABEL}" \
  --arg EntityName "${ENTITY_NAME_LABEL}" \
  --arg EntityScope "${ENTITY_SCOPE_LABEL}" \
  --arg TotalProjects "${PM_TOTAL_PROJECTS}" \
  --arg OpenProjects "${PM_OPEN_PROJECTS}" \
  --arg CompletedProjects "${PM_COMPLETED_PROJECTS}" \
  --arg TotalTasks "${PM_TOTAL}" \
  --arg PendingTasks "${PM_PENDING}" \
  --arg CompletedTasks "${PM_COMPLETED}" \
  --arg LinkedTasks "${PM_LINKED_TASKS}" \
  --arg IndividualTasks "${PM_INDIVIDUAL}" \
  --arg IndividualPending "${PM_INDIVIDUAL_PENDING}" \
  --arg IndividualCompleted "${PM_INDIVIDUAL_COMPLETED}" \
  --arg TotalSubTasks "${PM_TOTAL_SUBTASKS}" \
  --arg PendingSubTasks "${PM_PENDING_SUBTASKS}" \
  --arg CompletedSubTasks "${PM_COMPLETED_SUBTASKS}" \
  --arg SlaBreachedTasks "${PM_SLA_TASKS:-0}" \
  --arg SlaBreachedSubTasks "${PM_SLA_SUBTASKS:-0}" \
  --arg AtRiskTasks "${PM_AT_RISK:-0}" \
  --arg SlaLateNote "${PM_SLA_NOTE:-}" \
  --arg OpenedToday "${PM_OPENED_TODAY}" \
  --arg ClosedToday "${PM_CLOSED_TODAY}" \
  --arg TotalUsers "${PM_TOTAL_USERS}" \
  --arg SignedInToday "${PM_SIGNED_IN_TODAY}" \
  --arg UserTableHtml "${PM_ROWS_HTML}" \
  --arg PendingDetailHtml "${PENDING_DETAIL_HTML}" \
  --arg ReportBody "${REPORT_BODY_TEXT}" \
  '{
    ReportTitle: $ReportTitle,
    ReportDate: $ReportDate,
    EntityCode: $EntityCode,
    EntityName: $EntityName,
    EntityScope: $EntityScope,
    TotalProjects: $TotalProjects,
    OpenProjects: $OpenProjects,
    CompletedProjects: $CompletedProjects,
    TotalTasks: $TotalTasks,
    PendingTasks: $PendingTasks,
    CompletedTasks: $CompletedTasks,
    LinkedTasks: $LinkedTasks,
    IndividualTasks: $IndividualTasks,
    IndividualPending: $IndividualPending,
    IndividualCompleted: $IndividualCompleted,
    TotalSubTasks: $TotalSubTasks,
    PendingSubTasks: $PendingSubTasks,
    CompletedSubTasks: $CompletedSubTasks,
    SlaBreachedTasks: $SlaBreachedTasks,
    SlaBreachedSubTasks: $SlaBreachedSubTasks,
    AtRiskTasks: $AtRiskTasks,
    SlaLateNote: $SlaLateNote,
    OpenedToday: $OpenedToday,
    ClosedToday: $ClosedToday,
    TotalUsers: $TotalUsers,
    SignedInToday: $SignedInToday,
    UserTableHtml: $UserTableHtml,
    PendingDetailHtml: $PendingDetailHtml,
    ReportBody: $ReportBody
  }' > "${VARS_JSON}"

report_template_render "${OUTPUT_FILE}" "${VARS_JSON}" "${TEMPLATE_SRC}" \
  || stop "Failed to render PM report template."

cp "${OUTPUT_FILE}" "${LATEST_FILE}"

jq -n \
  --arg generated_at "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" \
  --arg output_file "${OUTPUT_FILE}" \
  --argjson summary "${PM_SUMMARY_JSON}" \
  --argjson user_count "$(jq 'length' <<< "${PM_USERS_JSON}")" '
{
  action: "RENDER_PM_HTML_REPORT",
  generated_at: $generated_at,
  output_file: $output_file,
  mutation_performed: false,
  summary: $summary,
  active_users_in_table: $user_count
}
' > "${AUDIT_FILE}"

log "PM report rendered successfully"
printf '\nOutput file:\n%s\n' "${OUTPUT_FILE}"
printf '\nLatest (stable path):\n%s\n' "${LATEST_FILE}"
printf '\nAudit record:\n%s\n' "${AUDIT_FILE}"
