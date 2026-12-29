#!/usr/bin/env bash
set -Eeuo pipefail

REPO_ROOT="${REPO_ROOT_OVERRIDE:-/app}"
TEMPLATES_DIR="${REPO_ROOT}/templates/generated"
AUDIT_DIR="${REPO_ROOT}/data/audit/runbook-06"

# shellcheck source=/dev/null
source "${REPO_ROOT}/ops/runbooks/report-template-lib.sh"

PGDATABASE="${PGDATABASE:-engagement_reporting}"
PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-}"

PG_CONN_STRING="host=${PGHOST:-localhost} port=${PGPORT:-5432} dbname=${PGDATABASE} user=${PGUSER}"

TIMESTAMP="$(date -u +'%Y%m%dT%H%M%SZ')"
OUTPUT_FILE="${TEMPLATES_DIR}/report-${TIMESTAMP}.html"
LATEST_FILE="${TEMPLATES_DIR}/report-latest.html"
AUDIT_FILE="${AUDIT_DIR}/runbook-06-${TIMESTAMP}.json"

LOGO_URL="https://storage.googleapis.com/aasik-refex-report-assets/refexone-logo.png"
DIVIDER_GIF_URL="https://storage.googleapis.com/aasik-refex-report-assets/refex-shimmer-divider-green.gif"
REFEXONE_LOGO_URL="${LOGO_URL}"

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

ITSM_APP_ID="${ITSM_APP_ID:-IT_Service_Management_A00}"
ITSM_PROCESS_ID="${ITSM_PROCESS_ID:-${PROCESS_ID:-Live_IT_Service_Request_A00}}"
APPLICATION_ID="${APPLICATION_ID:-${ITSM_APP_ID}}"

# Entity scope for ticket metrics.
# Empty / "all" / "*" = every ticket on this process.
# Live_IT_Service_Request_A00 always counts the whole process (no Entity=Refex).
if [[ "${ITSM_PROCESS_ID}" == "Live_IT_Service_Request_A00" ]]; then
  ENTITY_FILTER=""
elif [[ -z "${ENTITY_FILTER+x}" ]]; then
  ENTITY_FILTER=""
fi
if [[ "${ENTITY_FILTER}" == "all" || "${ENTITY_FILTER}" == "*" ]]; then
  ENTITY_FILTER=""
fi
ENTITY_FILTER_SQL="$(printf '%s' "${ENTITY_FILTER}" | sed "s/'/''/g")"
# Tokenize filter for Extrovis-family entities (Kavis / Modepro / Extrovis aliases).
ENTITY_FILTER_TOKEN="$(printf '%s' "${ENTITY_FILTER}" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')"
case "${ENTITY_FILTER_TOKEN}" in
  *kavis*) ENTITY_MATCH_TOKEN='kavis' ;;
  *modepro*) ENTITY_MATCH_TOKEN='modepro' ;;
  *extrovis*) ENTITY_MATCH_TOKEN='extrovis' ;;
  *pharmapack*|pharma*pack*) ENTITY_MATCH_TOKEN='pharma' ;;
  *) ENTITY_MATCH_TOKEN="${ENTITY_FILTER_TOKEN}" ;;
esac
ENTITY_MATCH_TOKEN_SQL="$(printf '%s' "${ENTITY_MATCH_TOKEN}" | sed "s/'/''/g")"
# MIS / TotalUsers: Extrovis-family entity schedules keep only that company's email domain.
# Extrovis → @extrovis.com · ModePro → @modepro.com · KavisPharma → @kavispharma.com
ENTITY_EMAIL_DOMAIN=""
if [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]]; then
  case "${ENTITY_MATCH_TOKEN}" in
    extrovis) ENTITY_EMAIL_DOMAIN='extrovis.com' ;;
    kavis) ENTITY_EMAIL_DOMAIN='kavispharma.com' ;;
    modepro) ENTITY_EMAIL_DOMAIN='modepro.com' ;;
  esac
fi
ENTITY_EMAIL_DOMAIN_SQL="$(printf '%s' "${ENTITY_EMAIL_DOMAIN}" | sed "s/'/''/g")"
# Prefer Kissflow Entity labels in footers / logs when filter is an alias.
case "${ENTITY_MATCH_TOKEN}" in
  kavis) ENTITY_FILTER_DISPLAY='KavisPharma' ;;
  modepro) ENTITY_FILTER_DISPLAY='ModePro' ;;
  extrovis) ENTITY_FILTER_DISPLAY='Extrovis' ;;
  *) ENTITY_FILTER_DISPLAY="${ENTITY_FILTER}" ;;
esac
# Resolved user email (profile column + Kissflow payload).
USER_EMAIL_LC_EXPR="lower(trim(coalesce(
  nullif(trim(u.email), ''),
  nullif(trim(u.source_payload->>'Email'), ''),
  nullif(trim(u.source_payload->>'email'), ''),
  nullif(trim(a.user_email), ''),
  ''
)))"
# empty domain = no filter; otherwise require exact domain after @
USER_EMAIL_DOMAIN_SCOPE_SQL="(
  '${ENTITY_EMAIL_DOMAIN_SQL}' = ''
  OR split_part(${USER_EMAIL_LC_EXPR}, '@', 2) = '${ENTITY_EMAIL_DOMAIN_SQL}'
)"
# For summary app_members (no activity alias): profile email only.
MEMBER_EMAIL_LC_EXPR="lower(trim(coalesce(
  nullif(trim(u.email), ''),
  nullif(trim(u.source_payload->>'Email'), ''),
  nullif(trim(u.source_payload->>'email'), ''),
  ''
)))"
MEMBER_EMAIL_DOMAIN_SCOPE_SQL="(
  '${ENTITY_EMAIL_DOMAIN_SQL}' = ''
  OR split_part(${MEMBER_EMAIL_LC_EXPR}, '@', 2) = '${ENTITY_EMAIL_DOMAIN_SQL}'
)"
# Normalize Entity text for contains-match (aasik normalizeEntityKey style).
ENTITY_TOKEN_EXPR_I="regexp_replace(lower(trim(coalesce(i.entity, ''))), '[^a-z0-9]', '', 'g')"
ENTITY_PAYLOAD_TOKEN_EXPR_I="regexp_replace(lower(trim(coalesce(
  CASE WHEN jsonb_typeof(i.source_payload->'Entity') = 'object'
    THEN coalesce(i.source_payload->'Entity'->>'Name', i.source_payload->'Entity'->>'Value', i.source_payload->'Entity'->>'v', '')
    ELSE coalesce(i.source_payload->>'Entity', '')
  END, ''))), '[^a-z0-9]', '', 'g')"
ENTITY_TOKEN_EXPR_BARE="regexp_replace(lower(trim(coalesce(entity, ''))), '[^a-z0-9]', '', 'g')"
ENTITY_PAYLOAD_TOKEN_EXPR_BARE="regexp_replace(lower(trim(coalesce(
  CASE WHEN jsonb_typeof(source_payload->'Entity') = 'object'
    THEN coalesce(source_payload->'Entity'->>'Name', source_payload->'Entity'->>'Value', source_payload->'Entity'->>'v', '')
    ELSE coalesce(source_payload->>'Entity', '')
  END, ''))), '[^a-z0-9]', '', 'g')"
# Refex scope: match Entity=Refex OR blank/null Entity (Kissflow often leaves Entity empty).
# Extrovis / Kavis / Modepro: token contains match so "Kavis Pharma" matches Kavispharma.
ENTITY_SCOPE_SQL="(
  '${ENTITY_FILTER_SQL}' = ''
  OR (
    '${ENTITY_MATCH_TOKEN_SQL}' <> ''
    AND '${ENTITY_MATCH_TOKEN_SQL}' <> 'refex'
    AND (
      ${ENTITY_TOKEN_EXPR_I} LIKE '%${ENTITY_MATCH_TOKEN_SQL}%'
      OR ${ENTITY_PAYLOAD_TOKEN_EXPR_I} LIKE '%${ENTITY_MATCH_TOKEN_SQL}%'
    )
  )
  OR lower(trim(coalesce(i.entity, ''))) = lower(trim('${ENTITY_FILTER_SQL}'))
  OR (
    '${ENTITY_FILTER_SQL}' <> ''
    AND lower(trim('${ENTITY_FILTER_SQL}')) = 'refex'
    AND coalesce(nullif(trim(i.entity), ''), '') = ''
    AND (
      i.source_payload->'Entity' IS NULL
      OR i.source_payload->>'Entity' IS NULL
      OR nullif(trim(coalesce(
           CASE WHEN jsonb_typeof(i.source_payload->'Entity') = 'object'
             THEN coalesce(i.source_payload->'Entity'->>'Name', i.source_payload->'Entity'->>'Value', i.source_payload->'Entity'->>'v', '')
             ELSE coalesce(i.source_payload->>'Entity', '')
           END,
           ''
         )), '') IS NULL
    )
  )
  OR (
    jsonb_typeof(i.source_payload->'Entity') = 'object'
    AND lower(trim(coalesce(
      i.source_payload->'Entity'->>'Name',
      i.source_payload->'Entity'->>'Value',
      i.source_payload->'Entity'->>'v',
      ''
    ))) = lower(trim('${ENTITY_FILTER_SQL}'))
  )
  OR (
    jsonb_typeof(i.source_payload->'Entity') = 'string'
    AND lower(trim(coalesce(i.source_payload->>'Entity', ''))) = lower(trim('${ENTITY_FILTER_SQL}'))
  )
)"
ENTITY_SCOPE_SQL_BARE="(
  '${ENTITY_FILTER_SQL}' = ''
  OR (
    '${ENTITY_MATCH_TOKEN_SQL}' <> ''
    AND '${ENTITY_MATCH_TOKEN_SQL}' <> 'refex'
    AND (
      ${ENTITY_TOKEN_EXPR_BARE} LIKE '%${ENTITY_MATCH_TOKEN_SQL}%'
      OR ${ENTITY_PAYLOAD_TOKEN_EXPR_BARE} LIKE '%${ENTITY_MATCH_TOKEN_SQL}%'
    )
  )
  OR lower(trim(coalesce(entity, ''))) = lower(trim('${ENTITY_FILTER_SQL}'))
  OR (
    '${ENTITY_FILTER_SQL}' <> ''
    AND lower(trim('${ENTITY_FILTER_SQL}')) = 'refex'
    AND coalesce(nullif(trim(entity), ''), '') = ''
    AND (
      source_payload->'Entity' IS NULL
      OR source_payload->>'Entity' IS NULL
      OR nullif(trim(coalesce(
           CASE WHEN jsonb_typeof(source_payload->'Entity') = 'object'
             THEN coalesce(source_payload->'Entity'->>'Name', source_payload->'Entity'->>'Value', source_payload->'Entity'->>'v', '')
             ELSE coalesce(source_payload->>'Entity', '')
           END,
           ''
         )), '') IS NULL
    )
  )
  OR (
    jsonb_typeof(source_payload->'Entity') = 'object'
    AND lower(trim(coalesce(
      source_payload->'Entity'->>'Name',
      source_payload->'Entity'->>'Value',
      source_payload->'Entity'->>'v',
      ''
    ))) = lower(trim('${ENTITY_FILTER_SQL}'))
  )
  OR (
    jsonb_typeof(source_payload->'Entity') = 'string'
    AND lower(trim(coalesce(source_payload->>'Entity', ''))) = lower(trim('${ENTITY_FILTER_SQL}'))
  )
)"

# Total Users = members of this process's Kissflow app roles only
# (Refex roles on the Refex report, Extrovis roles on the Extrovis report).
# Never fall back to the account-wide user directory.
if [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]]; then
  ROLE_NAME_SCOPE_SQL="(
    lower(coalesce(p.principal_name, p.principal_id, '')) LIKE '%extrovis%'
  )"
else
  ROLE_NAME_SCOPE_SQL="(
    lower(coalesce(p.principal_name, p.principal_id, '')) LIKE '%refex%'
    AND lower(coalesce(p.principal_name, p.principal_id, '')) NOT LIKE '%extrovis%'
  )"
fi

