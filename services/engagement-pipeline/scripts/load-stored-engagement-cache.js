'use strict';

const { execFileSync } = require('child_process');

function sqlLiteral(value) {
  return String(value || '').replace(/'/g, "''");
}

function pgConn() {
  return `host=${process.env.PGHOST || 'localhost'} port=${process.env.PGPORT || '5432'} dbname=${process.env.PGDATABASE || 'engagement_reporting'} user=${process.env.PGUSER || 'postgres'}`;
}

function loadStoredEngagementCache(applicationId, environment = process.env.ENVIRONMENT || 'production') {
  const appId = String(applicationId || '').trim();
  if (!appId) return null;
  const sql = `
    SELECT COALESCE(source_payload->'engagement_cache', 'null'::jsonb)::text
    FROM engagement_reporting.application
    WHERE environment = '${sqlLiteral(environment)}'
      AND application_id = '${sqlLiteral(appId)}'
      AND is_current = true
    LIMIT 1
  `;
  const raw = execFileSync('psql', [pgConn(), '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 96 * 1024 * 1024,
  }).trim();
  if (!raw || raw === 'null') return null;
  return JSON.parse(raw);
}

function recordProcessId(record) {
  return String(record?.kf_process_id || record?.process_id || '').trim();
}

function storedRecordAsRaw(record) {
  const status = String(record?.status_raw || record?.status || '').trim();
  return {
    ...record,
    _id: record?.instance_id || record?.id,
    _status: status,
    Status: status,
    _created_at: record?.created_at || null,
    _modified_at: record?.modified_at || null,
    _completed_at: record?.closed_at || null,
    Entity: record?.entity || record?.employee_entity || '',
    entity: record?.entity || record?.entity_key || '',
    Company: record?.company || record?.company_name || '',
    Entity_Code: record?.entity_key || record?.company_key || '',
    Project_ID: record?.project_id || record?.project_key || '',
    Website_and_form: record?.website || record?.website_name || '',
    Source: record?.source || '',
    sap: record?.sap,
    SAP: record?.sap,
    form_status: record?.form_status || '',
    Stages: record?.form_status || '',
    Closure_Time: record?.closure_minutes || record?.sla_minutes || '',
    sla_minutes: record?.sla_minutes,
    closure_minutes: record?.closure_minutes,
    tat_minutes: record?.tat_minutes,
    sla_breached: record?.sla_breached || '',
  };
}

module.exports = {
  loadStoredEngagementCache,
  recordProcessId,
  storedRecordAsRaw,
};
