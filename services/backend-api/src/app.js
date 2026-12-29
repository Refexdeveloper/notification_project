'use strict';

const path = require('path');
const express = require('express');
const cors = require('cors');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { correlationMiddleware } = require('./middleware/correlation');
const { resolveCorsOptions } = require('./lib/cors');
const { ok, fail } = require('./lib/envelope');
const { initDatabase, isDatabaseConfigured } = require('./lib/db');
const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const applicationsRoutes = require('./routes/applications');
const engagementRoutes = require('./routes/engagement');
const templatesRoutes = require('./routes/templates');
const schedulesRoutes = require('./routes/schedules');
const usersRoutes = require('./routes/users');
const historyRoutes = require('./routes/history');
const deliveryHistoryRoutes = require('./routes/deliveryHistory');
const dashboardRoutes = require('./routes/dashboard');
const fieldsRoutes = require('./routes/fields');
const platformUsersRoutes = require('./routes/platformUsers');
const opsRoutes = require('./routes/ops');
const settingsSmtpRoutes = require('./routes/settingsSmtp');
const settingsKissflowRoutes = require('./routes/settingsKissflow');
const settingsMigrationsRoutes = require('./routes/settingsMigrations');
const accessInventoryRoutes = require('./routes/accessInventory');
const externalApisRoutes = require('./routes/externalApis');
const databaseRoutes = require('./routes/database');
const commentMailRoutes = require('./routes/commentMail');
const refexoneUserListRoutes = require('./routes/refexoneUserList');
const followupReminderRoutes = require('./routes/followupReminders');
const deployRequestRoutes = require('./routes/deployRequests');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors(resolveCorsOptions()));
  app.use(express.json({ limit: '2mb' }));
  app.use(correlationMiddleware);
  app.use(async (req, res, next) => {
    if (!isDatabaseConfigured()) return next();
    if (req.path === '/api/v1/health' || req.path === '/') return next();
    try {
      await initDatabase();
      return next();
    } catch (err) {
      return fail(res, req.correlationId, 'DATABASE_UNAVAILABLE', err.message, 503, true);
    }
  });

  const api = express.Router();
  api.use(healthRoutes);
  api.use('/auth', authRoutes);
  api.use('/users', usersRoutes);
  api.use('/platform-users', platformUsersRoutes);
  api.use('/settings', settingsSmtpRoutes);
  api.use('/settings', settingsKissflowRoutes);
  api.use('/settings', settingsMigrationsRoutes);
  api.use('/access', accessInventoryRoutes);
  api.use('/external-apis', externalApisRoutes);
  api.use('/ops', opsRoutes);
  api.use('/applications', applicationsRoutes);
  api.use('/applications/:applicationId/engagement', engagementRoutes);
  api.use('/applications/:applicationId/templates', templatesRoutes);
  api.use('/applications/:applicationId/schedules', schedulesRoutes);
  api.use('/applications/:applicationId/processes/:processId/fields', fieldsRoutes);
  api.use('/applications/:applicationId/history', historyRoutes);
  api.use('/history', deliveryHistoryRoutes);
  api.use('/dashboard', dashboardRoutes);
  api.use('/database', databaseRoutes);
  api.use('/comment-mail', commentMailRoutes);
  api.use('/refexone-user-list', refexoneUserListRoutes);
  api.use('/followup-reminders', followupReminderRoutes);
  api.use('/deploy-requests', deployRequestRoutes);

  app.use('/api/v1', api);

  app.get('/', (req, res) => {
    ok(res, req.correlationId, {
      service: 'refex-backend-api',
      version: 'v1',
      health: '/api/v1/health',
      ready: '/api/v1/ready',
      session: '/api/v1/auth/session',
      applications: '/api/v1/applications',
      note: 'OpenAPI routes live under /api/v1. Use the Admin UI for configuration.',
    });
  });

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      correlation_id: req.correlationId || 'unknown',
      error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` },
    });
  });

  return app;
}

module.exports = { createApp };
