#!/usr/bin/env bash
set -Eeuo pipefail

REPO_ROOT="${REPO_ROOT_OVERRIDE:-/app}"
TEMPLATES_DIR="${REPO_ROOT}/templates/generated"
AUDIT_DIR="${REPO_ROOT}/data/audit/runbook-23"

# shellcheck source=/dev/null
source "${REPO_ROOT}/ops/runbooks/report-template-lib.sh"

PGDATABASE="${PGDATABASE:-engagement_reporting}"
PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-}"

REPORT_SLUG="${REPORT_SLUG:-process}"
TIMESTAMP="$(date -u +'%Y%m%dT%H%M%SZ')"
OUTPUT_FILE="${TEMPLATES_DIR}/${REPORT_SLUG}-report-${TIMESTAMP}.html"
LATEST_FILE="${TEMPLATES_DIR}/${REPORT_SLUG}-report-latest.html"
AUDIT_FILE="${AUDIT_DIR}/runbook-23-${TIMESTAMP}.json"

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

APPLICATION_ID="${APPLICATION_ID:?APPLICATION_ID is required}"
PROCESS_ID="${PROCESS_ID:?PROCESS_ID is required}"
PM_APP_ID="${APPLICATION_ID}"
PM_PROCESS_ID="${PROCESS_ID}"

# Expense splits RIL_RMC onto its own template. Other generic process renders
# keep every record. Common Expense excludes entity code RIL_RMC.
ENTITY_CODE_MODE="off"
if [[ "${APPLICATION_ID}" == "EMS_001_A00" ]]; then
  ENTITY_CODE_MODE="exclude"
  case "$(printf '%s' "${ENTITY_FILTER:-}" | tr '[:upper:]' '[:lower:]')" in
    ril_rmc) ENTITY_CODE_MODE="ril_rmc" ;;
  esac
fi
ENTITY_CODE_SQL="$(report_entity_code_predicate i "${ENTITY_CODE_MODE}")"

