'use strict';

const { getPool } = require('./db');

const TARGETS = new Set(['backend-api', 'admin-ui', 'schedule-runner', 'backend-and-admin', 'all']);
const OPEN_STATUSES = new Set(['PENDING', 'APPROVED', 'DEPLOYING']);

function normalizeTarget(value) {
  const target = String(value || '').trim();
  return TARGETS.has(target) ? target : '';
}

function normalizeSha(value) {
  const sha = String(value || '').trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(sha)) return '';
  return sha;
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.deploy_request_id,
    target: row.target,
    commit_sha: row.commit_sha,
    change_summary: row.change_summary,
    reason: row.reason,
    status: row.status,
    requested_by_email: row.requested_by_email,
    requested_by_name: row.requested_by_name,
    requested_at: row.requested_at,
    reviewed_by_email: row.reviewed_by_email,
    reviewed_by_name: row.reviewed_by_name,
    reviewed_at: row.reviewed_at,
    review_note: row.review_note,
    cloud_build_id: row.cloud_build_id,
    deploy_error: row.deploy_error,
    deployed_at: row.deployed_at,
  };
}

async function listDeployRequests({ limit = 50 } = {}) {
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const { rows } = await getPool().query(
    `SELECT deploy_request_id::text, target, commit_sha, change_summary, reason, status,
            requested_by_email, requested_by_name, requested_at,
            reviewed_by_email, reviewed_by_name, reviewed_at, review_note,
            cloud_build_id, deploy_error, deployed_at
     FROM engagement_reporting.deploy_request
     ORDER BY requested_at DESC
     LIMIT $1`,
    [cap],
  );
  return rows.map(mapRow);
}

async function getDeployRequest(id) {
  const { rows } = await getPool().query(
    `SELECT deploy_request_id::text, target, commit_sha, change_summary, reason, status,
            requested_by_email, requested_by_name, requested_at,
            reviewed_by_email, reviewed_by_name, reviewed_at, review_note,
            cloud_build_id, deploy_error, deployed_at
     FROM engagement_reporting.deploy_request
     WHERE deploy_request_id = $1::uuid
     LIMIT 1`,
    [id],
  );
  return mapRow(rows[0]);
}

async function createDeployRequest({ target, commitSha, changeSummary, reason, session }) {
  const cleanTarget = normalizeTarget(target);
  const sha = normalizeSha(commitSha);
  const summary = String(changeSummary || '').trim();
  if (!cleanTarget) {
    const err = new Error('Choose a deploy target');
    err.code = 'INVALID_TARGET';
    throw err;
  }
  if (!sha) {
    const err = new Error('Commit SHA must be 7 to 40 hex characters');
    err.code = 'INVALID_SHA';
    throw err;
  }
  if (summary.length < 8) {
    const err = new Error('Describe the changes being deployed');
    err.code = 'INVALID_SUMMARY';
    throw err;
  }
  const { rows: open } = await getPool().query(
    `SELECT deploy_request_id
     FROM engagement_reporting.deploy_request
     WHERE status = ANY($1::text[])
     LIMIT 1`,
    [Array.from(OPEN_STATUSES)],
  );
  if (open.length) {
    const err = new Error('A deploy request is already waiting or running');
    err.code = 'DEPLOY_REQUEST_OPEN';
    throw err;
  }
  const { rows } = await getPool().query(
    `INSERT INTO engagement_reporting.deploy_request (
       target, commit_sha, change_summary, reason,
       requested_by_email, requested_by_name
     ) VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING deploy_request_id::text, target, commit_sha, change_summary, reason, status,
               requested_by_email, requested_by_name, requested_at,
               reviewed_by_email, reviewed_by_name, reviewed_at, review_note,
               cloud_build_id, deploy_error, deployed_at`,
    [
      cleanTarget,
      sha,
      summary.slice(0, 4000),
      String(reason || '').trim().slice(0, 1000),
      session.email,
      session.display_name || session.email,
    ],
  );
  return mapRow(rows[0]);
}

async function markReviewed(id, { status, session, note }) {
  const { rows } = await getPool().query(
    `UPDATE engagement_reporting.deploy_request
     SET status = $2,
         reviewed_by_email = $3,
         reviewed_by_name = $4,
         reviewed_at = now(),
         review_note = $5
     WHERE deploy_request_id = $1::uuid
       AND status = 'PENDING'
     RETURNING deploy_request_id::text, target, commit_sha, change_summary, reason, status,
               requested_by_email, requested_by_name, requested_at,
               reviewed_by_email, reviewed_by_name, reviewed_at, review_note,
               cloud_build_id, deploy_error, deployed_at`,
    [id, status, session.email, session.display_name || session.email, String(note || '').trim().slice(0, 1000) || null],
  );
  return mapRow(rows[0]);
}

async function markDeployState(id, { status, cloudBuildId = null, deployError = null, deployed = false }) {
  const { rows } = await getPool().query(
    `UPDATE engagement_reporting.deploy_request
     SET status = $2,
         cloud_build_id = COALESCE($3, cloud_build_id),
         deploy_error = $4,
         deployed_at = CASE WHEN $5 THEN now() ELSE deployed_at END
     WHERE deploy_request_id = $1::uuid
     RETURNING deploy_request_id::text, target, commit_sha, change_summary, reason, status,
               requested_by_email, requested_by_name, requested_at,
               reviewed_by_email, reviewed_by_name, reviewed_at, review_note,
               cloud_build_id, deploy_error, deployed_at`,
    [id, status, cloudBuildId, deployError, deployed],
  );
  return mapRow(rows[0]);
}

module.exports = {
  TARGETS,
  normalizeTarget,
  normalizeSha,
  listDeployRequests,
  getDeployRequest,
  createDeployRequest,
  markReviewed,
  markDeployState,
};
