'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { getPool, isDatabaseConfigured } = require('../lib/db');
const { fetchLiveAppMetrics } = require('../lib/kissflowLiveMetrics');
const { isLoggedInToday } = require('../lib/reportTimezone');
const {
  ENGAGEMENT_CACHE_TTL_MS,
  isEngagementCacheFresh,
  loadApplicationEngagementCache,
} = require('../lib/engagementCache');
const { filterDisplayablePeople } = require('../lib/dashboardDisplay');
const { isP2pApplication, loadP2pDashboard } = require('../lib/p2pDashboard');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');

const router = express.Router({ mergeParams: true });

async function sessionOrNull(req) {
  try {
    return await resolveSession(req);
  } catch {
    return null;
  }
}

const APP_ENGAGEMENT_QUERY = `
WITH app_processes AS (
  SELECT process_id
  FROM engagement_reporting.process
  WHERE environment = $1
    AND application_id = $2
    AND is_current = true
),
latest_runs AS (
  SELECT DISTINCT ON (sr.process_id)
    sr.snapshot_run_id,
    sr.process_id
  FROM engagement_reporting.snapshot_run sr
  WHERE sr.environment = $1
    AND (
      sr.application_id = $2
      OR sr.process_id IN (SELECT process_id FROM app_processes)
    )
  ORDER BY sr.process_id, sr.created_at DESC
),
latest_user_snap AS (
  SELECT snapshot_run_id, snapshot_at
  FROM engagement_reporting."user"
  WHERE environment = $1
  ORDER BY snapshot_at DESC
  LIMIT 1
),
app_member AS (
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.principal_user pu
  WHERE pu.environment = $1
    AND pu.application_id = $2
    AND pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
  UNION
  SELECT DISTINCT ia.principal_id AS user_id
  FROM engagement_reporting.item_assignment ia
  INNER JOIN latest_runs lr ON ia.snapshot_run_id = lr.snapshot_run_id
  WHERE ia.environment = $1
    AND ia.principal_type = 'USER'
    AND (
      ia.application_id = $2
      OR ia.process_id IN (SELECT process_id FROM app_processes)
    )
  UNION
  SELECT DISTINCT pu.user_id
  FROM engagement_reporting.item_assignment ia
  INNER JOIN latest_runs lr ON ia.snapshot_run_id = lr.snapshot_run_id
  INNER JOIN engagement_reporting.principal_user pu
    ON pu.environment = ia.environment
   AND pu.application_id = $2
   AND pu.principal_id = ia.principal_id
   AND pu.principal_type = ia.principal_type
   AND pu.valid_to IS NULL
  WHERE ia.environment = $1
    AND ia.principal_type = 'APP_ROLE'
    AND (
      ia.application_id = $2
      OR ia.process_id IN (SELECT process_id FROM app_processes)
    )
),
role_names AS (
  SELECT
    pu.user_id,
    array_agg(
      DISTINCT COALESCE(p.principal_name, p.principal_id)
      ORDER BY COALESCE(p.principal_name, p.principal_id)
    ) AS role_names
  FROM engagement_reporting.principal_user pu
  JOIN engagement_reporting.principal p
    ON p.environment = pu.environment
   AND p.application_id = pu.application_id
   AND p.principal_id = pu.principal_id
   AND p.principal_type = pu.principal_type
  WHERE pu.environment = $1
    AND pu.application_id = $2
    AND pu.valid_to IS NULL
    AND pu.principal_type = 'APP_ROLE'
  GROUP BY pu.user_id
),
assignment_counts AS (
  SELECT user_id, SUM(assigned)::int AS assigned, SUM(open_count)::int AS open_count,
         SUM(completed_count)::int AS completed_count, SUM(rejected_count)::int AS rejected_count
  FROM (
    SELECT
      ia.principal_id AS user_id,
      COUNT(*)::int AS assigned,
      COUNT(*) FILTER (
        WHERE i.process_status = 'InProgress'
          AND NOT (
            $2 = 'IT_Service_Management_A00'
            AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', '')))
              LIKE '%it tech reopen%'
          )
      )::int AS open_count,
      COUNT(*) FILTER (
        WHERE $2 <> 'Project_Management_Tracker_A00'
          AND (
            i.process_status = 'Completed'
            OR (
              $2 = 'IT_Service_Management_A00'
              AND i.process_status = 'InProgress'
              AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', '')))
                LIKE '%it tech reopen%'
            )
          )
      )::int AS completed_count,
      COUNT(*) FILTER (WHERE i.process_status = 'Withdrawn')::int AS rejected_count
    FROM engagement_reporting.item_assignment ia
    INNER JOIN latest_runs lr ON ia.snapshot_run_id = lr.snapshot_run_id
    INNER JOIN engagement_reporting.item i
      ON i.environment = ia.environment
     AND i.process_id = ia.process_id
     AND i.instance_id = ia.instance_id
     AND i.snapshot_at = ia.snapshot_at
    WHERE ia.environment = $1
      AND ia.principal_type = 'USER'
      AND (
        ia.application_id = $2
        OR ia.process_id IN (SELECT process_id FROM app_processes)
      )
    GROUP BY ia.principal_id
    UNION ALL
    SELECT
      pu.user_id,
      COUNT(*)::int AS assigned,
      COUNT(*) FILTER (
        WHERE i.process_status = 'InProgress'
          AND NOT (
            $2 = 'IT_Service_Management_A00'
            AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', '')))
              LIKE '%it tech reopen%'
          )
      )::int AS open_count,
      COUNT(*) FILTER (
        WHERE $2 <> 'Project_Management_Tracker_A00'
          AND (
            i.process_status = 'Completed'
            OR (
              $2 = 'IT_Service_Management_A00'
              AND i.process_status = 'InProgress'
              AND lower(trim(coalesce(i.current_step, i.source_payload->>'_current_step', '')))
                LIKE '%it tech reopen%'
            )
          )
      )::int AS completed_count,
      COUNT(*) FILTER (WHERE i.process_status = 'Withdrawn')::int AS rejected_count
    FROM engagement_reporting.item_assignment ia
    INNER JOIN latest_runs lr ON ia.snapshot_run_id = lr.snapshot_run_id
    INNER JOIN engagement_reporting.item i
      ON i.environment = ia.environment
     AND i.process_id = ia.process_id
     AND i.instance_id = ia.instance_id
     AND i.snapshot_at = ia.snapshot_at
    INNER JOIN engagement_reporting.principal_user pu
      ON pu.environment = ia.environment
     AND pu.application_id = $2
     AND pu.principal_id = ia.principal_id
     AND pu.principal_type = ia.principal_type
     AND pu.valid_to IS NULL
    WHERE ia.environment = $1
      AND ia.principal_type = 'APP_ROLE'
      AND (
        ia.application_id = $2
        OR ia.process_id IN (SELECT process_id FROM app_processes)
      )
    GROUP BY pu.user_id
    UNION ALL
    SELECT
      COALESCE(
        NULLIF(i.source_payload->'Assigned_To'->>'_id', ''),
        NULLIF(i.source_payload->'_modified_by'->>'_id', '')
      ) AS user_id,
      0::int AS assigned,
      0::int AS open_count,
      COUNT(*)::int AS completed_count,
      0::int AS rejected_count
    FROM engagement_reporting.item i
    INNER JOIN latest_runs lr ON i.snapshot_run_id = lr.snapshot_run_id
    WHERE i.environment = $1
      AND i.process_status = 'Completed'
      AND $2 = 'Project_Management_Tracker_A00'
      AND COALESCE(
        NULLIF(i.source_payload->'Assigned_To'->>'_id', ''),
        NULLIF(i.source_payload->'_modified_by'->>'_id', '')
      ) IS NOT NULL
    GROUP BY 1
  ) counts
  GROUP BY user_id
)
SELECT
  u.user_id,
  u.user_name,
  u.email,
  u.user_type,
  u.active_status,
  u.last_sign_in,
  u.ever_logged_in,
  u.source_payload,
  COALESCE(a.assigned, 0) AS assigned,
  COALESCE(a.open_count, 0) AS open_count,
  COALESCE(a.completed_count, 0) AS completed_count,
  COALESCE(a.rejected_count, 0) AS rejected_count,
  COALESCE(rn.role_names, ARRAY[]::text[]) AS role_names,
  (COALESCE(a.assigned, 0) > 0) AS has_assignment,
  (COALESCE(array_length(rn.role_names, 1), 0) > 0) AS has_app_role,
  lus.snapshot_at
FROM engagement_reporting."user" u
INNER JOIN latest_user_snap lus ON u.snapshot_run_id = lus.snapshot_run_id
INNER JOIN app_member am ON am.user_id = u.user_id
LEFT JOIN assignment_counts a ON a.user_id = u.user_id
LEFT JOIN role_names rn ON rn.user_id = u.user_id
WHERE u.environment = $1
ORDER BY COALESCE(a.assigned, 0) DESC, u.user_name ASC NULLS LAST
`;