log() { printf '\n[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
stop() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

command -v jq >/dev/null 2>&1 || stop "jq is not installed."
command -v psql >/dev/null 2>&1 || stop "psql is not installed."

mkdir -p "${TEMPLATES_DIR}" "${AUDIT_DIR}"

if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  log "RIL_RMC Expense fast path — seed template + snapshot counts (no process-wide SQL)"
  export PGOPTIONS="-c statement_timeout=180000"
  PM_SUMMARY_JSON="$(psql "${PG_CONN_STRING}" -t -A -c "
    WITH $(report_latest_snapshot_cte "'${PM_APP_ID}'" "'${PM_PROCESS_ID}'")
    SELECT json_build_object(
      'total_tasks', count(*),
      'pending_tasks', count(*) FILTER (WHERE i.process_status = 'InProgress'),
      'completed_tasks', count(*) FILTER (WHERE i.process_status = 'Completed'),
      'opened_today', 0,
      'closed_today', 0,
      'sla_breached', count(*) FILTER (
        WHERE i.process_status = 'InProgress'
          AND COALESCE(
            $(report_kf_ts_sql "i.source_payload->'Deadline'"),
            $(report_kf_ts_sql "i.source_payload->'ExpectedAt'"),
            $(report_kf_ts_sql "i.source_payload->'Expected_At'")
          ) < now()
      )
    )
    FROM engagement_reporting.item i, latest l
    WHERE i.snapshot_run_id = l.snapshot_run_id
      AND i.process_id = '${PM_PROCESS_ID}'
      AND (${ENTITY_CODE_SQL});
  " | tr -d '\r')"
  if ! jq -e . >/dev/null 2>&1 <<< "${PM_SUMMARY_JSON:-}"; then
    stop "RIL_RMC Expense snapshot summary failed — not sending a zeroed report."
  fi
  if [[ "$(jq -r '.total_tasks // 0' <<< "${PM_SUMMARY_JSON}")" == "0" ]]; then
    log "WARNING: RIL_RMC Expense snapshot summary is 0 claims — check entity filter before send"
  fi
  PM_TOTAL="$(jq -r '.total_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
  PM_PENDING="$(jq -r '.pending_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
  PM_COMPLETED="$(jq -r '.completed_tasks // 0' <<< "${PM_SUMMARY_JSON}")"
  [[ "${PM_TOTAL}" =~ ^[0-9]+$ ]] || PM_TOTAL=0
  [[ "${PM_PENDING}" =~ ^[0-9]+$ ]] || PM_PENDING=0
  [[ "${PM_COMPLETED}" =~ ^[0-9]+$ ]] || PM_COMPLETED=0
export PGOPTIONS="-c statement_timeout=180000"
  TODAY_IST="$(TZ='Asia/Kolkata' date +'%Y-%m-%d')"
  log "Building Users section from the RIL_RMC snapshot (name, raised by, sign-in, pending step, pending with, days, completed)"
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
      ON i.instance_id = ia.instance_id AND i.snapshot_at = ia.snapshot_at
    WHERE ia.process_id = '${PM_PROCESS_ID}'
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
          NULLIF(i.source_payload->'_modified_by'->>'_id', ''),
          NULLIF(i.source_payload->'_created_by'->>'_id', '')
        ) AS assignee_id
      FROM engagement_reporting.item i
      LEFT JOIN engagement_reporting.item_assignment ia
        ON ia.instance_id = i.instance_id
       AND ia.snapshot_at = i.snapshot_at
       AND ia.principal_type = 'USER'
       AND ia.snapshot_run_id = i.snapshot_run_id
      WHERE i.process_id = '${PM_PROCESS_ID}'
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
    GENERATED_AT_DISPLAY="$(TZ='Asia/Kolkata' date +'%Y-%m-%d %H:%M IST')"
  TEMPLATE_SRC="$(mktemp)"
  VARS_JSON="$(mktemp)"
  trap 'rm -f "${TEMPLATE_SRC}" "${VARS_JSON}"' EXIT
  RIL_SEED="$(report_template_repo_root)/db/seeds/expense-ril-rmc-template.html"
  [[ -f "${RIL_SEED}" ]] || stop "Missing ${RIL_SEED}"
  cp "${RIL_SEED}" "${TEMPLATE_SRC}"
  PM_SLA_BREACHED="$(jq -r '.sla_breached // 0' <<< "${PM_SUMMARY_JSON}")"
  [[ "${PM_SLA_BREACHED}" =~ ^[0-9]+$ ]] || PM_SLA_BREACHED=0
  PM_SLA_BREACHED="$(report_overlay_stored_deadline_sla "${PM_SLA_BREACHED}")"
  PM_OPENED_TODAY="0"
  PM_CLOSED_TODAY="0"
  if report_is_scheduled_send && ! report_scheduled_stored_mode; then
    stop "Stored Expense records not ready — refusing to send Opened/Closed Today as 0"
  fi
  if report_scheduled_stored_mode && report_live_today_kpis "${PROCESS_ID:-${PM_PROCESS_ID}}" "${APPLICATION_ID:-${PM_APP_ID}}" "${ENTITY_FILTER:-}"; then
    PM_OPENED_TODAY="${REPORT_LIVE_OPENED_TODAY:-0}"
    PM_CLOSED_TODAY="${REPORT_LIVE_CLOSED_TODAY:-0}"
    PM_TOTAL="$(report_prefer_live_today "${PM_TOTAL}" "${REPORT_LIVE_TOTAL_TICKETS}")"
    PM_PENDING="$(report_prefer_live_today "${PM_PENDING}" "${REPORT_LIVE_OPEN_TICKETS}")"
    PM_COMPLETED="$(report_prefer_live_today "${PM_COMPLETED}" "${REPORT_LIVE_CLOSED_TICKETS}")"
  fi
  jq -n \
    --arg ReportTitle "RMC - Expense Management - Report" \
    --arg ReportDate "${GENERATED_AT_DISPLAY}" \
    --arg TotalTasks "${PM_TOTAL}" \
    --arg PendingTasks "${PM_PENDING}" \
    --arg CompletedTasks "${PM_COMPLETED}" \
    --arg OpenedToday "${PM_OPENED_TODAY}" \
    --arg ClosedToday "${PM_CLOSED_TODAY}" \
    --arg SlaBreachedTotal "${PM_SLA_BREACHED:-0}" \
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
      TotalTasks:$TotalTasks, PendingTasks:$PendingTasks, CompletedTasks:$CompletedTasks,
      TotalClaims:$TotalTasks, PendingClaims:$PendingTasks, ClosedClaims:$CompletedTasks,
      SlaBreachedTotal:$SlaBreachedTotal,
      OpenedToday:$OpenedToday, ClosedToday:$ClosedToday, TotalUsers:$TotalUsers, SignedInToday:$SignedInToday,
      UserTableHtml:$UserTableHtml, PendingDetailHtml:$PendingDetailHtml, ReportBody:$ReportBody
    }' > "${VARS_JSON}"
  report_template_render "${OUTPUT_FILE}" "${VARS_JSON}" "${TEMPLATE_SRC}" \
    || stop "Failed to render RIL_RMC Expense template."
  cp "${OUTPUT_FILE}" "${LATEST_FILE}"
  printf '{"action":"RENDER_PROCESS_HTML_REPORT","mode":"ril_rmc_fast","summary":%s}\n' "${PM_SUMMARY_JSON}" > "${AUDIT_FILE}"
  log "expense report rendered successfully (RIL_RMC fast path)"
  printf '\nOutput file:\n%s\n' "${OUTPUT_FILE}"
  printf '\nLatest (stable path):\n%s\n' "${LATEST_FILE}"
  exit 0
