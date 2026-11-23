'use strict';

const express = require('express');
const { ok, fail } = require('../lib/envelope');
const { resolveSession } = require('../lib/session');
const { isAdminRole } = require('../lib/platformUsers');
const { readCommentMailDirectory, saveCommentMailDirectory } = require('../lib/commentMailDirectory');

const router = express.Router();

function serviceToken(req) {
  const header = String(req.get('x-api-key') || '').trim();
  const expected = String(process.env.COMMENT_MAIL_DIRECTORY_TOKEN || process.env.COMMENT_MAIL_API_KEY || '').trim();
  return Boolean(expected) && header === expected;
}

async function requireAdmin(req, res) {
  if (serviceToken(req)) return { source: 'service' };
  const session = await resolveSession(req);
  if (!session) {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in required', 401);
    return null;
  }
  if (process.env.NODE_ENV === 'production' && session.source === 'dev_stub') {
    fail(res, req.correlationId, 'UNAUTHENTICATED', 'Sign in with an Admin account', 401);
    return null;
  }
  if (!isAdminRole(session.role)) {
    fail(res, req.correlationId, 'FORBIDDEN', 'Only Admin users can manage comment mail', 403);
    return null;
  }
  return session;
}

router.get('/directory', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const loaded = await readCommentMailDirectory();
  return ok(res, req.correlationId, loaded);
});

router.put('/directory', async (req, res) => {
  const session = await requireAdmin(req, res);
  if (!session) return;
  if (session.source === 'service') {
    return fail(res, req.correlationId, 'FORBIDDEN', 'The mail service can read this list, not change it', 403);
  }
  try {
    const directory = await saveCommentMailDirectory(req.body?.directory || req.body);
    return ok(res, req.correlationId, { directory, source: 'saved' });
  } catch (err) {
    const code = err.code === 'DATABASE_NOT_CONFIGURED' ? 503 : 500;
    return fail(res, req.correlationId, 'COMMENT_MAIL_SAVE_FAILED', err.message, code, code === 503);
  }
});

module.exports = router;