function dbNotConfigured(res, correlationId) {
  return ok(res, correlationId, {
    items: [],
    count: 0,
    totals: {
      total_users: 0,
      active_today: 0,
      inactive: 0,
      never_logged_in: 0,
      total_assigned: 0,
      with_assignments: 0,
      with_app_role: 0,
    },
    warning: 'DATABASE_NOT_CONFIGURED',
  });
}

function normalizeEnvironment(value) {
  const lower = String(value || '').toLowerCase();
  if (lower === 'production' || lower === 'prod') return 'production';
  if (lower === 'development' || lower === 'dev') return 'development';
  return lower;
}

function isLoggedInTodayLegacy(lastSignIn) {
  return isLoggedInToday(lastSignIn);
}

function sanitizeEngagementItems(items) {
  return filterDisplayablePeople(items || [], ['user_name', 'name']).map((row) => {
    const { name, ...rest } = row;
    return { ...rest, user_name: row.user_name || name };
  });
}

function buildTotals(rows) {
  return {
    total_users: rows.length,
    active_today: rows.filter((row) => isLoggedInTodayLegacy(row.last_sign_in)).length,
    inactive: rows.filter((row) => row.last_sign_in && !isLoggedInTodayLegacy(row.last_sign_in)).length,
    never_logged_in: rows.filter((row) => !row.ever_logged_in && !row.last_sign_in).length,
    total_assigned: rows.reduce((sum, row) => sum + Number(row.assigned || 0), 0),
    with_assignments: rows.filter((row) => Number(row.assigned || 0) > 0).length,
    with_app_role: rows.filter((row) => row.has_app_role).length,
  };
}