log() { printf '\n[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
stop() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

command -v jq >/dev/null 2>&1 || stop "jq is not installed."
command -v psql >/dev/null 2>&1 || stop "psql is not installed."

mkdir -p "${TEMPLATES_DIR}" "${AUDIT_DIR}"

apply_template_branding_from_pg
# Extrovis-process entity emails (Extrovis / Kavis / Modepro) omit User Sign-in Overview.
# Kissflow per-user last-sign-in refresh was hanging and 500'ing those schedules before send.
if [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]]; then
  log "Skip last-sign-in refresh for Extrovis-process report (no sign-in overview)"
  # Cap PG so Extrovis role/user scans cannot block Modepro/Kavis/Extrovis email sends.
  export ITSM_PGOPTIONS="-c statement_timeout=60000"
elif report_is_scheduled_send; then
  log "Scheduled ITSM send — last-sign-in from stored cache (no Kissflow refresh)"
  export ITSM_PGOPTIONS=""
else
  refresh_user_last_sign_ins_for_process "${ITSM_APP_ID}" "${ITSM_PROCESS_ID}"
  export ITSM_PGOPTIONS=""
fi

if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
  log "Entity report ${ENTITY_FILTER}: ticket KPIs from live Kissflow (snapshot summary SQL skipped)"
elif [[ -n "${ENTITY_FILTER}" ]]; then
  log "Querying summary metrics (process=${ITSM_PROCESS_ID}, entity=${ENTITY_FILTER})"
else
  log "Querying summary metrics (process=${ITSM_PROCESS_ID}, all entities on this process)"
fi

# Entity email-domain schedules: skip principal_user role scans (they time out under 60s).
# Roster = Kissflow users whose email domain matches Extrovis / ModePro / KavisPharma.
if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
  SUMMARY_USER_MEMBERSHIP_SQL="
domain_users AS (
  SELECT DISTINCT u0.user_id
  FROM engagement_reporting.\"user\" u0
  WHERE u0.environment = 'production'
    AND split_part(lower(trim(coalesce(
          nullif(trim(u0.email), ''),
          nullif(trim(u0.source_payload->>'Email'), ''),
          nullif(trim(u0.source_payload->>'email'), ''),
          ''
        ))), '@', 2) = '${ENTITY_EMAIL_DOMAIN_SQL}'
),
app_members_scoped AS (
  SELECT user_id FROM domain_users
)"
else
  SUMMARY_USER_MEMBERSHIP_SQL="
latest_users AS (
  SELECT snapshot_run_id
  FROM engagement_reporting.\"user\"
  ORDER BY snapshot_at DESC
  LIMIT 1
),
process_roles AS (
  SELECT DISTINCT ia.principal_id AS role_id
  FROM engagement_reporting.item_assignment ia
  JOIN engagement_reporting.item i
    ON i.instance_id = ia.instance_id
   AND i.snapshot_at = ia.snapshot_at
   AND i.snapshot_run_id = ia.snapshot_run_id
  WHERE ia.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
    AND ia.principal_type = 'APP_ROLE'
    AND ${ENTITY_SCOPE_SQL}
),
named_role_members AS (
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  JOIN engagement_reporting.principal p
    ON p.environment = pu.environment
   AND p.application_id = pu.application_id
   AND p.principal_id = pu.principal_id
   AND p.principal_type = pu.principal_type
   AND p.is_current = true
  WHERE pu.application_id = '${ITSM_APP_ID}'
    AND pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
    AND pu.user_id IS NOT NULL
    AND trim(pu.user_id) <> ''
    AND ${ROLE_NAME_SCOPE_SQL}
),
process_role_members AS (
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  JOIN process_roles pr ON pr.role_id = pu.principal_id
  WHERE pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
    AND pu.user_id IS NOT NULL
    AND trim(pu.user_id) <> ''
),
app_members AS (
  SELECT user_id FROM named_role_members
  UNION
  SELECT user_id FROM process_role_members
),
app_members_scoped AS (
  SELECT user_id FROM app_members
)"
fi

# Extrovis / KavisPharma / ModePro: this snapshot summary was hitting the 60s cap and
# the email went out with every KPI at 0. Ticket numbers come from the live Kissflow
# All_tickets overlay below. Refex still uses this SQL.
if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
  log "Skip snapshot summary SQL for ${ENTITY_FILTER} (users @${ENTITY_EMAIL_DOMAIN}) — live Kissflow overlay fills ticket KPIs"
  SUMMARY_JSON='{"total_users":0,"signed_in_today":0,"never_logged_in":0,"opened_today":0,"closed_today":0,"open_tickets":0,"closed_tickets":0,"total_tickets":0,"sla_breached_open":0,"sla_breached_closed":0,"source_all":{"Email":0,"WhatsApp":0,"Mobile":0,"Web":0,"Other":0},"source_open":{"Email":0,"WhatsApp":0,"Mobile":0,"Web":0,"Other":0},"source_opened_today":{"Email":0,"WhatsApp":0,"Mobile":0,"Web":0,"Other":0}}'
else
SUMMARY_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH $(report_latest_snapshot_cte "'${ITSM_APP_ID}'" "'${ITSM_PROCESS_ID}'"),
sla AS (
  SELECT
    instance_id,
    process_status,
    lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) AS step_lc,
    (source_payload->'Closure_Time'->>'Closure_Time')::numeric AS sla_target_minutes,
    (${REPORT_ITEM_CREATED_AT_SQL}) AS created_at,
    (${REPORT_ITEM_COMPLETED_AT_SQL}) AS completed_at,
    -- Admin All Closed (aasik_ITSM isRefexServiceClosedTicket): NOT Rejected AND
    -- (reopen hold step OR Kissflow process Completed). Not Statu_1/Validation Closed. No Closed By.
    (
      NOT (
        lower(regexp_replace(coalesce(process_status, source_payload->>'_status', ''), '[\\s_-]+', '', 'g'))
          IN ('rejected', 'reject', 'declined')
        OR lower(regexp_replace(coalesce(source_payload->>'Statu_1', source_payload->>'Validation', ''), '[\\s_-]+', '', 'g'))
          IN ('rejected', 'reject', 'declined')
      )
      AND (
        process_status = 'Completed'
        OR lower(coalesce(process_status, '')) IN ('completed', 'complete')
        OR (
          process_status = 'InProgress'
          AND (
            lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%it tech reopen%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%reopen window%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%employee feedback%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%employee verification%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) = 'ticket reopen'
          )
          AND lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) NOT LIKE '%it agent pickup%'
          AND lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) NOT LIKE '%it agent solution%'
          AND lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) NOT LIKE '%dependency%'
        )
      )
    ) AS is_closed,
    -- Base Open: not Closed, not Rejected, not Cancelled (dashboard isRefexServiceOpenTicket).
    (
      NOT (
        lower(regexp_replace(coalesce(process_status, source_payload->>'_status', ''), '[\\s_-]+', '', 'g'))
          IN ('rejected', 'reject', 'declined')
        OR lower(regexp_replace(coalesce(source_payload->>'Statu_1', source_payload->>'Validation', ''), '[\\s_-]+', '', 'g'))
          IN ('rejected', 'reject', 'declined', 'cancelled', 'canceled')
      )
      AND NOT (
        process_status = 'Completed'
        OR lower(coalesce(process_status, '')) IN ('completed', 'complete')
        OR (
          process_status = 'InProgress'
          AND (
            lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%it tech reopen%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%reopen window%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%employee feedback%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) LIKE '%employee verification%'
            OR lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) = 'ticket reopen'
          )
          AND lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) NOT LIKE '%it agent pickup%'
          AND lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) NOT LIKE '%it agent solution%'
          AND lower(trim(coalesce(current_step, source_payload->>'_current_step', ''))) NOT LIKE '%dependency%'
        )
      )
    ) AS is_open,
    -- Kissflow Source (native name + report Column_* ids from aasik_ITSM profiles).
    lower(trim(coalesce(
      NULLIF(trim(source_payload->>'Source'), ''),
      NULLIF(trim(source_payload->'Source'->>'Name'), ''),
      NULLIF(trim(source_payload->'Source'->>'Value'), ''),
      NULLIF(trim(source_payload->'Source'->>'v'), ''),
      NULLIF(trim(source_payload->>'Ticket_Source'), ''),
      NULLIF(trim(source_payload->>'Channel'), ''),
      NULLIF(trim(source_payload->>'Raised_By'), ''),
      NULLIF(trim(source_payload->'Raised_By'->>'Name'), ''),
      NULLIF(trim(source_payload->>'Entity_Source'), ''),
      NULLIF(trim(source_payload->'Entity_Source'->>'Name'), ''),
      -- Refex process/report Source column
      NULLIF(trim(source_payload->>'Column_BDSZ_sAHys'), ''),
      NULLIF(trim(source_payload->'Column_BDSZ_sAHys'->>'Name'), ''),
      NULLIF(trim(source_payload->'Column_BDSZ_sAHys'->>'Value'), ''),
      NULLIF(trim(source_payload->'Column_BDSZ_sAHys'->>'v'), ''),
      -- Extrovis process/report Source column
      NULLIF(trim(source_payload->>'Column_hFjGV8lRrn'), ''),
      NULLIF(trim(source_payload->'Column_hFjGV8lRrn'->>'Name'), ''),
      NULLIF(trim(source_payload->'Column_hFjGV8lRrn'->>'Value'), ''),
      NULLIF(trim(source_payload->'Column_hFjGV8lRrn'->>'v'), ''),
      ''
    ))) AS source_raw
  FROM engagement_reporting.item i, latest l
  WHERE i.snapshot_run_id = l.snapshot_run_id AND ${ENTITY_SCOPE_SQL}
),
sla_sourced AS (
  SELECT
    *,
    CASE
      WHEN source_raw LIKE '%whats%' THEN 'WhatsApp'
      WHEN source_raw LIKE '%email%' OR source_raw LIKE '%e-mail%' OR source_raw LIKE '%e mail%' OR source_raw = 'mail' THEN 'Email'
      WHEN source_raw LIKE '%mobile%' OR source_raw LIKE '%android%' OR source_raw LIKE '%ios%'
        OR source_raw LIKE '%phone%' OR source_raw LIKE '%sms%' OR source_raw LIKE '%app%' THEN 'Mobile'
      WHEN source_raw LIKE '%web%' OR source_raw LIKE '%portal%' OR source_raw LIKE '%browser%'
        OR source_raw LIKE '%desktop%' OR source_raw LIKE '%kissflow%' THEN 'Web'
      ELSE 'Other'
    END AS source_channel
  FROM sla
),
${SUMMARY_USER_MEMBERSHIP_SQL}
SELECT json_build_object(
  'total_users', (SELECT count(*) FROM app_members_scoped),
  'signed_in_users', (
    SELECT count(*)
    FROM ${REPORT_BEST_USER_FROM_SQL}
    JOIN app_members_scoped am ON am.user_id = u.user_id
    WHERE COALESCE(u.ever_logged_in, false)
  ),
  'signed_in_today', (
    SELECT count(*)
    FROM ${REPORT_BEST_USER_FROM_SQL}
    JOIN app_members_scoped am ON am.user_id = u.user_id
    WHERE ${REPORT_USER_LAST_SIGN_IN_SQL} IS NOT NULL
      AND (${REPORT_USER_LAST_SIGN_IN_SQL} AT TIME ZONE 'Asia/Kolkata')::date
        = (now() AT TIME ZONE 'Asia/Kolkata')::date
  ),
  'never_logged_in', (
    SELECT count(*)
    FROM ${REPORT_BEST_USER_FROM_SQL}
    JOIN app_members_scoped am ON am.user_id = u.user_id
    WHERE NOT COALESCE(u.ever_logged_in, false)
  ),
  'opened_today', (SELECT count(*) FROM sla WHERE is_open AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date),
  'closed_today', (SELECT count(*) FROM sla WHERE is_closed AND completed_at IS NOT NULL AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date),
  'open_tickets', (SELECT count(*) FROM sla WHERE is_open),
  'closed_tickets', (SELECT count(*) FROM sla WHERE is_closed),
  'total_tickets', (SELECT count(*) FROM sla),
  'sla_breached_open', (SELECT count(*) FROM sla WHERE is_open AND sla_target_minutes IS NOT NULL AND EXTRACT(EPOCH FROM (now() - created_at)) / 60 > sla_target_minutes),
  'sla_breached_closed', (SELECT count(*) FROM sla WHERE is_closed AND sla_target_minutes IS NOT NULL AND completed_at IS NOT NULL AND EXTRACT(EPOCH FROM (completed_at - created_at)) / 60 > sla_target_minutes),
  'source_all', json_build_object(
    'Email', (SELECT count(*) FROM sla_sourced WHERE source_channel = 'Email'),
    'WhatsApp', (SELECT count(*) FROM sla_sourced WHERE source_channel = 'WhatsApp'),
    'Mobile', (SELECT count(*) FROM sla_sourced WHERE source_channel = 'Mobile'),
    'Web', (SELECT count(*) FROM sla_sourced WHERE source_channel = 'Web'),
    'Other', (SELECT count(*) FROM sla_sourced WHERE source_channel = 'Other')
  ),
  'source_open', json_build_object(
    'Email', (SELECT count(*) FROM sla_sourced WHERE is_open AND source_channel = 'Email'),
    'WhatsApp', (SELECT count(*) FROM sla_sourced WHERE is_open AND source_channel = 'WhatsApp'),
    'Mobile', (SELECT count(*) FROM sla_sourced WHERE is_open AND source_channel = 'Mobile'),
    'Web', (SELECT count(*) FROM sla_sourced WHERE is_open AND source_channel = 'Web'),
    'Other', (SELECT count(*) FROM sla_sourced WHERE is_open AND source_channel = 'Other')
  ),
  'source_opened_today', json_build_object(
    'Email', (SELECT count(*) FROM sla_sourced WHERE is_open AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND source_channel = 'Email'),
    'WhatsApp', (SELECT count(*) FROM sla_sourced WHERE is_open AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND source_channel = 'WhatsApp'),
    'Mobile', (SELECT count(*) FROM sla_sourced WHERE is_open AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND source_channel = 'Mobile'),
    'Web', (SELECT count(*) FROM sla_sourced WHERE is_open AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND source_channel = 'Web'),
    'Other', (SELECT count(*) FROM sla_sourced WHERE is_open AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND source_channel = 'Other')
  )
);
" | PGOPTIONS="${ITSM_PGOPTIONS:-}" psql "host=${PGHOST} port=${PGPORT} dbname=${PGDATABASE} user=${PGUSER}" 2>/dev/null | tr -d "\r" | grep -v "^Output format" || true)"
fi

