'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { isDatabaseConfigured } = require('../lib/db');
const { resolveSession } = require('../lib/session');
const { isAdminRole, isAnalyticsRole } = require('../lib/platformUsers');
const {
  listDeployRequests,
  getDeployRequest,
  createDeployRequest,
  markReviewed,
  markDeployState,
} = require('../lib/deployRequests');
const { resolveMainCommit, startApprovedDeploy, readBuildStatus } = require('../lib/deployExecutor');

const router = express.Router();

async function requireSession(req, res) {
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  if (isAnalyticsRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Analytics users cannot manage deploys', 403);
    return null;
  }
  return session;
}

async function requireAdmin(req, res) {
  const session = await requireSession(req, res);
  if (!session) return null;
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can approve deploys', 403);
    return null;
  }
  return session;
}

function dbReady(req, res) {
  if (isDatabaseConfigured()) return true;
  fail(res, req.correlationId, 'DATABASE_NOT_CONFIGURED', 'PostgreSQL is required', 503);
  return false;
}

async function refreshDeploying(row) {
  if (!row || row.status !== 'DEPLOYING' || !row.cloud_build_id) return row;
  try {
    const build = await readBuildStatus(row.cloud_build_id);
    if (!build?.status) return row;
    if (build.status === 'SUCCESS') {
      return markDeployState(row.id, { status: 'DEPLOYED', deployed: true });
    }
    if (['FAILURE', 'TIMEOUT', 'CANCELLED', 'EXPIRED'].includes(build.status)) {
      return markDeployState(row.id, {
        status: 'DEPLOY_FAILED',
        deployError: `Cloud Build ${build.status}`,
      });
    }
  } catch (err) {
    console.warn('[deploy-request] status refresh failed:', err.message || err);
  }
  return row;
}

router.get('/', async (req, res) => {
  if (!dbReady(req, res)) return;
  if (!(await requireSession(req, res))) return;
  try {
    const items = await listDeployRequests({ limit: req.query.limit });
    const refreshed = [];
    for (const item of items) refreshed.push(await refreshDeploying(item));
    return ok(res, req.correlationId, { items: refreshed });
  } catch (err) {
    return fail(res, req.correlationId, 'DEPLOY_REQUESTS_FAILED', err.message, 500, true);
  }
});

router.get('/preview', async (req, res) => {
  if (!(await requireSession(req, res))) return;
  try {
    const resolved = await resolveMainCommit(req.query.commit_sha || 'main');
    return ok(res, req.correlationId, resolved);
  } catch (err) {
    return fail(res, req.correlationId, err.code || 'GITHUB_LOOKUP_FAILED', err.message, 400);
  }
});

router.post('/', async (req, res) => {
  if (!dbReady(req, res)) return;
  const session = await requireSession(req, res);
  if (!session) return;
  try {
    const resolved = await resolveMainCommit(req.body?.commit_sha || 'main');
    const created = await createDeployRequest({
      target: req.body?.target,
      commitSha: resolved.short_sha,
      changeSummary: req.body?.change_summary || resolved.message,
      reason: req.body?.reason,
      session,
    });
    return ok(res, req.correlationId, created);
  } catch (err) {
    const status = err.code === 'DEPLOY_REQUEST_OPEN' ? 409 : 400;
    return fail(res, req.correlationId, err.code || 'DEPLOY_REQUEST_INVALID', err.message, status);
  }
});

router.post('/:id/reject', async (req, res) => {
  if (!dbReady(req, res)) return;
  const session = await requireAdmin(req, res);
  if (!session) return;
  try {
    const updated = await markReviewed(req.params.id, {
      status: 'REJECTED',
      session,
      note: req.body?.review_note,
    });
    if (!updated) return fail(res, req.correlationId, 'DEPLOY_REQUEST_NOT_PENDING', 'Only a pending request can be rejected', 409);
    return ok(res, req.correlationId, updated);
  } catch (err) {
    return fail(res, req.correlationId, 'DEPLOY_REJECT_FAILED', err.message, 500, true);
  }
});

router.post('/:id/approve', async (req, res) => {
  if (!dbReady(req, res)) return;
  const session = await requireAdmin(req, res);
  if (!session) return;
  try {
    const current = await getDeployRequest(req.params.id);
    if (!current) return fail(res, req.correlationId, 'DEPLOY_REQUEST_NOT_FOUND', 'Deploy request not found', 404);
    if (current.status !== 'PENDING' && current.status !== 'DEPLOY_FAILED') {
      return fail(res, req.correlationId, 'DEPLOY_REQUEST_NOT_PENDING', 'Only a pending or failed request can be approved', 409);
    }
    const approved = current.status === 'PENDING'
      ? await markReviewed(req.params.id, { status: 'APPROVED', session, note: req.body?.review_note })
      : current;
    if (!approved) {
      return fail(res, req.correlationId, 'DEPLOY_REQUEST_NOT_PENDING', 'Only a pending request can be approved', 409);
    }
    await markDeployState(approved.id, { status: 'DEPLOYING' });
    try {
      const started = await startApprovedDeploy({
        target: approved.target,
        commitSha: approved.commit_sha,
      });
      const deploying = await markDeployState(approved.id, {
        status: 'DEPLOYING',
        cloudBuildId: started.build_id,
      });
      return ok(res, req.correlationId, deploying);
    } catch (err) {
      const failed = await markDeployState(approved.id, {
        status: 'DEPLOY_FAILED',
        deployError: err.message || String(err),
      });
      return ok(res, req.correlationId, failed);
    }
  } catch (err) {
    return fail(res, req.correlationId, 'DEPLOY_APPROVE_FAILED', err.message, 500, true);
  }
});

module.exports = router;