router.get('/', async (req, res) => {
  const environment = normalizeEnvironment(req.query.environment);
  if (!environment) {
    return fail(res, req.correlationId, 'ENVIRONMENT_REQUIRED', 'Query parameter environment is required', 400);
  }

  const applicationId = req.params.applicationId;
  if (!applicationId) {
    return fail(res, req.correlationId, 'APPLICATION_ID_REQUIRED', 'Application id is required', 400);
  }

  // Procurement to Pay — MySQL users (not Kissflow engagement / not PG required).
  if (isP2pApplication(applicationId)) {
    try {
      const dash = await loadP2pDashboard({
        environment,
        period: 'all',
        entity: req.query.entity || 'all',
      });
      const items = sanitizeEngagementItems(
        (dash.users || []).map((u) => ({
          user_id: String(u.user_id),
          user_name: u.user_name,
          email: u.email || null,
          user_type: null,
          active_status: null,
          last_sign_in: u.last_sign_in || null,
          ever_logged_in: Boolean(u.last_sign_in),
          assigned: Number(u.total || 0),
          open: Number(u.open || u.pending || 0),
          completed: Number(u.closed || u.completed || 0),
          rejected: Number(u.rejected || 0),
          role_names: [],
          has_assignment: Number(u.total || 0) > 0,
          has_app_role: true,
          source_payload: {},
        })),
      );
      return ok(res, req.correlationId, {
        items,
        count: items.length,
        totals: {
          ...buildTotals(items),
          total_users: Number(dash.metrics?.total_users || items.length),
          active_today: Number(dash.metrics?.signed_in_today || 0),
        },
        generated_at: new Date().toISOString(),
        snapshot_at: dash.snapshot_at || null,
        environment,
        application_id: applicationId,
        scope: 'application',
        data_source: 'p2p_mysql',
        cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
      });
    } catch (err) {
      return fail(res, req.correlationId, err.code || 'P2P_USERS_FAILED', err.message, 500, true);
    }
  }

  if (!isDatabaseConfigured()) {
    return dbNotConfigured(res, req.correlationId);
  }

  const liveRefresh = String(req.query.refresh || '').toLowerCase() === 'live';
  const session = await sessionOrNull(req);
  // Production stub is for mirror/CEO GET only — never live Kissflow pulls.
  const realAdmin =
    Boolean(session && isAdminRole(session.role))
    && !(process.env.NODE_ENV === 'production' && session.source === 'dev_stub');
  const adminLive = realAdmin;

  const mapLiveUsers = (live) =>
    (live.users || []).map((row) => ({
      user_id: row.user_id,
      user_name: row.user_name,
      email: row.email,
      user_type: null,
      active_status: null,
      last_sign_in: row.last_sign_in,
      ever_logged_in: row.ever_logged_in,
      assigned: row.assigned || 0,
      open: row.open_count || 0,
      completed: row.completed_count || 0,
      rejected: 0,
      role_names: [],
      has_assignment: (row.assigned || 0) > 0,
      has_app_role: row.has_app_role || false,
      source_payload: {},
    }));

  const respondLive = (live, dataSource = 'live') => {
    const items = sanitizeEngagementItems(mapLiveUsers(live));
    return ok(res, req.correlationId, {
      items,
      count: items.length,
      totals: {
        ...buildTotals(items),
        open_tickets: live.metrics.open_tickets,
        closed_tickets: live.metrics.closed_tickets,
        sign_in_rate_overall: live.metrics.sign_in_rate_overall,
        sign_in_rate_today: live.metrics.sign_in_rate_today,
      },
      generated_at: live.fetched_at,
      snapshot_at: live.snapshot_at,
      environment,
      application_id: applicationId,
      scope: 'application',
      data_source: dataSource,
      cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
    });
  };

  if (liveRefresh) {
    if (!adminLive) {
      return fail(
        res,
        req.correlationId,
        'FORBIDDEN',
        'Only Admin can refresh live Kissflow engagement. Others read cache / snapshot.',
        403,
      );
    }
    try {
      const live = await fetchLiveAppMetrics(environment, applicationId, { persistCache: true });
      return respondLive(live, 'live');
    } catch (liveErr) {
      return fail(
        res,
        req.correlationId,
        liveErr.code || 'LIVE_ENGAGEMENT_FAILED',
        liveErr.message || 'Live Kissflow refresh failed',
        liveErr.status || 502,
        true,
      );
    }
  }

  try {
    const { rows } = await getPool().query(APP_ENGAGEMENT_QUERY, [environment, applicationId]);
    if (rows.length) {
      const snapshotAt = rows[0]?.snapshot_at || null;
      const items = sanitizeEngagementItems(
        rows.map((row) => ({
          user_id: row.user_id,
          user_name: row.user_name,
          email: row.email,
          user_type: row.user_type,
          active_status: row.active_status,
          last_sign_in: row.last_sign_in,
          ever_logged_in: row.ever_logged_in,
          assigned: row.assigned,
          open: row.open_count,
          completed: row.completed_count,
          rejected: row.rejected_count,
          role_names: row.role_names || [],
          has_assignment: row.has_assignment,
          has_app_role: row.has_app_role,
          source_payload: row.source_payload,
        })),
      );

      return ok(res, req.correlationId, {
        items,
        count: items.length,
        totals: buildTotals(items),
        generated_at: new Date().toISOString(),
        snapshot_at: snapshotAt,
        environment,
        application_id: applicationId,
        scope: 'application',
        data_source: 'snapshot',
        cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
      });
    }

    // No ingest snapshot — use application engagement_cache (2h) before hitting Kissflow.
    const cached = await loadApplicationEngagementCache(getPool(), environment, applicationId);
    if (isEngagementCacheFresh(cached)) {
      const items = sanitizeEngagementItems(cached.items || []);
      return ok(res, req.correlationId, {
        items,
        count: items.length,
        totals: { ...(cached.totals || {}), ...buildTotals(items) },
        generated_at: cached.fetched_at,
        snapshot_at: cached.snapshot_at || cached.fetched_at,
        environment,
        application_id: applicationId,
        scope: 'application',
        data_source: 'cache',
        cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
        hint: 'Serving cached engagement (< 1h). Use Refresh for a live Kissflow pull.',
      });
    }

    // Cache missing or stale — Admin may live-pull; everyone else stays on stale cache / empty.
    if (adminLive) {
      try {
        const live = await fetchLiveAppMetrics(environment, applicationId, { persistCache: true });
        return respondLive(live, cached ? 'live_stale_refresh' : 'live_bootstrap');
      } catch (liveErr) {
        if (cached?.items?.length) {
          return ok(res, req.correlationId, {
            items: cached.items,
            count: cached.items.length,
            totals: cached.totals || buildTotals([]),
            generated_at: cached.fetched_at,
            snapshot_at: cached.snapshot_at || cached.fetched_at,
            environment,
            application_id: applicationId,
            scope: 'application',
            data_source: 'cache_stale',
            warning: `Live refresh failed (${liveErr.message}); showing stale cache.`,
            cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
          });
        }
        return ok(res, req.correlationId, {
          items: [],
          count: 0,
          totals: buildTotals([]),
          generated_at: new Date().toISOString(),
          environment,
          application_id: applicationId,
          scope: 'application',
          data_source: 'empty',
          hint:
            liveErr.message ||
            'No engagement data yet. Connect bootstrap syncs fields + related users once; Admin Refresh retries live pull.',
        });
      }
    }

    if (cached?.items?.length) {
      return ok(res, req.correlationId, {
        items: cached.items,
        count: cached.items.length,
        totals: cached.totals || buildTotals([]),
        generated_at: cached.fetched_at,
        snapshot_at: cached.snapshot_at || cached.fetched_at,
        environment,
        application_id: applicationId,
        scope: 'application',
        data_source: 'cache_stale',
        hint: 'Serving stale engagement cache. Admin Refresh pulls live Kissflow.',
        cache_ttl_ms: ENGAGEMENT_CACHE_TTL_MS,
      });
    }
    return ok(res, req.correlationId, {
      items: [],
      count: 0,
      totals: buildTotals([]),
      generated_at: new Date().toISOString(),
      environment,
      application_id: applicationId,
      scope: 'application',
      data_source: 'empty',
      hint: 'No engagement data yet. Mirror sync or Admin Refresh will populate this list.',
    });
  } catch (err) {
    if (err.code === '42P01') {
      return ok(res, req.correlationId, {
        items: [],
        count: 0,
        totals: buildTotals([]),
        warning: 'SCHEMA_NOT_MIGRATED',
      });
    }
    if (err.code === 'DATABASE_NOT_CONFIGURED') {
      return dbNotConfigured(res, req.correlationId);
    }
    return fail(res, req.correlationId, 'ENGAGEMENT_LIST_FAILED', err.message, 500, true);
  }
});

module.exports = router;