# Extrovis-family: principal_user role scan can hang under load — fall back to zeros; live overlay fills KPIs.
if [[ -z "${SUMMARY_JSON}" || "${SUMMARY_JSON}" != \{* ]]; then
  log "WARNING: summary SQL empty/timeout — using zeros until live Kissflow overlay"
  SUMMARY_JSON='{"total_users":0,"signed_in_today":0,"never_logged_in":0,"opened_today":0,"closed_today":0,"open_tickets":0,"closed_tickets":0,"total_tickets":0,"sla_breached_open":0,"sla_breached_closed":0,"source_all":{"Email":0,"WhatsApp":0,"Mobile":0,"Web":0,"Other":0},"source_open":{"Email":0,"WhatsApp":0,"Mobile":0,"Web":0,"Other":0},"source_opened_today":{"Email":0,"WhatsApp":0,"Mobile":0,"Web":0,"Other":0}}'
fi

if [[ -n "${ENTITY_FILTER}" ]]; then
  log "Querying per-user breakdown (latest snapshot, entity=${ENTITY_FILTER})"
else
  log "Querying per-user breakdown (latest snapshot, all entities on process=${ITSM_PROCESS_ID})"
fi

# Build user rows from ticket activity first, then attach Kissflow user profile when present.
# Extrovis (and sparse snapshots) can have assignees/creators that are not in \"user\" yet —
# still show them so the table is not empty when tickets exist.
# Entity domain schedules: MIS = @domain users ∪ entity ticket people (domain-filtered in WHERE).
# Unscoped Extrovis process: full app-role roster ∪ ticket people (zeros allowed).
if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
  USER_TABLE_ROSTER_CTE=",
domain_users AS (
  SELECT DISTINCT u0.user_id
  FROM engagement_reporting.\"user\" u0
  WHERE u0.environment = 'production'
    AND split_part(lower(trim(coalesce(
          nullif(trim(u0.email), ''),
          nullif(trim(u0.source_payload->>'Email'), ''),
          nullif(trim(u0.source_payload->>'email'), ''),
          ''
        ))), '@', 2) = '${ENTITY_EMAIL_DOMAIN_SQL}'
),
user_roster AS (
  SELECT user_id FROM domain_users
  UNION
  SELECT user_id FROM activity
)"
  USER_TABLE_FROM_SQL="user_roster r
  LEFT JOIN activity a ON a.user_id = r.user_id
  LEFT JOIN sla_by_user s ON s.user_id = r.user_id"
  USER_TABLE_ID_SQL="r.user_id"
  USER_TABLE_ACTIVITY_FILTER_SQL=""
elif [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]]; then
  USER_TABLE_ROSTER_CTE=",
process_roles AS (
  SELECT DISTINCT ia.principal_id AS role_id
  FROM engagement_reporting.item_assignment ia
  JOIN engagement_reporting.item i
    ON i.instance_id = ia.instance_id
   AND i.snapshot_at = ia.snapshot_at
   AND i.snapshot_run_id = ia.snapshot_run_id
  WHERE ia.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
    AND ia.principal_type = 'APP_ROLE'
    AND ${ENTITY_SCOPE_SQL}
),
named_role_members AS (
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  JOIN engagement_reporting.principal p
    ON p.environment = pu.environment
   AND p.application_id = pu.application_id
   AND p.principal_id = pu.principal_id
   AND p.principal_type = pu.principal_type
   AND p.is_current = true
  WHERE pu.application_id = '${ITSM_APP_ID}'
    AND pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
    AND pu.user_id IS NOT NULL
    AND trim(pu.user_id) <> ''
    AND ${ROLE_NAME_SCOPE_SQL}
),
process_role_members AS (
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  JOIN process_roles pr ON pr.role_id = pu.principal_id
  WHERE pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
    AND pu.user_id IS NOT NULL
    AND trim(pu.user_id) <> ''
),
app_members AS (
  SELECT user_id FROM named_role_members
  UNION
  SELECT user_id FROM process_role_members
),
user_roster AS (
  SELECT user_id FROM app_members
  UNION
  SELECT user_id FROM activity
)"
  USER_TABLE_FROM_SQL="user_roster r
  LEFT JOIN activity a ON a.user_id = r.user_id
  LEFT JOIN sla_by_user s ON s.user_id = r.user_id"
  USER_TABLE_ID_SQL="r.user_id"
  USER_TABLE_ACTIVITY_FILTER_SQL=""
else
  USER_TABLE_ROSTER_CTE=""
  USER_TABLE_FROM_SQL="activity a
  LEFT JOIN sla_by_user s ON s.user_id = a.user_id"
  USER_TABLE_ID_SQL="a.user_id"
  USER_TABLE_ACTIVITY_FILTER_SQL="AND (a.open_count > 0 OR a.closed_count > 0)"
fi