fi

apply_template_branding_from_pg
if report_is_scheduled_send; then
  log "Scheduled process send — last-sign-in from stored cache (no Kissflow refresh)"
else
  if [[ -n "${SCHEDULE_ID:-}" && "${TEST_SEND:-false}" != "true" ]]; then
    log "Scheduled Expense — last-sign-in refresh capped so the send finishes"
  fi
  refresh_user_last_sign_ins_for_process "${APPLICATION_ID}" "${PROCESS_ID}"
fi

log "Querying process summary for ${APPLICATION_ID} / ${PROCESS_ID}"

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
    (${REPORT_ITEM_COMPLETED_AT_SQL}) AS completed_at,
    -- Expense dashboard SLA: Kissflow Deadline (open + past due).
    COALESCE(
      $(report_kf_ts_sql "source_payload->'Deadline'"),
      $(report_kf_ts_sql "source_payload->'ExpectedAt'"),
      $(report_kf_ts_sql "source_payload->'Expected_At'")
    ) AS deadline_at
  FROM engagement_reporting.item i, latest l
  WHERE i.snapshot_run_id = l.snapshot_run_id
    AND i.process_id = '${PM_PROCESS_ID}'
    AND (${ENTITY_CODE_SQL})
),
latest_users AS (
  SELECT snapshot_run_id
  FROM engagement_reporting.\"user\"
  WHERE environment = 'production'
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
  'sla_breached', (
    SELECT count(*) FROM tasks
    WHERE process_status = 'InProgress'
      AND deadline_at IS NOT NULL
      AND deadline_at < now()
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

log "Querying per-user breakdown for ${APPLICATION_ID}"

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
      ON i.instance_id = ia.instance_id AND i.snapshot_at = ia.snapshot_at
    WHERE ia.process_id = '${PM_PROCESS_ID}'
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
          NULLIF(i.source_payload->'_modified_by'->>'_id', ''),
          NULLIF(i.source_payload->'_created_by'->>'_id', '')
        ) AS assignee_id
      FROM engagement_reporting.item i
      LEFT JOIN engagement_reporting.item_assignment ia
        ON ia.instance_id = i.instance_id
       AND ia.snapshot_at = i.snapshot_at
       AND ia.principal_type = 'USER'
       AND ia.snapshot_run_id = i.snapshot_run_id
      WHERE i.process_id = '${PM_PROCESS_ID}'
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

[[ -n "${PM_SUMMARY_JSON}" ]] || stop "Failed to retrieve process summary."
[[ -n "${PM_USERS_JSON}" ]] || stop "Failed to retrieve process user breakdown."
PM_USERS_JSON="$(report_overlay_stored_signins "${PM_USERS_JSON}")"

log "Rendering process HTML report (${REPORT_SLUG})"

TODAY_IST="$(TZ='Asia/Kolkata' date +'%Y-%m-%d')"
PM_ROWS_HTML="$(jq -r --arg today "${TODAY_IST}" '
  def is_kissflow_id:
    type == "string" and test("^[Uu][Ss][A-Za-z0-9_-]{6,}$");
  def signed_today: ((.value.last_sign_in // "") | tostring | startswith($today));
  def row_bg: if signed_today then "#dcfce7" elif (.key % 2 == 0) then "#faf9f7" else "#ffffff" end;
  def signin_style: if signed_today then "padding:12px 14px; border-bottom:1px solid #bbf7d0; color:#166534 !important; font-weight:bold;" else "padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" end;
  [ .[]
    | select((.user_name // "") | tostring | length > 0)
    | select((.user_name | is_kissflow_id | not))
  ] as $rows
  | if ($rows | length) == 0 then
    "<tr style=\"background-color:#ffffff;\" bgcolor=\"#ffffff\"><td colspan=\"4\" style=\"padding:16px 14px; border-bottom:1px solid #ececea; color:#64748b !important; text-align:center;\">No users with pending or completed items in this snapshot.</td></tr>"
  else
    $rows | to_entries | map(
      "<tr style=\"background-color:" + row_bg + ";\" bgcolor=\"" + row_bg + "\">" +
      "<td style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;\">" + (.value.user_name // "Unknown") + "</td>" +
      "<td style=\"" + signin_style + "\">" + ((.value.last_sign_in // "") | if . == "" or . == "Never" then "-" else . end) + "</td>" +
      "<td style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;\" align=\"center\"><b>" + (.value.pending_count | tostring) + "</b></td>" +
      "<td style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;\" align=\"center\">" + (.value.completed_count | tostring) + "</td>" +
      "</tr>"
    ) | join("")
  end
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
PM_SLA_BREACHED="$(jq -r '.sla_breached // 0' <<< "${PM_SUMMARY_JSON}")"
PM_SLA_BREACHED="$(report_overlay_stored_deadline_sla "${PM_SLA_BREACHED}")"
if report_live_today_kpis "${PROCESS_ID:-${PM_PROCESS_ID}}" "${APPLICATION_ID:-${PM_APP_ID}}" "${ENTITY_FILTER:-}"; then
  log "Live Kissflow ticket KPIs: total=${REPORT_LIVE_TOTAL_TICKETS:-?} open=${REPORT_LIVE_OPEN_TICKETS:-?} closed=${REPORT_LIVE_CLOSED_TICKETS:-?} opened_today=${REPORT_LIVE_OPENED_TODAY:-?}"
  PM_OPENED_TODAY="$(report_prefer_live_today "${PM_OPENED_TODAY}" "${REPORT_LIVE_OPENED_TODAY}")"
  PM_TOTAL="$(report_prefer_live_today "${PM_TOTAL}" "${REPORT_LIVE_TOTAL_TICKETS}")"
  PM_PENDING="$(report_prefer_live_today "${PM_PENDING}" "${REPORT_LIVE_OPEN_TICKETS}")"
  PM_COMPLETED="$(report_prefer_live_today "${PM_COMPLETED}" "${REPORT_LIVE_CLOSED_TICKETS}")"
  if [[ -n "${REPORT_LIVE_CLOSED_TODAY}" && "${REPORT_LIVE_CLOSED_TODAY}" =~ ^[0-9]+$ && "${REPORT_LIVE_CLOSED_TODAY}" -ge "${PM_CLOSED_TODAY}" ]]; then
    PM_CLOSED_TODAY="${REPORT_LIVE_CLOSED_TODAY}"
  fi
fi
PM_TOTAL_USERS="$(jq -r '.total' <<< "${PM_MIS_COUNTS}")"
PM_SIGNED_IN_TODAY="$(jq -r '.signed_in_today' <<< "${PM_MIS_COUNTS}")"

GENERATED_AT_DISPLAY="$(TZ='Asia/Kolkata' date +'%Y-%m-%d %H:%M IST')"

log "Rendering HTML from published template (PostgreSQL or seed fallback)"

TEMPLATE_SRC="$(mktemp)"
VARS_JSON="$(mktemp)"
trap 'rm -f "${TEMPLATE_SRC}" "${VARS_JSON}"' EXIT

report_template_load_html "${TEMPLATE_SRC}" || stop "Failed to load report template HTML."
PENDING_DETAIL_HTML=""
if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  RIL_SEED="$(report_template_repo_root)/db/seeds/expense-ril-rmc-template.html"
  if [[ -f "${RIL_SEED}" ]]; then
    log "RIL_RMC Expense schedule — using entity template ${RIL_SEED}"
    cp "${RIL_SEED}" "${TEMPLATE_SRC}"
  fi
fi
report_template_emphasize_users_kpi "${TEMPLATE_SRC}"

REPORT_TITLE="${TEMPLATE_NAME:-}"
if [[ -z "${REPORT_TITLE}" ]]; then
  REPORT_TITLE="${SUBJECT:-Scheduled Report}"
fi
REPORT_BODY="${REPORT_BODY:-Live Kissflow process data for this application.}"
ENTITY_CODE_LABEL=""
ENTITY_NAME_LABEL=""
ENTITY_SCOPE_LABEL=""
if [[ "${ENTITY_CODE_MODE}" == "ril_rmc" ]]; then
  REPORT_TITLE="RMC - Expense Management - Report"
  ENTITY_CODE_LABEL=""
  ENTITY_NAME_LABEL=""
  ENTITY_SCOPE_LABEL=""
  REPORT_BODY=""
fi

jq -n \
  --arg ReportTitle "${REPORT_TITLE}" \
  --arg ReportDate "${GENERATED_AT_DISPLAY}" \
  --arg EntityCode "${ENTITY_CODE_LABEL}" \
  --arg EntityName "${ENTITY_NAME_LABEL}" \
  --arg EntityScope "${ENTITY_SCOPE_LABEL}" \
  --arg TotalTasks "${PM_TOTAL}" \
  --arg PendingTasks "${PM_PENDING}" \
  --arg CompletedTasks "${PM_COMPLETED}" \
  --arg OpenedToday "${PM_OPENED_TODAY}" \
  --arg ClosedToday "${PM_CLOSED_TODAY}" \
  --arg TotalUsers "${PM_TOTAL_USERS}" \
  --arg SignedInToday "${PM_SIGNED_IN_TODAY}" \
  --arg SlaBreachedTotal "${PM_SLA_BREACHED:-0}" \
  --arg UserTableHtml "${PM_ROWS_HTML}" \
  --arg PendingDetailHtml "${PENDING_DETAIL_HTML}" \
  --arg ReportBody "${REPORT_BODY}" \
  '{
    ReportTitle: $ReportTitle,
    ReportDate: $ReportDate,
    EntityCode: $EntityCode,
    EntityName: $EntityName,
    EntityScope: $EntityScope,
    TotalTasks: $TotalTasks,
    PendingTasks: $PendingTasks,
    CompletedTasks: $CompletedTasks,
    TotalClaims: $TotalTasks,
    PendingClaims: $PendingTasks,
    ClosedClaims: $CompletedTasks,
    SlaBreachedTotal: $SlaBreachedTotal,
    TotalLeads: $TotalTasks,
    OpenLeads: $PendingTasks,
    ClosedLeads: $CompletedTasks,
    TotalRequests: $TotalTasks,
    PendingRequests: $PendingTasks,
    CompletedRequests: $CompletedTasks,
    OpenRequests: $PendingTasks,
    ClosedRequests: $CompletedTasks,
    OpenedToday: $OpenedToday,
    ClosedToday: $ClosedToday,
    TotalUsers: $TotalUsers,
    SignedInToday: $SignedInToday,
    UserTableHtml: $UserTableHtml,
    LeadTableHtml: $UserTableHtml,
    PendingDetailHtml: $PendingDetailHtml,
    ReportBody: $ReportBody
  }' > "${VARS_JSON}"

report_template_render "${OUTPUT_FILE}" "${VARS_JSON}" "${TEMPLATE_SRC}" \
  || stop "Failed to render process report template."

cp "${OUTPUT_FILE}" "${LATEST_FILE}"

jq -n \
  --arg generated_at "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" \
  --arg output_file "${OUTPUT_FILE}" \
  --argjson summary "${PM_SUMMARY_JSON}" \
  --argjson user_count "$(jq 'length' <<< "${PM_USERS_JSON}")" '
{
  action: "RENDER_PROCESS_HTML_REPORT",
  generated_at: $generated_at,
  output_file: $output_file,
  mutation_performed: false,
  summary: $summary,
  active_users_in_table: $user_count
}
' > "${AUDIT_FILE}"

log "${REPORT_SLUG} report rendered successfully"
printf '\nOutput file:\n%s\n' "${OUTPUT_FILE}"
printf '\nLatest (stable path):\n%s\n' "${LATEST_FILE}"
printf '\nAudit record:\n%s\n' "${AUDIT_FILE}"