# Domain schedules: avoid full-table scans (60s timeout emptied Kavis MIS).
# Fast path = latest user snapshot + email ILIKE @domain; seed To-list contacts always included
# (Kavis: Jon + Vidhya; ModePro: Pradip). Per-user open/closed filled from live Kissflow overlay.
if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
  log "User table: @${ENTITY_EMAIL_DOMAIN} company users (latest snapshot + seed contacts)"
  case "${ENTITY_MATCH_TOKEN}" in
    kavis)
      ENTITY_SEED_USERS_JSON='[{"user_id":"jon.hudanich@kavispharma.com","user_name":"Jon Hudanich","user_email":"jon.hudanich@kavispharma.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"vidhya.kumar@kavispharma.com","user_name":"Vidhya Kumar","user_email":"vidhya.kumar@kavispharma.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0}]'
      ;;
    modepro)
      ENTITY_SEED_USERS_JSON='[{"user_id":"pradip.kakade@modepro.com","user_name":"Pradip Kakade","user_email":"pradip.kakade@modepro.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0}]'
      ;;
    extrovis)
      ENTITY_SEED_USERS_JSON='[{"user_id":"nagesh.boyina@extrovis.com","user_name":"Nagesh Boyina","user_email":"nagesh.boyina@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"balaraju.ilaveni@extrovis.com","user_name":"Balaraju Ilaveni","user_email":"balaraju.ilaveni@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"vishnu.gullapally@extrovis.com","user_name":"Vishnu Gullapally","user_email":"vishnu.gullapally@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"koti.patchava@extrovis.com","user_name":"Koteswara Rao Patchava","user_email":"koti.patchava@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"rajendra.g@extrovis.com","user_name":"Gundeboyina Rajendra","user_email":"rajendra.g@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"upendrakumar.boddu@extrovis.com","user_name":"Upendra Kumar Boddu","user_email":"upendrakumar.boddu@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0},{"user_id":"kishore.yepuri@extrovis.com","user_name":"Kishore Yepuri","user_email":"kishore.yepuri@extrovis.com","last_sign_in":null,"ever_logged_in":false,"open_count":0,"closed_count":0,"sla_breached_count":0}]'
      ;;
    *)
      ENTITY_SEED_USERS_JSON='[]'
      ;;
  esac
  # Name comes from the directory row or its Kissflow payload. A Kissflow id is not a name.
  # Last sign-in uses the stored timestamp and payload fallback, not a full-account Kissflow refresh.
  ENTITY_USER_NAME_SQL="COALESCE(
    CASE
      WHEN NULLIF(trim(u.user_name), '') IS NOT NULL
       AND NULLIF(trim(u.user_name), '') <> u.user_id
       AND u.user_name !~ '^[Uu][Ss][A-Za-z0-9_-]{6,}\$'
       AND u.user_name !~ '^[A-Za-z]{2}-[A-Za-z0-9_-]{6,}\$'
      THEN NULLIF(trim(u.user_name), '')
      ELSE NULL
    END,
    NULLIF(trim(u.source_payload->>'Name'), ''),
    NULLIF(trim(u.source_payload->>'name'), ''),
    NULLIF(trim(u.source_payload->>'FullName'), ''),
    NULLIF(trim(concat_ws(' ', NULLIF(trim(u.source_payload->>'FirstName'), ''), NULLIF(trim(u.source_payload->>'LastName'), ''))), '')
  )"
  USERS_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH latest AS (
  SELECT snapshot_at
  FROM engagement_reporting.\"user\"
  WHERE environment = 'production'
  ORDER BY snapshot_at DESC
  LIMIT 1
)
SELECT COALESCE(json_agg(t ORDER BY t.user_name), '[]'::json) FROM (
  SELECT DISTINCT ON (email_key)
    user_id,
    user_name,
    user_email,
    last_sign_in,
    ever_logged_in,
    0 AS open_count,
    0 AS closed_count,
    0 AS sla_breached_count
  FROM (
    SELECT
      u.user_id,
      ${ENTITY_USER_NAME_SQL} AS user_name,
      lower(trim(coalesce(
        nullif(trim(u.email), ''),
        nullif(trim(u.source_payload->>'Email'), ''),
        nullif(trim(u.source_payload->>'email'), '')
      ))) AS user_email,
      lower(trim(coalesce(nullif(trim(u.email), ''), u.user_id))) AS email_key,
      ${REPORT_USER_LAST_SIGN_IN_IST_SQL} AS last_sign_in,
      (${REPORT_USER_LAST_SIGN_IN_SQL}) AS signin_ts,
      COALESCE(u.ever_logged_in, false) OR (${REPORT_USER_LAST_SIGN_IN_SQL}) IS NOT NULL AS ever_logged_in,
      u.snapshot_at
    FROM engagement_reporting.\"user\" u
    JOIN latest l ON u.snapshot_at = l.snapshot_at
    WHERE u.environment = 'production'
      AND (
        lower(trim(coalesce(u.email, ''))) LIKE '%@${ENTITY_EMAIL_DOMAIN_SQL}'
        OR lower(trim(coalesce(u.source_payload->>'Email', ''))) LIKE '%@${ENTITY_EMAIL_DOMAIN_SQL}'
      )
  ) named
  WHERE user_name IS NOT NULL
    AND user_name !~ '^[Uu][Ss][A-Za-z0-9_-]{6,}\$'
    AND user_name !~ '^[A-Za-z]{2}-[A-Za-z0-9_-]{6,}\$'
  ORDER BY email_key, signin_ts DESC NULLS LAST, snapshot_at DESC
) t;
" | PGOPTIONS="-c statement_timeout=20000" psql "host=${PGHOST} port=${PGPORT} dbname=${PGDATABASE} user=${PGUSER}" 2>/dev/null | tr -d "\r" | grep -v "^Output format" || true)"
  USERS_JSON="$(printf '%s' "${USERS_JSON}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  if [[ -z "${USERS_JSON}" || "${USERS_JSON}" != \[* ]]; then
    log "WARNING: entity user query did not return a JSON array (${#USERS_JSON} bytes) — user table starts empty"
    USERS_JSON='[]'
  fi
  # Merge seed contacts (Jon/Vidhya/…) so MIS never drops known company users.
  merged_users="$(jq -c --argjson seed "${ENTITY_SEED_USERS_JSON}" '
    def ident: ((.user_email // .user_id // "") | tostring | ascii_downcase);
    def named: select((.user_name // "") | tostring | length > 0);
    (if type == "array" then . else [] end | [.[] | named]) as $db
    | (($seed // []) | if type == "array" then . else [] end | [.[] | named]) as $seed_rows
    | ($db | map(ident)) as $have
    | ($db + [ $seed_rows[] | select((. | ident) as $id | ($have | index($id)) == null) ])
    | sort_by(.user_name // "")
  ' <<< "${USERS_JSON}" 2>/dev/null || true)"
  if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
    USERS_JSON="${merged_users}"
  fi
  unset merged_users
  # Fill a blank last sign-in from any stored snapshot (the latest ingest often has none).
  signin_ids="$(jq -r '[.[] | .user_id, .user_email | select(. != null and . != "")] | unique | .[0:40] | join(",")' <<<"${USERS_JSON}" 2>/dev/null || true)"
  signin_ids="${signin_ids//\'/\'\'}"
  if [[ -n "${signin_ids}" ]]; then
    signin_json="$(echo "
\pset tuples_only on
\pset format unaligned
SELECT COALESCE(json_agg(json_build_object(
  'user_id', user_id,
  'email', email,
  'last_sign_in', last_sign_in
)), '[]'::json) FROM (
  SELECT DISTINCT ON (u.user_id)
    u.user_id,
    lower(trim(coalesce(u.email, ''))) AS email,
    to_char((${REPORT_USER_LAST_SIGN_IN_SQL}) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS last_sign_in
  FROM engagement_reporting.\"user\" u
  WHERE u.environment = 'production'
    AND (
      u.user_id = ANY (string_to_array('${signin_ids}', ','))
      OR lower(trim(coalesce(u.email, ''))) = ANY (string_to_array('${signin_ids}', ','))
    )
    AND (${REPORT_USER_LAST_SIGN_IN_SQL}) IS NOT NULL
  ORDER BY u.user_id, (${REPORT_USER_LAST_SIGN_IN_SQL}) DESC
) s;
" | PGOPTIONS="-c statement_timeout=15000" psql "host=${PGHOST} port=${PGPORT} dbname=${PGDATABASE} user=${PGUSER}" 2>/dev/null | tr -d "\r" | grep -v "^Output format" || true)"
    signin_json="$(printf '%s' "${signin_json}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
    if [[ "${signin_json}" == \[* ]]; then
      merged_users="$(jq -c --argjson sign "${signin_json}" '
        def blank: (. == null or . == "");
        map(
          . as $u
          | ([ $sign[] | select(
              (.user_id // "") == ($u.user_id // "")
              or ((.email // "") != "" and (.email == (($u.user_email // "") | ascii_downcase)))
              or ((.email // "") != "" and (.email == (($u.user_id // "") | ascii_downcase)))
            ) ] | .[0]) as $hit
          | if (($u.last_sign_in | blank) and (($hit.last_sign_in // "") != "")) then
              .last_sign_in = $hit.last_sign_in | .ever_logged_in = true
            else . end
        )
      ' <<<"${USERS_JSON}" 2>/dev/null || true)"
      if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
        USERS_JSON="${merged_users}"
      fi
      unset merged_users
    fi
  fi
  # Only the roster users still missing a sign-in (capped at 60, fetched in parallel).
  if ! report_is_scheduled_send && [[ -n "${KISSFLOW_KEY:-}" && -n "${KISSFLOW_SECRET:-}" ]]; then
    missing_ids="$(jq -r '[.[] | select((.last_sign_in // "") == "" or .last_sign_in == null) | .user_id // empty | select(test("^[Uu][Ss]"))] | unique | .[0:60] | .[]' <<<"${USERS_JSON}" 2>/dev/null || true)"
    if [[ -n "${missing_ids}" ]]; then
      signin_work="$(mktemp -d)"
      signin_i=0
      while IFS= read -r signin_uid; do
        [[ -z "${signin_uid}" ]] && continue
        signin_i=$((signin_i + 1))
        REFRESH_CURL_MAX_TIME=8 refresh_user_last_sign_in_fetch_one "${signin_uid}" "${signin_work}/${signin_i}.json" &
      done <<<"${missing_ids}"
      wait || true
      fetched_users="$(cat "${signin_work}"/*.json 2>/dev/null | node -e '
        const chunks = [];
        process.stdin.on("data", (d) => chunks.push(d));
        process.stdin.on("end", () => {
          const out = [];
          for (const line of Buffer.concat(chunks).toString().split(/\n/)) {
            if (!line.trim()) continue;
            let row;
            try { row = JSON.parse(line); } catch { continue; }
            let stamp = "";
            if (row.last_sign_in) {
              const when = new Date(row.last_sign_in);
              if (!Number.isNaN(when.getTime())) {
                stamp = new Intl.DateTimeFormat("sv-SE", {
                  timeZone: "Asia/Kolkata",
                  year: "numeric", month: "2-digit", day: "2-digit",
                  hour: "2-digit", minute: "2-digit", hour12: false,
                }).format(when).replace("T", " ");
              }
            }
            out.push({
              user_id: row.user_id || "",
              user_name: String(row.user_name || "").trim(),
              email: String(row.email || "").toLowerCase(),
              last_sign_in: stamp,
            });
          }
          process.stdout.write(JSON.stringify(out));
        });
      ' 2>/dev/null || true)"
      rm -rf "${signin_work}"
      if [[ "${fetched_users}" == \[* && "${fetched_users}" != "[]" ]]; then
        merged_users="$(jq -c --argjson live "${fetched_users}" '
          def is_id: test("^[Uu][Ss][A-Za-z0-9_-]{6,}$") or test("^[A-Za-z]{2}-[A-Za-z0-9_-]{6,}$");
          def clean:
            (. // "" | tostring | gsub("^\\s+|\\s+$"; "")) as $n
            | if ($n | length) > 0 and ($n | is_id | not) then $n else "" end;
          map(
            . as $u
            | ([ $live[] | select(
                (.user_id // "") == ($u.user_id // "")
                or ((.email // "") != "" and (.email == (($u.user_email // "") | ascii_downcase)))
              ) ] | .[0]) as $hit
            | if ($hit | type) == "object" then
                (if (($u.user_name | clean) == "" and ($hit.user_name | clean) != "") then .user_name = ($hit.user_name | clean) else . end)
                | (if (((.last_sign_in // "") == "" or .last_sign_in == null) and (($hit.last_sign_in // "") != "")) then
                    .last_sign_in = $hit.last_sign_in | .ever_logged_in = true
                  else . end)
              else . end
          )
        ' <<<"${USERS_JSON}" 2>/dev/null || true)"
        if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
          USERS_JSON="${merged_users}"
        fi
        unset merged_users
      fi
    fi
  fi
else
USERS_JSON="$(echo "
\pset tuples_only on
\pset format unaligned
WITH $(report_latest_snapshot_cte "'${ITSM_APP_ID}'" "'${ITSM_PROCESS_ID}'"),
latest_users AS (
  SELECT snapshot_run_id
  FROM engagement_reporting.\"user\"
  WHERE environment = 'production'
  ORDER BY snapshot_at DESC
  LIMIT 1
),
assignee_name AS (
  -- _current_assigned_to is usually a JSON array; never treat the Kissflow user id as a display name.
  SELECT
    i.instance_id,
    i.snapshot_at,
    elem->>'_id' AS user_id,
    NULLIF(trim(elem->>'Name'), '') AS display_name,
    NULLIF(trim(COALESCE(elem->>'Email', elem->>'email')), '') AS user_email
  FROM engagement_reporting.item i
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(i.source_payload->'_current_assigned_to') = 'array'
        THEN i.source_payload->'_current_assigned_to'
      WHEN jsonb_typeof(i.source_payload->'_current_assigned_to') = 'object'
        THEN jsonb_build_array(i.source_payload->'_current_assigned_to')
      ELSE '[]'::jsonb
    END
  ) elem
  WHERE i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
    AND elem->>'_id' IS NOT NULL
    AND coalesce(elem->>'Kind', 'User') IN ('User', 'USER')
),
activity AS (
  SELECT
    user_id,
    MAX(NULLIF(trim(display_name), '')) AS display_name,
    MAX(NULLIF(trim(user_email), '')) AS user_email,
    SUM(open_count)::int AS open_count,
    SUM(closed_count)::int AS closed_count
  FROM (
    -- Open: live `_current_assigned_to` User principals (MIS Assigned To).
    SELECT
      an.user_id,
      MAX(NULLIF(trim(an.display_name), '')) AS display_name,
      MAX(NULLIF(trim(an.user_email), '')) AS user_email,
      count(DISTINCT an.instance_id)::int AS open_count,
      0 AS closed_count
    FROM assignee_name an
    JOIN engagement_reporting.item i
      ON i.instance_id = an.instance_id AND i.snapshot_at = an.snapshot_at
    WHERE ${ENTITY_SCOPE_SQL}
      AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND i.process_status = 'InProgress'
      AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) NOT LIKE '%it tech reopen%'
      AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) NOT LIKE '%reopen window%'
      AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) NOT LIKE '%employee feedback%'
      AND an.user_id IS NOT NULL
      AND trim(an.user_id) <> ''
    GROUP BY an.user_id

    UNION ALL

    -- Fallback open: item_assignment USER rows when payload assignee was missing at ingest.
    SELECT
      ia.principal_id AS user_id,
      MAX(COALESCE(
        NULLIF(trim(ia.source_payload->>'Name'), ''),
        NULLIF(trim(ia.source_payload->>'name'), ''),
        NULLIF(trim(an.display_name), '')
      )) AS display_name,
      MAX(COALESCE(
        NULLIF(trim(ia.source_payload->>'Email'), ''),
        NULLIF(trim(ia.source_payload->>'email'), ''),
        NULLIF(trim(an.user_email), '')
      )) AS user_email,
      count(*)::int AS open_count,
      0 AS closed_count
    FROM engagement_reporting.item_assignment ia
    JOIN engagement_reporting.item i
      ON i.instance_id = ia.instance_id AND i.snapshot_at = ia.snapshot_at
    LEFT JOIN assignee_name an
      ON an.instance_id = ia.instance_id
     AND an.snapshot_at = ia.snapshot_at
     AND an.user_id = ia.principal_id
    WHERE ia.principal_type = 'USER'
      AND ${ENTITY_SCOPE_SQL}
      AND i.process_status = 'InProgress'
      AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) NOT LIKE '%it tech reopen%'
      AND ia.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND ia.principal_id IS NOT NULL
      AND trim(ia.principal_id) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM assignee_name an2
        WHERE an2.instance_id = ia.instance_id
          AND an2.snapshot_at = ia.snapshot_at
          AND an2.user_id = ia.principal_id
      )
    GROUP BY ia.principal_id

    UNION ALL

    -- Closed: Closed By / solver (not requester `_created_by`).
    SELECT
      COALESCE(
        NULLIF(trim(i.source_payload->'Closed_By'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'ClosedBy'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'Resolved_By'->>'_id'), '')
      ) AS user_id,
      MAX(COALESCE(
        NULLIF(trim(i.source_payload->'Closed_By'->>'Name'), ''),
        NULLIF(trim(i.source_payload->'ClosedBy'->>'Name'), ''),
        NULLIF(trim(i.source_payload->'Resolved_By'->>'Name'), '')
      )) AS display_name,
      MAX(COALESCE(
        NULLIF(trim(i.source_payload->'Closed_By'->>'Email'), ''),
        NULLIF(trim(i.source_payload->'ClosedBy'->>'Email'), ''),
        NULLIF(trim(i.source_payload->'Resolved_By'->>'Email'), '')
      )) AS user_email,
      0 AS open_count,
      count(*)::int AS closed_count
    FROM engagement_reporting.item i
    WHERE ${ENTITY_SCOPE_SQL}
      AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND (
        i.process_status = 'Completed'
        OR (
          i.process_status = 'InProgress'
          AND (
            lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) LIKE '%it tech reopen%'
            OR lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) LIKE '%reopen window%'
            OR lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) LIKE '%employee feedback%'
          )
        )
      )
      AND COALESCE(
        NULLIF(trim(i.source_payload->'Closed_By'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'ClosedBy'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'Resolved_By'->>'_id'), '')
      ) IS NOT NULL
    GROUP BY 1
  ) raw
  GROUP BY user_id
),
sla_by_user AS (
  -- Same attribution as activity: open → current assignee; closed → Closed By.
  SELECT
    user_id,
    SUM(sla_count)::int AS sla_breached_count
  FROM (
    SELECT
      an.user_id,
      count(DISTINCT an.instance_id)::int AS sla_count
    FROM assignee_name an
    JOIN engagement_reporting.item i
      ON i.instance_id = an.instance_id AND i.snapshot_at = an.snapshot_at
    WHERE ${ENTITY_SCOPE_SQL}
      AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND i.process_status = 'InProgress'
      AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) NOT LIKE '%it tech reopen%'
      AND an.user_id IS NOT NULL
      AND trim(an.user_id) <> ''
      AND (i.source_payload->'Closure_Time'->>'Closure_Time')::numeric IS NOT NULL
      AND (${REPORT_ITEM_CREATED_AT_I_SQL}) IS NOT NULL
      AND EXTRACT(EPOCH FROM (now() - (${REPORT_ITEM_CREATED_AT_I_SQL}))) / 60
          > (i.source_payload->'Closure_Time'->>'Closure_Time')::numeric
    GROUP BY an.user_id

    UNION ALL

    SELECT
      COALESCE(
        NULLIF(trim(i.source_payload->'Closed_By'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'ClosedBy'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'Resolved_By'->>'_id'), '')
      ) AS user_id,
      count(*)::int AS sla_count
    FROM engagement_reporting.item i
    WHERE ${ENTITY_SCOPE_SQL}
      AND i.snapshot_run_id = (SELECT snapshot_run_id FROM latest)
      AND (
        i.process_status = 'Completed'
        OR (
          i.process_status = 'InProgress'
          AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', ''))) LIKE '%it tech reopen%'
        )
      )
      AND COALESCE(
        NULLIF(trim(i.source_payload->'Closed_By'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'ClosedBy'->>'_id'), ''),
        NULLIF(trim(i.source_payload->'Resolved_By'->>'_id'), '')
      ) IS NOT NULL
      AND (i.source_payload->'Closure_Time'->>'Closure_Time')::numeric IS NOT NULL
      AND (${REPORT_ITEM_COMPLETED_AT_I_SQL}) IS NOT NULL
      AND EXTRACT(EPOCH FROM (
            (${REPORT_ITEM_COMPLETED_AT_I_SQL})
            - (${REPORT_ITEM_CREATED_AT_I_SQL})
          )) / 60
          > (i.source_payload->'Closure_Time'->>'Closure_Time')::numeric
    GROUP BY 1
  ) breached
  GROUP BY user_id
)${USER_TABLE_ROSTER_CTE}
SELECT COALESCE(json_agg(t), '[]'::json) FROM (
  SELECT
    ${USER_TABLE_ID_SQL} AS user_id,
    resolved.user_name,
    lower(trim(coalesce(
      nullif(trim(u.email), ''),
      nullif(trim(u.source_payload->>'Email'), ''),
      nullif(trim(a.user_email), '')
    ))) AS user_email,
    ${REPORT_USER_LAST_SIGN_IN_IST_SQL} AS last_sign_in,
    COALESCE(u.ever_logged_in, false) AS ever_logged_in,
    COALESCE(a.open_count, 0) AS open_count,
    COALESCE(a.closed_count, 0) AS closed_count,
    COALESCE(s.sla_breached_count, 0) AS sla_breached_count
  FROM ${USER_TABLE_FROM_SQL}
  LEFT JOIN LATERAL (
    SELECT u0.user_name, u0.email, u0.last_sign_in, u0.ever_logged_in, u0.source_payload
    FROM engagement_reporting.\"user\" u0
    WHERE u0.user_id = ${USER_TABLE_ID_SQL}
      AND u0.environment = 'production'
    ORDER BY
      ${REPORT_BEST_USER_ORDER_SQL}
    LIMIT 1
  ) u ON true
  CROSS JOIN LATERAL (
    SELECT NULLIF(trim(COALESCE(u.user_name, a.display_name)), '') AS user_name
  ) resolved
  WHERE resolved.user_name IS NOT NULL
    AND resolved.user_name <> ${USER_TABLE_ID_SQL}
    AND resolved.user_name !~ '^[Uu][Ss][A-Za-z0-9_-]{6,}$'
    AND ${USER_EMAIL_DOMAIN_SCOPE_SQL}
    ${USER_TABLE_ACTIVITY_FILTER_SQL}
  ORDER BY COALESCE(a.open_count, 0) DESC, COALESCE(a.closed_count, 0) DESC, resolved.user_name
) t;
" | PGOPTIONS="${ITSM_PGOPTIONS:-}" psql "host=${PGHOST} port=${PGPORT} dbname=${PGDATABASE} user=${PGUSER}" 2>/dev/null | tr -d "\r" | grep -v "^Output format" || true)"
fi

if [[ -z "${USERS_JSON}" || "${USERS_JSON}" != \[* ]]; then
  log "WARNING: user-breakdown SQL empty/timeout — empty user table; live overlay still fills ticket KPIs"
  USERS_JSON='[]'
fi

[[ -n "${SUMMARY_JSON}" ]] || stop "Failed to retrieve summary metrics."
[[ -n "${USERS_JSON}" ]] || stop "Failed to retrieve user breakdown."
USERS_JSON="$(report_overlay_stored_signins "${USERS_JSON}")"

# SLA Breached = aasik_ITSM IT Admin rule on the live Kissflow report (SQL created→now is fallback only).
# Per-user SLA column = open breached tickets on the user's current assignment, same live rule.
LIVE_SLA_OK="false"
if report_live_itsm_sla "${ITSM_PROCESS_ID}" "${ENTITY_FILTER}"; then
  LIVE_SLA_OK="true"
  sla_by_user_json="$(report_json_object "${REPORT_LIVE_SLA_BY_USER_JSON:-}")"
  merged_users="$(jq -c --argjson by "${sla_by_user_json}" '
    map(.sla_breached_count = ($by[(.user_id // "") | tostring] // 0))
  ' <<< "${USERS_JSON}" 2>/dev/null || true)"
  if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
    USERS_JSON="${merged_users}"
  else
    log "WARNING: live SLA-by-user overlay skipped; ticket SLA cards still use live totals"
  fi
  unset merged_users
fi

log "Rendering HTML report"

build_mis_user_table() {
TODAY_IST="$(TZ='Asia/Kolkata' date +'%Y-%m-%d')"
ROWS_HTML="$(jq -r --arg today "${TODAY_IST}" '
  def is_kissflow_id:
    type == "string" and (test("^[Uu][Ss][A-Za-z0-9_-]{6,}$") or test("^[A-Za-z]{2}-[A-Za-z0-9_-]{6,}$"));
  def esc:
    tostring | gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;");
  def person_name:
    (.user_name // "" | tostring) as $n
    | (.user_email // "" | tostring) as $e
    | if ($n | length) > 0 and (($n | is_kissflow_id) | not) then $n
      elif ($e | test("@")) then $e
      else "" end;
  def signed_today:
    ((.value.last_sign_in // "") | tostring | startswith($today));
  def row_bg:
    if signed_today then "#dcfce7" elif (.key % 2 == 0) then "#faf9f7" else "#ffffff" end;
  [ .[]
    | select((person_name | length) > 0)
    | select(
        (.user_name // "" | tostring | ascii_downcase | gsub("[^a-z0-9]+"; "")) as $n
        | (.user_email // .email // "" | tostring | ascii_downcase) as $e
        | ($n == "ithelpdesk" or $n == "itsmbot" or $n == "itsmsa" or $n == "itagents" or $n == "itagentsextrovis" or ($n | endswith("bot")) or ($e | startswith("helpdesk@")))
        | not
      )
  ] as $rows
  | if ($rows | length) == 0 then
    "<tr style=\"background-color:#ffffff;\" bgcolor=\"#ffffff\"><td colspan=\"5\" bgcolor=\"#ffffff\" style=\"padding:16px 14px; border-bottom:1px solid #ececea; color:#64748b; text-align:center;\"><font color=\"#64748b\">No users with open or closed tickets in this snapshot.</font></td></tr>"
  else
    $rows | to_entries | map(
      "<tr style=\"background-color:" + row_bg + ";\" bgcolor=\"" + row_bg + "\">" +
      "<td bgcolor=\"" + row_bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px; line-height:1.4; word-break:break-word;\"><font color=\"#1a1a1a\">" + ((.value | person_name) | esc) + "</font></td>" +
      (if signed_today then
        "<td bgcolor=\"#dcfce7\" style=\"padding:12px 14px; border-bottom:1px solid #bbf7d0; color:#166534; font-size:13px; line-height:1.4;\"><font color=\"#166534\"><b>"
      else
        "<td bgcolor=\"" + row_bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px; line-height:1.4;\"><font color=\"#1a1a1a\">"
      end) +
      (((.value.last_sign_in // "") | if . == "" or . == "Never" then "-" else . end) | esc) +
      (if signed_today then "</b></font></td>" else "</font></td>" end) +
      "<td bgcolor=\"" + row_bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px;\" align=\"center\"><font color=\"#1a1a1a\"><b>" + (.value.open_count | tostring) + "</b></font></td>" +
      "<td bgcolor=\"" + row_bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px;\" align=\"center\"><font color=\"#1a1a1a\">" + (.value.closed_count | tostring) + "</font></td>" +
      "<td bgcolor=\"" + row_bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#c8102e; font-size:13px;\" align=\"center\"><font color=\"#c8102e\"><b>" + ((.value.sla_breached_count // 0) | tostring) + "</b></font></td>" +
      "</tr>"
    ) | join("")
  end
' <<< "${USERS_JSON}")"
MIS_COUNTS="$(jq -c --arg today "${TODAY_IST}" '
  def is_kissflow_id:
    type == "string" and (test("^[Uu][Ss][A-Za-z0-9_-]{6,}$") or test("^[A-Za-z]{2}-[A-Za-z0-9_-]{6,}$"));
  def person_name:
    (.user_name // "" | tostring) as $n
    | (.user_email // "" | tostring) as $e
    | if ($n | length) > 0 and (($n | is_kissflow_id) | not) then $n
      elif ($e | test("@")) then $e
      else "" end;
  [ .[]
    | select((person_name | length) > 0)
    | select(
        (.user_name // "" | tostring | ascii_downcase | gsub("[^a-z0-9]+"; "")) as $n
        | (.user_email // .email // "" | tostring | ascii_downcase) as $e
        | ($n == "ithelpdesk" or $n == "itsmbot" or $n == "itsmsa" or $n == "itagents" or $n == "itagentsextrovis" or ($n | endswith("bot")) or ($e | startswith("helpdesk@")))
        | not
      )
  ] as $rows
  | {
      total: ($rows | length),
      signed_in_today: (
        [$rows[] | select((.last_sign_in // "") | tostring | startswith($today))] | length
      )
    }
' <<< "${USERS_JSON}")"
TOTAL_USERS="$(jq -r '.total' <<< "${MIS_COUNTS}")"
SIGNED_IN_TODAY="$(jq -r '.signed_in_today' <<< "${MIS_COUNTS}")"
if [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]]; then
  if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
    # Entity schedule: TotalUsers ≡ IT Agent rows on this email domain. Ticket KPIs stay Entity-scoped.
    TOTAL_USERS="$(jq -r '.total' <<< "${MIS_COUNTS}")"
    SIGNED_IN_TODAY="$(jq -r '.signed_in_today' <<< "${MIS_COUNTS}")"
    log "Entity email domain ${ENTITY_EMAIL_DOMAIN}: TotalUsers=${TOTAL_USERS} (MIS parity)"
  else
    # Unscoped Extrovis process: card = full app-role roster (same as MIS user details).
    TOTAL_USERS="$(jq -r '.total_users // 0' <<< "${SUMMARY_JSON}")"
    SIGNED_IN_TODAY="$(jq -r '.signed_in_today // 0' <<< "${SUMMARY_JSON}")"
  fi
fi
SIGNED_IN="$(jq -r '.signed_in_users' <<< "${SUMMARY_JSON}")"
SIGNIN_PCT="$(jq '
  if (.total // 0) <= 0 then 0 else ((.signed_in_today // 0) * 100 / .total) | floor end
' <<< "${MIS_COUNTS}")"
SIGNIN_RATE_TODAY="${SIGNIN_PCT}"
}
build_mis_user_table

NEVER_LOGGED_IN="$(jq -r '.never_logged_in' <<< "${SUMMARY_JSON}")"
OPENED_TODAY="$(jq -r '.opened_today // 0' <<< "${SUMMARY_JSON}")"
CLOSED_TODAY="$(jq -r '.closed_today // 0' <<< "${SUMMARY_JSON}")"
# KPI cards must use the same sla snapshot counts (not MIS user-row sums).
TOTAL_TICKETS="$(jq -r '.total_tickets // 0' <<< "${SUMMARY_JSON}")"
TOTAL_OPEN="$(jq -r '.open_tickets // 0' <<< "${SUMMARY_JSON}")"
TOTAL_CLOSED="$(jq -r '.closed_tickets // 0' <<< "${SUMMARY_JSON}")"
if LIVE_KPI_TIMEOUT_SEC=480 report_live_today_kpis "${ITSM_PROCESS_ID}" "${ITSM_APP_ID}" "${ENTITY_FILTER}"; then
  log "Live Kissflow ticket KPIs: total=${REPORT_LIVE_TOTAL_TICKETS:-?} open=${REPORT_LIVE_OPEN_TICKETS:-?} closed=${REPORT_LIVE_CLOSED_TICKETS:-?} opened_today=${REPORT_LIVE_OPENED_TODAY:-?} closed_today=${REPORT_LIVE_CLOSED_TODAY:-?} (sql total=${TOTAL_TICKETS} open=${TOTAL_OPEN} closed=${TOTAL_CLOSED})"
  OPENED_TODAY="$(report_prefer_live_today "${OPENED_TODAY}" "${REPORT_LIVE_OPENED_TODAY}")"
  CLOSED_TODAY="$(report_prefer_live_today "${CLOSED_TODAY}" "${REPORT_LIVE_CLOSED_TODAY}")"
  TOTAL_TICKETS="$(report_prefer_live_today "${TOTAL_TICKETS}" "${REPORT_LIVE_TOTAL_TICKETS}")"
  TOTAL_OPEN="$(report_prefer_live_today "${TOTAL_OPEN}" "${REPORT_LIVE_OPEN_TICKETS}")"
  TOTAL_CLOSED="$(report_prefer_live_today "${TOTAL_CLOSED}" "${REPORT_LIVE_CLOSED_TICKETS}")"
  # Fill MIS open/closed from live assignees (entity domain path starts at 0; also fills Refex gaps).
  # report_json_object drops a second JSON value or a raw newline so --argjson cannot abort the send.
  open_by="$(report_json_object "${REPORT_LIVE_BY_USER_OPEN_JSON:-}")"
  closed_by="$(report_json_object "${REPORT_LIVE_BY_USER_CLOSED_JSON:-}")"
  merged_users="$(jq -c --argjson open "${open_by}" --argjson closed "${closed_by}" '
    def lookup_id($m):
      (((.user_id // "") | tostring) as $id
      | ((.user_email // .email // "") | tostring | ascii_downcase) as $em
      | ($m[$id] // $m[$em] // 0));
    def lookup_closed($m):
      (((.user_id // "") | tostring) as $id
      | ((.user_email // .email // "") | tostring | ascii_downcase) as $em
      | ((.user_name // "") | tostring | ascii_downcase) as $nm
      | ($m[$id] // $m[$em] // (if ($nm | length) > 0 then $m[$nm] else empty end) // 0));
    map(
      (lookup_id($open) | tonumber? // 0) as $live_open
      | (lookup_closed($closed) | tonumber? // 0) as $live_closed
      | .open_count = (
          if ($live_open > 0) then $live_open
          else ((.open_count // 0) | tonumber? // 0)
          end
        )
      | .closed_count = (
          if ($live_closed > 0) then $live_closed
          else ((.closed_count // 0) | tonumber? // 0)
          end
        )
    )
  ' <<< "${USERS_JSON}" 2>/dev/null || true)"
  if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
    USERS_JSON="${merged_users}"
  else
    log "WARNING: live assignee overlay skipped; ticket KPI cards still use live counts"
  fi
  unset merged_users
  # Non-Refex Tech Helpdesk: put the assignee's real name on the row that already has the count.
  if [[ "${REPORT_LIVE_BY_USER_PEOPLE_JSON:-}" == \[* ]]; then
    merged_users="$(jq -c --argjson people "${REPORT_LIVE_BY_USER_PEOPLE_JSON}" '
      def is_id: test("^[Uu][Ss][A-Za-z0-9_-]{6,}$") or test("^[A-Za-z]{2}-[A-Za-z0-9_-]{6,}$");
      def clean:
        (. // "" | tostring | gsub("^\\s+|\\s+$"; "")) as $n
        | if ($n | length) > 0 and ($n | is_id | not) then $n else "" end;
      def keys($row):
        [
          ($row.user_id // "" | tostring | ascii_downcase),
          ($row.user_email // $row.email // "" | tostring | ascii_downcase),
          ($row.id // "" | tostring | ascii_downcase),
          ($row.email // "" | tostring | ascii_downcase)
        ] | map(select(length > 0));
      def norm: ascii_downcase | gsub("[^a-z0-9]+"; "");
      def person_label: (.user_name // .name // "" | tostring | norm);
      def same($a; $b):
        any(keys($a)[]; . as $k | keys($b) | index($k))
        or ((($a | person_label) | length) > 2 and ($a | person_label) == ($b | person_label));
      ($people // []) as $people
      | map(
          . as $u
          | ([$people[] | select(same($u; .))] | .[0]) as $hit
          | if ($hit | type) == "object" then
              (if (($u.user_name | clean) == "" and ($hit.name | clean) != "") then .user_name = ($hit.name | clean) else . end)
              | (if (($hit.closed // 0) > 0) then .closed_count = $hit.closed else . end)
            else . end
        ) as $rows
      | $rows + [
          $people[]
          | select(((.open // 0) + (.closed // 0)) > 0 and (.name | clean) != "")
          | select(((.name // "") | ascii_downcase | gsub("[^a-z0-9]+"; "")) as $n | ($n == "ithelpdesk" or $n == "itsmbot" or $n == "itsmsa" or $n == "itagents" or ($n | endswith("bot"))) | not)
          | select(. as $p | [$rows[] | select(same($p; .))] | length == 0)
          | {
              user_id: (.id // .email // .name),
              user_name: (.name | clean),
              user_email: (.email // ""),
              last_sign_in: null,
              ever_logged_in: false,
              open_count: (.open // 0),
              closed_count: (.closed // 0),
              sla_breached_count: 0
            }
        ]
    ' <<<"${USERS_JSON}" 2>/dev/null || true)"
    if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
      USERS_JSON="${merged_users}"
    else
      log "WARNING: live assignee names were not merged; existing user rows kept"
    fi
    unset merged_users
  fi
else
  log "Live Kissflow ticket KPI overlay unavailable — using PostgreSQL snapshot counts"
  if report_is_scheduled_send && [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
    stop "Stored ticket KPIs unavailable for ${ENTITY_FILTER} — refusing to send a zero-count report"
  fi
fi

# Backfill last_sign_in for any live assignees merged above that still have blank last_sign_in.
if ! report_is_scheduled_send && [[ -n "${KISSFLOW_KEY:-}${KISSFLOW_KEY_ID:-}" && -n "${KISSFLOW_SECRET:-}" ]]; then
  post_missing_ids="$(jq -r '[.[] | select((.last_sign_in // "") == "" or .last_sign_in == null or .last_sign_in == "-") | .user_id // empty | select(test("^[Uu][Ss]"))] | unique | .[0:60] | .[]' <<<"${USERS_JSON}" 2>/dev/null || true)"
  if [[ -n "${post_missing_ids}" ]]; then
    post_work="$(mktemp -d)"
    post_i=0
    post_running=0
    while IFS= read -r post_uid; do
      [[ -z "${post_uid}" ]] && continue
      post_i=$((post_i + 1))
      REFRESH_CURL_MAX_TIME=8 refresh_user_last_sign_in_fetch_one "${post_uid}" "${post_work}/${post_i}.json" &
      post_running=$((post_running + 1))
      if [[ "${post_running}" -ge 8 ]]; then
        wait || true
        post_running=0
      fi
    done <<<"${post_missing_ids}"
    wait || true
    post_jsonl="${post_work}/all.jsonl"
    cat "${post_work}"/*.json > "${post_jsonl}" 2>/dev/null || true
    if [[ -s "${post_jsonl}" ]]; then
      refresh_user_last_sign_in_load_jsonl "${post_jsonl}" || true
      post_fetched="$(node -e '
        const fs = require("fs");
        const out = [];
        for (const line of fs.readFileSync(process.argv[1], "utf8").split(/\n/)) {
          if (!line.trim()) continue;
          let row; try { row = JSON.parse(line); } catch { continue; }
          let stamp = "";
          if (row.last_sign_in) {
            const when = new Date(row.last_sign_in);
            if (!Number.isNaN(when.getTime())) {
              stamp = new Intl.DateTimeFormat("sv-SE", {
                timeZone: "Asia/Kolkata",
                year: "numeric", month: "2-digit", day: "2-digit",
                hour: "2-digit", minute: "2-digit", hour12: false,
              }).format(when).replace("T", " ");
            }
          }
          if (stamp) {
            out.push({
              user_id: row.user_id || "",
              email: String(row.email || "").toLowerCase(),
              last_sign_in: stamp,
            });
          }
        }
        process.stdout.write(JSON.stringify(out));
      ' "${post_jsonl}" 2>/dev/null || true)"
      if [[ "${post_fetched}" == \[* && "${post_fetched}" != "[]" ]]; then
        post_merged="$(jq -c --argjson live "${post_fetched}" '
          map(
            . as $u
            | ([ $live[] | select(
                (.user_id // "") == ($u.user_id // "")
                or ((.email // "") != "" and (.email == (($u.user_email // "") | ascii_downcase)))
              ) ] | .[0]) as $hit
            | if ($hit | type) == "object" and (($u.last_sign_in // "") == "" or $u.last_sign_in == null or $u.last_sign_in == "-") then
                .last_sign_in = $hit.last_sign_in | .ever_logged_in = true
              else . end
          )
        ' <<<"${USERS_JSON}" 2>/dev/null || true)"
        if [[ -n "${post_merged}" && "${post_merged}" == \[* ]]; then
          USERS_JSON="${post_merged}"
          log "Backfilled last-sign-in for $(jq -r 'length' <<<"${post_fetched}") live ITSM assignees"
        fi
        unset post_merged
      fi
    fi
    rm -rf "${post_work}"
    unset post_work post_i post_running post_uid post_jsonl post_fetched
  fi
  unset post_missing_ids
fi

# Refex Tech Helpdesk: the user table is the IT Agents Refex role only.
# Open and closed counts stay on those rows. Last sign-in comes from Kissflow.
if ! report_is_scheduled_send && [[ -z "${ENTITY_EMAIL_DOMAIN}" && "${ITSM_PROCESS_ID}" != *[Ee]xtrovis* && -n "${KISSFLOW_KEY:-}${KISSFLOW_KEY_ID:-}" && -n "${KISSFLOW_SECRET:-}" ]]; then
  agent_script="${REPO_ROOT}/services/engagement-pipeline/scripts/itsm-refex-agents.js"
  agent_json="$(node "${agent_script}" 2>/dev/null || true)"
  if [[ "${agent_json}" == \[* && "${agent_json}" != "[]" ]]; then
    merged_users="$(jq -c --argjson agents "${agent_json}" '
      def norm: ascii_downcase | gsub("[^a-z0-9]+"; "");
      map(
        . as $u
        | ([ $agents[] | select(
            ((.id // "") != "" and (.id == ($u.user_id // "")))
            or ((.email // "") != "" and (.email == (($u.user_email // "") | ascii_downcase)))
            or (((.name // "") | norm) != "" and ((.name // "") | norm) == (($u.user_name // "") | norm))
          )] | .[0]) as $hit
        | if ($hit | type) == "object" then
            (if (($hit.last_sign_in // "") != "") then .last_sign_in = $hit.last_sign_in | .ever_logged_in = true else . end)
            | (if (($hit.email // "") != "" and (($u.user_email // "") == "")) then .user_email = $hit.email else . end)
            | (if (($hit.id // "") != "" and (($u.user_id // "") == "" or ($u.user_id == $u.user_name))) then .user_id = $hit.id else . end)
          else empty end
      )
    ' <<<"${USERS_JSON}" 2>/dev/null || true)"
    if [[ -n "${merged_users}" && "${merged_users}" == \[* ]]; then
      USERS_JSON="${merged_users}"
      log "Refex MIS users limited to IT Agents Refex ($(jq -r 'length' <<<"${USERS_JSON}"))"
    else
      log "WARNING: IT Agents Refex filter did not apply; existing user rows kept"
    fi
    unset merged_users
  else
    log "WARNING: IT Agents Refex roster was empty; existing user rows kept"
  fi
  unset agent_json
fi

# Rebuild MIS rows after live open/closed counts are applied.
build_mis_user_table

SLA_BREACHED_OPEN="$(jq -r '.sla_breached_open' <<< "${SUMMARY_JSON}")"
SLA_BREACHED_CLOSED="$(jq -r '.sla_breached_closed' <<< "${SUMMARY_JSON}")"
if [[ "${LIVE_SLA_OK}" == "true" ]]; then
  log "Live Kissflow SLA (aasik Admin rule): open=${REPORT_LIVE_SLA_OPEN} closed=${REPORT_LIVE_SLA_CLOSED} (sql open=${SLA_BREACHED_OPEN} closed=${SLA_BREACHED_CLOSED})"
  SLA_BREACHED_OPEN="${REPORT_LIVE_SLA_OPEN}"
  SLA_BREACHED_CLOSED="${REPORT_LIVE_SLA_CLOSED}"
else
  log "Live Kissflow SLA overlay unavailable — using PostgreSQL snapshot SLA counts"
  if report_is_scheduled_send && [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
    stop "Stored SLA KPIs unavailable for ${ENTITY_FILTER} — refusing to send a zero-count report"
  fi
fi
SLA_BREACHED_TOTAL="$(( SLA_BREACHED_OPEN + SLA_BREACHED_CLOSED ))"

SOURCE_EMAIL_ALL="$(jq -r '.source_all.Email // 0' <<< "${SUMMARY_JSON}")"
SOURCE_WHATSAPP_ALL="$(jq -r '.source_all.WhatsApp // 0' <<< "${SUMMARY_JSON}")"
SOURCE_MOBILE_ALL="$(jq -r '.source_all.Mobile // 0' <<< "${SUMMARY_JSON}")"
SOURCE_WEB_ALL="$(jq -r '.source_all.Web // 0' <<< "${SUMMARY_JSON}")"
SOURCE_OTHER_ALL="$(jq -r '.source_all.Other // 0' <<< "${SUMMARY_JSON}")"
SOURCE_EMAIL_OPEN="$(jq -r '.source_open.Email // 0' <<< "${SUMMARY_JSON}")"
SOURCE_WHATSAPP_OPEN="$(jq -r '.source_open.WhatsApp // 0' <<< "${SUMMARY_JSON}")"
SOURCE_MOBILE_OPEN="$(jq -r '.source_open.Mobile // 0' <<< "${SUMMARY_JSON}")"
SOURCE_WEB_OPEN="$(jq -r '.source_open.Web // 0' <<< "${SUMMARY_JSON}")"
SOURCE_OTHER_OPEN="$(jq -r '.source_open.Other // 0' <<< "${SUMMARY_JSON}")"
SOURCE_EMAIL_TODAY="$(jq -r '.source_opened_today.Email // 0' <<< "${SUMMARY_JSON}")"
SOURCE_WHATSAPP_TODAY="$(jq -r '.source_opened_today.WhatsApp // 0' <<< "${SUMMARY_JSON}")"
SOURCE_MOBILE_TODAY="$(jq -r '.source_opened_today.Mobile // 0' <<< "${SUMMARY_JSON}")"
SOURCE_WEB_TODAY="$(jq -r '.source_opened_today.Web // 0' <<< "${SUMMARY_JSON}")"
SOURCE_OTHER_TODAY="$(jq -r '.source_opened_today.Other // 0' <<< "${SUMMARY_JSON}")"

# Prefer live Source classification when SQL mapped Email+Mobile+Web+WhatsApp is all zero
# but tickets exist (legacy Source field empty; real values live on Column_* ids).
if [[ -n "${REPORT_LIVE_SOURCE_JSON:-}" ]]; then
  sql_mapped=$(( SOURCE_EMAIL_ALL + SOURCE_WHATSAPP_ALL + SOURCE_MOBILE_ALL + SOURCE_WEB_ALL ))
  live_mapped="$(jq -r '(.source_all.Email//0)+(.source_all.WhatsApp//0)+(.source_all.Mobile//0)+(.source_all.Web//0)' <<< "${REPORT_LIVE_SOURCE_JSON}")"
  if [[ "${sql_mapped}" -eq 0 && "${live_mapped}" =~ ^[0-9]+$ && "${live_mapped}" -gt 0 ]] \
    || [[ "${live_mapped}" =~ ^[0-9]+$ && "${live_mapped}" -ge "${sql_mapped}" && "${TOTAL_TICKETS}" -gt 0 ]]; then
    log "Live Kissflow source overlay: email=$(jq -r '.source_all.Email // 0' <<< "${REPORT_LIVE_SOURCE_JSON}") mobile=$(jq -r '.source_all.Mobile // 0' <<< "${REPORT_LIVE_SOURCE_JSON}") (sql mapped=${sql_mapped})"
    SOURCE_EMAIL_ALL="$(jq -r '.source_all.Email // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_WHATSAPP_ALL="$(jq -r '.source_all.WhatsApp // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_MOBILE_ALL="$(jq -r '.source_all.Mobile // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_WEB_ALL="$(jq -r '.source_all.Web // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_OTHER_ALL="$(jq -r '.source_all.Other // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_EMAIL_OPEN="$(jq -r '.source_open.Email // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_WHATSAPP_OPEN="$(jq -r '.source_open.WhatsApp // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_MOBILE_OPEN="$(jq -r '.source_open.Mobile // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_WEB_OPEN="$(jq -r '.source_open.Web // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_OTHER_OPEN="$(jq -r '.source_open.Other // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_EMAIL_TODAY="$(jq -r '.source_opened_today.Email // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_WHATSAPP_TODAY="$(jq -r '.source_opened_today.WhatsApp // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_MOBILE_TODAY="$(jq -r '.source_opened_today.Mobile // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_WEB_TODAY="$(jq -r '.source_opened_today.Web // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
    SOURCE_OTHER_TODAY="$(jq -r '.source_opened_today.Other // 0' <<< "${REPORT_LIVE_SOURCE_JSON}")"
  fi
fi
SOURCE_TODAY_TOTAL="$(( SOURCE_EMAIL_TODAY + SOURCE_WHATSAPP_TODAY + SOURCE_MOBILE_TODAY + SOURCE_WEB_TODAY + SOURCE_OTHER_TODAY ))"
# Keep Today-open panel total aligned with Opened Today KPI when overlay is present.
if [[ "${OPENED_TODAY}" =~ ^[0-9]+$ && "${OPENED_TODAY}" -gt 0 ]]; then
  SOURCE_TODAY_TOTAL="${OPENED_TODAY}"
fi

# Compact All | Today-open source panel (email-safe). Built in Node (same markup as Admin UI preview)
# so jq never JSON-escapes style="..." attributes (that made Extrovis/Refex panels look unstyled).
SOURCE_BREAKDOWN_HTML="$(
  SOURCE_EMAIL_ALL="${SOURCE_EMAIL_ALL}" \
  SOURCE_WHATSAPP_ALL="${SOURCE_WHATSAPP_ALL}" \
  SOURCE_MOBILE_ALL="${SOURCE_MOBILE_ALL}" \
  SOURCE_WEB_ALL="${SOURCE_WEB_ALL}" \
  SOURCE_OTHER_ALL="${SOURCE_OTHER_ALL}" \
  SOURCE_EMAIL_TODAY="${SOURCE_EMAIL_TODAY}" \
  SOURCE_WHATSAPP_TODAY="${SOURCE_WHATSAPP_TODAY}" \
  SOURCE_MOBILE_TODAY="${SOURCE_MOBILE_TODAY}" \
  SOURCE_WEB_TODAY="${SOURCE_WEB_TODAY}" \
  SOURCE_OTHER_TODAY="${SOURCE_OTHER_TODAY}" \
  TOTAL_TICKETS="${TOTAL_TICKETS}" \
  SOURCE_TODAY_TOTAL="${SOURCE_TODAY_TOTAL}" \
  node "${REPO_ROOT}/services/engagement-pipeline/scripts/build-itsm-source-breakdown.js"
)"
[[ -n "${SOURCE_BREAKDOWN_HTML}" ]] || stop "Failed to build SourceBreakdownHtml panels."

# Kept empty on purpose — source belongs in the Ticket source panels, not inside KPI cards.
OPENED_TODAY_SOURCE_HTML=""

GENERATED_AT_DISPLAY="$(TZ='Asia/Kolkata' date +'%Y-%m-%d %H:%M IST')"

log "Rendering HTML from published template (PostgreSQL or seed fallback)"

TEMPLATE_SRC="$(mktemp)"
VARS_JSON="$(mktemp)"
trap 'rm -f "${TEMPLATE_SRC}" "${VARS_JSON}"' EXIT

report_template_load_html "${TEMPLATE_SRC}" || stop "Failed to load ITSM report template HTML."
PENDING_DETAIL_HTML=""
report_template_emphasize_users_kpi "${TEMPLATE_SRC}"

# Extrovis reports omit User Sign-in Overview (even if an older published template still has it).
if [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]] && grep -qF 'User Sign-in Overview' "${TEMPLATE_SRC}"; then
  python3 - "${TEMPLATE_SRC}" <<'PY'
import re
import sys
from pathlib import Path
path = Path(sys.argv[1])
html = path.read_text(encoding="utf-8")
# Remove from User Sign-in Overview header through the divider before Overall ITSM Ticket Summary.
pattern = re.compile(
    r'<tr>\s*<td[^>]*>\s*<div[^>]*>User Sign-in Overview</div>\s*</td>\s*</tr>'
    r'.*?'
    r'(?=<tr>\s*<td[^>]*>\s*<div[^>]*>Overall ITSM Ticket Summary</div>)',
    re.IGNORECASE | re.DOTALL,
)
updated, n = pattern.subn("", html, count=1)
if n:
    path.write_text(updated, encoding="utf-8")
PY
  log "Removed User Sign-in Overview for Extrovis process ${ITSM_PROCESS_ID}"
fi

# Older published templates may not include {{SourceBreakdownHtml}} — inject before Today's activity.
if ! grep -qF '{{SourceBreakdownHtml}}' "${TEMPLATE_SRC}"; then
  python3 - "${TEMPLATE_SRC}" <<'PY'
import sys
from pathlib import Path
path = Path(sys.argv[1])
html = path.read_text(encoding="utf-8")
mark = "{{SourceBreakdownHtml}}"
if mark in html:
    raise SystemExit(0)
needles = [
    "Today's Ticket Activity",
    "Today\u2019s Ticket Activity",
    "Users with open or recent activity",
]
inserted = False
for needle in needles:
    idx = html.find(needle)
    if idx < 0:
        continue
    tr_start = html.rfind("<tr>", 0, idx)
    if tr_start < 0:
        continue
    html = html[:tr_start] + mark + "\n" + html[tr_start:]
    inserted = True
    break
if not inserted:
    html = html.replace("</body>", mark + "\n</body>")
path.write_text(html, encoding="utf-8")
PY
  log "Injected SourceBreakdownHtml placeholder into loaded template"
fi

# Non-Refex Tech Helpdesk: SAP card and SAP agent table, including older published templates.
if [[ "${ITSM_PROCESS_ID}" == *[Ee]xtrovis* ]] && ! grep -qF '{{SapTickets}}' "${TEMPLATE_SRC}"; then
  python3 - "${TEMPLATE_SRC}" <<'PY'
import sys
from pathlib import Path
path = Path(sys.argv[1])
html = path.read_text(encoding="utf-8")
card = """<tr><td style="padding:8px 32px 8px 32px;" bgcolor="#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td bgcolor="#eef4ff" width="220" align="center" valign="top" style="background-color:#eef4ff !important; border:1px solid #d5e2f5; border-radius:8px; padding:14px 8px;">
<div style="font-size:18px; font-weight:bold; color:#1e4f8a !important;">{{SapTickets}}</div>
<div style="font-size:10px; color:#5b7ba3 !important; margin-top:4px;">SAP Tickets</div>
<div style="font-size:9px; color:#5b7ba3 !important; margin-top:2px;">Open {{SapOpenTickets}} &middot; Closed {{SapClosedTickets}}</div>
</td>
<td></td>
</tr></table>
</td></tr>
"""
table = """
<tr><td style="padding:8px 32px 6px 32px; font-size:13.5px; font-weight:bold; color:#1a1a1a !important;" bgcolor="#ffffff">SAP IT Agents</td></tr>
<tr><td style="padding:8px 32px 20px 32px;" bgcolor="#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; font-size:12.5px;">
<tr bgcolor="#1e4f8a">
<td style="padding:12px 14px; color:#ffffff !important; font-weight:bold;">User</td>
<td style="padding:12px 14px; color:#ffffff !important; font-weight:bold;" align="center">Open Tickets</td>
<td style="padding:12px 14px; color:#ffffff !important; font-weight:bold;" align="center">Closed Tickets</td>
</tr>
{{SapAgentTableHtml}}
</table></td></tr>
"""
if "{{SourceBreakdownHtml}}" in html and "{{SapTickets}}" not in html:
    html = html.replace("{{SourceBreakdownHtml}}", card + "{{SourceBreakdownHtml}}", 1)
user_at = html.find("{{UserTableHtml}}")
if user_at >= 0 and "{{SapAgentTableHtml}}" not in html:
    table_end = html.find("</table>", user_at)
    row_end = html.find("</tr>", table_end if table_end >= 0 else user_at)
    if row_end >= 0:
        insert_at = row_end + len("</tr>")
        html = html[:insert_at] + table + html[insert_at:]
path.write_text(html, encoding="utf-8")
PY
  log "Added SAP ticket card and SAP IT agent table for ${ITSM_PROCESS_ID}"
fi

# Strip leftover Opened Today source chips (source lives in Ticket source panels only).
if grep -qF '{{OpenedTodaySourceHtml}}' "${TEMPLATE_SRC}" || grep -qiF 'Source today' "${TEMPLATE_SRC}"; then
  python3 - "${TEMPLATE_SRC}" <<'PY'
import re
import sys
from pathlib import Path
path = Path(sys.argv[1])
html = path.read_text(encoding="utf-8")
html = html.replace("{{OpenedTodaySourceHtml}}", "")
html = re.sub(
    r'<div[^>]*>\s*Source today\s*</div>\s*<div[^>]*>.*?</div>\s*</div>',
    "",
    html,
    flags=re.IGNORECASE | re.DOTALL,
)
path.write_text(html, encoding="utf-8")
PY
  log "Removed source chips from Opened Today KPI card"
fi

SAP_TICKETS="${REPORT_LIVE_SAP_TICKETS:-0}"
SAP_OPEN_TICKETS="${REPORT_LIVE_SAP_OPEN:-0}"
SAP_CLOSED_TICKETS="${REPORT_LIVE_SAP_CLOSED:-0}"
SAP_AGENT_TABLE_HTML="$(jq -r '
  def esc: tostring | gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;");
  if length == 0 then
    "<tr bgcolor=\"#ffffff\"><td colspan=\"3\" bgcolor=\"#ffffff\" style=\"padding:16px 14px; border-bottom:1px solid #ececea; color:#64748b; text-align:center;\"><font color=\"#64748b\">No SAP tickets in this snapshot.</font></td></tr>"
  else
    to_entries | map(
      (if (.key % 2 == 0) then "#faf9f7" else "#ffffff" end) as $bg
      | "<tr style=\"background-color:" + $bg + ";\" bgcolor=\"" + $bg + "\">" +
        "<td bgcolor=\"" + $bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px; line-height:1.4; word-break:break-word;\"><font color=\"#1a1a1a\">" + (.value.name | esc) + "</font></td>" +
        "<td bgcolor=\"" + $bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px;\" align=\"center\"><font color=\"#1a1a1a\"><b>" + ((.value.open // 0) | tostring) + "</b></font></td>" +
        "<td bgcolor=\"" + $bg + "\" style=\"padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a; font-size:13px;\" align=\"center\"><font color=\"#1a1a1a\">" + ((.value.closed // 0) | tostring) + "</font></td>" +
        "</tr>"
    ) | join("")
  end
' <<< "${REPORT_LIVE_SAP_AGENTS_JSON:-[]}" 2>/dev/null || printf '%s' '')"
if [[ -z "${SAP_AGENT_TABLE_HTML}" ]]; then
  SAP_AGENT_TABLE_HTML='<tr bgcolor="#ffffff"><td colspan="3" bgcolor="#ffffff" style="padding:16px 14px; color:#64748b; text-align:center;"><font color="#64748b">No SAP tickets in this snapshot.</font></td></tr>'
fi

# Match Admin UI preview: template name → subject → default.
REPORT_TITLE="${TEMPLATE_NAME:-}"
if [[ -z "${REPORT_TITLE}" ]]; then
  REPORT_TITLE="${SUBJECT:-Kissflow User Engagement Report}"
fi

jq -n \
  --arg ReportTitle "${REPORT_TITLE}" \
  --arg ReportDate "${GENERATED_AT_DISPLAY}" \
  --arg SignedInUsers "${SIGNED_IN}" \
  --arg SignInRate "${SIGNIN_PCT}" \
  --arg SignedInToday "${SIGNED_IN_TODAY}" \
  --arg SignInRateToday "${SIGNIN_RATE_TODAY}" \
  --arg NeverSignedIn "${NEVER_LOGGED_IN}" \
  --arg TotalUsers "${TOTAL_USERS}" \
  --arg TotalTickets "${TOTAL_TICKETS}" \
  --arg OpenTickets "${TOTAL_OPEN}" \
  --arg ClosedTickets "${TOTAL_CLOSED}" \
  --arg SlaBreachedTotal "${SLA_BREACHED_TOTAL}" \
  --arg SlaBreachedOpen "${SLA_BREACHED_OPEN}" \
  --arg SlaBreachedClosed "${SLA_BREACHED_CLOSED}" \
  --arg OpenedToday "${OPENED_TODAY}" \
  --arg ClosedToday "${CLOSED_TODAY}" \
  --arg SourceEmailAll "${SOURCE_EMAIL_ALL}" \
  --arg SourceWhatsAppAll "${SOURCE_WHATSAPP_ALL}" \
  --arg SourceMobileAll "${SOURCE_MOBILE_ALL}" \
  --arg SourceWebAll "${SOURCE_WEB_ALL}" \
  --arg SourceEmailOpen "${SOURCE_EMAIL_OPEN}" \
  --arg SourceWhatsAppOpen "${SOURCE_WHATSAPP_OPEN}" \
  --arg SourceMobileOpen "${SOURCE_MOBILE_OPEN}" \
  --arg SourceWebOpen "${SOURCE_WEB_OPEN}" \
  --arg SourceBreakdownHtml "${SOURCE_BREAKDOWN_HTML}" \
  --arg OpenedTodaySourceHtml "${OPENED_TODAY_SOURCE_HTML}" \
  --arg UserTableHtml "${ROWS_HTML}" \
  --arg SapTickets "${SAP_TICKETS}" \
  --arg SapOpenTickets "${SAP_OPEN_TICKETS}" \
  --arg SapClosedTickets "${SAP_CLOSED_TICKETS}" \
  --arg SapAgentTableHtml "${SAP_AGENT_TABLE_HTML}" \
  --arg PendingDetailHtml "${PENDING_DETAIL_HTML}" \
  --arg ReportBody "$(
    if [[ -n "${ENTITY_FILTER}" ]]; then
      if [[ -n "${ENTITY_EMAIL_DOMAIN}" ]]; then
        printf 'Scoped to process %s · Entity = %s · users @%s. SLA Breached compares actual ticket duration against the configured SLA target from Kissflow'\''s Approval Matrix.' "${ITSM_PROCESS_ID}" "${ENTITY_FILTER_DISPLAY:-${ENTITY_FILTER}}" "${ENTITY_EMAIL_DOMAIN}"
      else
        printf 'Scoped to process %s · Entity = %s. SLA Breached compares actual ticket duration against the configured SLA target from Kissflow'\''s Approval Matrix.' "${ITSM_PROCESS_ID}" "${ENTITY_FILTER_DISPLAY:-${ENTITY_FILTER}}"
      fi
    else
      printf 'Scoped to process %s (all tickets on this process). SLA Breached compares actual ticket duration against the configured SLA target from Kissflow'\''s Approval Matrix.' "${ITSM_PROCESS_ID}"
    fi
  )" \
  '{
    ReportTitle: $ReportTitle,
    ReportDate: $ReportDate,
    SignedInUsers: $SignedInUsers,
    SignInRate: $SignInRate,
    SignedInToday: $SignedInToday,
    SignInRateToday: $SignInRateToday,
    NeverSignedIn: $NeverSignedIn,
    TotalUsers: $TotalUsers,
    TotalTickets: $TotalTickets,
    OpenTickets: $OpenTickets,
    ClosedTickets: $ClosedTickets,
    SlaBreachedTotal: $SlaBreachedTotal,
    SlaBreachedOpen: $SlaBreachedOpen,
    SlaBreachedClosed: $SlaBreachedClosed,
    OpenedToday: $OpenedToday,
    ClosedToday: $ClosedToday,
    SourceEmailAll: $SourceEmailAll,
    SourceWhatsAppAll: $SourceWhatsAppAll,
    SourceMobileAll: $SourceMobileAll,
    SourceWebAll: $SourceWebAll,
    SourceEmailOpen: $SourceEmailOpen,
    SourceWhatsAppOpen: $SourceWhatsAppOpen,
    SourceMobileOpen: $SourceMobileOpen,
    SourceWebOpen: $SourceWebOpen,
    SourceBreakdownHtml: $SourceBreakdownHtml,
    OpenedTodaySourceHtml: $OpenedTodaySourceHtml,
    UserTableHtml: $UserTableHtml,
    SapTickets: $SapTickets,
    SapOpenTickets: $SapOpenTickets,
    SapClosedTickets: $SapClosedTickets,
    SapAgentTableHtml: $SapAgentTableHtml,
    PendingDetailHtml: $PendingDetailHtml,
    ReportBody: $ReportBody
  }' > "${VARS_JSON}"

report_template_render "${OUTPUT_FILE}" "${VARS_JSON}" "${TEMPLATE_SRC}" \
  || stop "Failed to render ITSM report template."

cp "${OUTPUT_FILE}" "${LATEST_FILE}"

jq -n \
  --arg generated_at "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" \
  --arg output_file "${OUTPUT_FILE}" \
  --argjson summary "${SUMMARY_JSON}" \
  --argjson total_open "${TOTAL_OPEN}" \
  --argjson total_closed "${TOTAL_CLOSED}" '
{
  action: "RENDER_HTML_REPORT",
  generated_at: $generated_at,
  output_file: $output_file,
  mutation_performed: false,
  summary: ($summary + {total_open: $total_open, total_closed: $total_closed})
}
' > "${AUDIT_FILE}"

log "Report rendered successfully"
printf '\nOutput file:\n%s\n' "${OUTPUT_FILE}"
printf '\nLatest (stable path):\n%s\n' "${LATEST_FILE}"
printf '\nAudit record:\n%s\n' "${AUDIT_FILE}"
