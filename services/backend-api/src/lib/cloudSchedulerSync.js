'use strict';

const GCP_PROJECT = process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'master-diorama-489103-u2';
const GCP_REGION = process.env.GCP_REGION || 'asia-south1';
const SCHEDULE_RUNNER_URL = String(process.env.SCHEDULE_RUNNER_URL || '').trim().replace(/\/$/, '');
const BACKEND_API_URL = String(
  process.env.BACKEND_URL || process.env.BACKEND_API_URL || 'https://refex-backend-api-645830234926.asia-south1.run.app',
).trim().replace(/\/$/, '');
const INCREMENTAL_SYNC_TOKEN =
  process.env.INCREMENTAL_SYNC_TOKEN || `refex-incremental-sync-${GCP_PROJECT}`;
const SCHEDULER_SA =
  process.env.SCHEDULER_SA || 'aasik-refex-report-scheduler@master-diorama-489103-u2.iam.gserviceaccount.com';

async function getAccessToken() {
  if (!process.env.K_SERVICE && !process.env.GOOGLE_CLOUD_PROJECT) {
    return null;
  }
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' } },
  );
  if (!res.ok) {
    throw new Error(`Metadata token failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.access_token;
}

/**
 * Live Cloud Scheduler job names keyed by PostgreSQL schedule UUID.
 * Admin UI sync must update these jobs — never create a second ne-schedule-* twin.
 */
const SCHEDULE_CLOUD_JOB_NAMES = {
  '55555555-5555-4555-8555-555555555555': 'sch-refex-itsm-daily',
  '18e6c3a0-df09-473e-9c52-8993b7b1ea9b': 'ne-schedule-18e6c3a0-df09-473e-9c52-8993b7b1ea9b',
  'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2': 'ne-schedule-d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2',
  'c922425f-3ac2-4236-92ec-001b36b07a11': 'ne-schedule-c922425f-3ac2-4236-92ec-001b36b07a11',
  '99999999-9999-4999-8999-999999999999': 'sch-refex-pm-daily',
  '409a2a2b-499c-4222-9750-4bfe13a741cc': 'ne-schedule-409a2a2b-499c-4222-9750-4bfe13a741cc',
  'e7a22909-59b9-422a-84fc-95ad5a49b8d6': 'ne-schedule-e7a22909-59b9-422a-84fc-95ad5a49b8d6',
  'd4cc8f6d-c3da-4bc2-9f9b-ca0ae159fffe': 'sch-refex-travel-daily',
  'c5c3cc0c-2702-4018-a9eb-10fea3bde379': 'sch-refex-travel-daily-refex',
  'd0e1f2a3-b4c5-4d6e-9f2a-3b4c5d6e7f80': 'sch-refex-travel-desk-refex',
  'e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4': 'sch-ril-rmc-travel-daily',
  'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4': 'sch-ril-rmc-expense-daily',
  'd4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4': 'sch-ril-rmc-pm-daily',
  'f4f4f4f4-f4f4-4f4f-8f4f-f4f4f4f4f4f4': 'sch-rmc-lead-daily',
  '3475b0d0-f9d6-472f-b1e6-387e82066cb3': 'ne-schedule-3475b0d0-f9d6-472f-b1e6-387e82066cb3',
  'dddd1111-1111-4111-8111-111111111001': 'sch-refex-lead-prod-3i',
  'dddd1111-1111-4111-8111-111111111002': 'sch-refex-lead-prod-modepro',
  'dddd1111-1111-4111-8111-111111111003': 'sch-refex-lead-prod-adonis',
  'dddd1111-1111-4111-8111-111111111004': 'sch-refex-lead-prod-refex-mobility',
};

function knownCloudJobName(scheduleId) {
  return SCHEDULE_CLOUD_JOB_NAMES[String(scheduleId || '').toLowerCase()] || null;
}

function jobNameFor(scheduleId, legacySchedulerId) {
  const known = knownCloudJobName(scheduleId);
  if (known) return known;
  if (legacySchedulerId && legacySchedulerId !== 'null') {
    return legacySchedulerId;
  }
  return `ne-schedule-${String(scheduleId).toLowerCase().slice(0, 36)}`;
}

function presyncJobNameFor(scheduleId) {
  const sid = String(scheduleId || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 28);
  return `ne-presync-${sid || 'schedule'}`;
}

function readinessJobNameFor(scheduleId) {
  const sid = String(scheduleId || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 26);
  return `ne-ready-${sid || 'schedule'}`;
}

/**
 * Shift a 5-field cron expression back by `hours` (default 2) for mail T-2h pre-sync.
 * Supports common forms: "M H * * *", "M H * * D", "M H/…".
 */
function shiftCronHoursBack(cronExpression, hours = 2) {
  const parts = String(cronExpression || '').trim().split(/\s+/);
  if (parts.length < 5) return null;
  const minute = parts[0];
  const hourField = parts[1];
  if (!/^\d+$/.test(hourField)) {
    // Ranges / lists / steps — keep minute, use hour-2 when single hour list of one value
    if (/^\d+(,\d+)*$/.test(hourField)) {
      const shifted = hourField.split(',').map((h) => {
        const n = (Number(h) - hours + 24) % 24;
        return String(n);
      });
      return [minute, shifted.join(','), ...parts.slice(2)].join(' ');
    }
    return null;
  }
  const hour = (Number(hourField) - hours + 24) % 24;
  return [minute, String(hour), ...parts.slice(2)].join(' ');
}

/**
 * Shift a 5-field cron back by `minutes` (default 10) for mail readiness check.
 * Only supports numeric minute + numeric hour (or comma-separated hours).
 */
function shiftCronMinutesBack(cronExpression, minutes = 10) {
  const parts = String(cronExpression || '').trim().split(/\s+/);
  if (parts.length < 5) return null;
  const minuteField = parts[0];
  const hourField = parts[1];
  if (!/^\d+$/.test(minuteField)) return null;

  const shiftOne = (hourStr) => {
    if (!/^\d+$/.test(hourStr)) return null;
    let minute = Number(minuteField) - minutes;
    let hour = Number(hourStr);
    while (minute < 0) {
      minute += 60;
      hour = (hour - 1 + 24) % 24;
    }
    return { minute, hour };
  };

  if (/^\d+$/.test(hourField)) {
    const shifted = shiftOne(hourField);
    if (!shifted) return null;
    return [String(shifted.minute), String(shifted.hour), ...parts.slice(2)].join(' ');
  }

  if (/^\d+(,\d+)*$/.test(hourField)) {
    const hours = hourField.split(',');
    const shiftedHours = [];
    let minuteOut = null;
    for (const h of hours) {
      const shifted = shiftOne(h);
      if (!shifted) return null;
      minuteOut = shifted.minute;
      shiftedHours.push(String(shifted.hour));
    }
    return [String(minuteOut), shiftedHours.join(','), ...parts.slice(2)].join(' ');
  }

  return null;
}

/** Stable Cloud Scheduler job names for apps created before PostgreSQL schedule IDs. */
function resolveLegacySchedulerId(applicationId, entityFilter) {
  const app = String(applicationId || '');
  const entity = String(entityFilter || '').trim().toLowerCase();
  if (app === 'Expense_and_Travel_Management_A00') {
    if (entity === 'ril_rmc' || entity === 'rilrmc') return 'sch-ril-rmc-travel-daily';
    if (entity === 'refex') return 'sch-refex-travel-daily-refex';
    if (entity === 'venwind' || !entity || entity === 'all') return 'sch-refex-travel-daily';
  }
  if (app === 'IT_Service_Management_A00') {
    if (entity === 'extrovis') return 'ne-schedule-18e6c3a0-df09-473e-9c52-8993b7b1ea9b';
    if (entity === 'kavispharma' || entity === 'kavis') {
      return 'ne-schedule-d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2';
    }
    if (entity === 'modepro') return 'ne-schedule-c922425f-3ac2-4236-92ec-001b36b07a11';
    if (!entity) return 'sch-refex-itsm-daily';
    return null;
  }
  if (app === 'Project_Management_Tracker_A00') {
    if (entity === 'ril_rmc' || entity === 'rilrmc') return 'sch-ril-rmc-pm-daily';
    return 'sch-refex-pm-daily';
  }
  if (app === 'EMS_001_A00') {
    if (entity === 'ril_rmc' || entity === 'rilrmc') return 'sch-ril-rmc-expense-daily';
    return 'ne-schedule-e7a22909-59b9-422a-84fc-95ad5a49b8d6';
  }
  if (app === 'Lead_Trcaker_A00') {
    if (entity === 'ril_rmc' || entity === 'rilrmc' || entity === 'rmc') return 'sch-rmc-lead-daily';
    if (entity === '3imedtech' || entity === '3i') return 'sch-refex-lead-prod-3i';
    if (entity === 'modepro') return 'sch-refex-lead-prod-modepro';
    if (entity === 'adonis') return 'sch-refex-lead-prod-adonis';
    if (entity === 'refex mobility' || entity === 'refexmobility') return 'sch-refex-lead-prod-refex-mobility';
    if (entity === 'venwind') return 'ne-schedule-3475b0d0-f9d6-472f-b1e6-387e82066cb3';
  }
  return null;
}

async function schedulerFetch(path, { method = 'GET', body, token }) {
  const res = await fetch(`https://cloudscheduler.googleapis.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data.error?.message || text || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.error?.status || 'SCHEDULER_API_ERROR';
    throw err;
  }
  return data;
}

async function syncScheduleCloudJob(row) {
  if (!SCHEDULE_RUNNER_URL) {
    return {
      ok: false,
      skipped: true,
      reason: 'SCHEDULE_RUNNER_URL not configured on backend-api',
    };
  }

  const token = await getAccessToken();
  if (!token) {
    return {
      ok: false,
      skipped: true,
      reason: 'Not running on GCP — run ops/runbooks/32-provision-schedulers-from-postgresql.sh sync locally',
    };
  }

  const scheduleId = row.id;
  const cron = row.cron_expression;
  const timezone = row.timezone || 'Asia/Kolkata';
  const isActive = Boolean(row.is_active);
  const legacyId = row.legacy_scheduler_id || null;
  const jobName = jobNameFor(scheduleId, legacyId);
  const parent = `projects/${GCP_PROJECT}/locations/${GCP_REGION}`;
  const jobResource = `${parent}/jobs/${jobName}`;
  const uri = `${SCHEDULE_RUNNER_URL}/?schedule_id=${encodeURIComponent(scheduleId)}`;

  const jobBody = {
    name: jobResource,
    schedule: cron,
    timeZone: timezone,
    // Ingest+render can exceed the 180s default; align with schedule-runner timeout.
    attemptDeadline: '1800s',
    httpTarget: {
      uri,
      httpMethod: 'GET',
      oidcToken: {
        serviceAccountEmail: SCHEDULER_SA,
        audience: SCHEDULE_RUNNER_URL,
      },
    },
  };

  let action = 'updated';
  try {
    await schedulerFetch(`${jobResource}`, { method: 'GET', token });
    await schedulerFetch(
      `${jobResource}?updateMask=schedule,timeZone,httpTarget,attemptDeadline`,
      {
        method: 'PATCH',
        body: jobBody,
        token,
      },
    );
  } catch (err) {
    if (err.status === 404) {
      // Job id comes from body.name (.../jobs/{jobId}). Do not pass ?jobId= —
      // Cloud Scheduler v1 rejects that query parameter.
      await schedulerFetch(`${parent}/jobs`, {
        method: 'POST',
        body: jobBody,
        token,
      });
      action = 'created';
    } else {
      throw err;
    }
  }

  if (isActive) {
    await schedulerFetch(`${jobResource}:resume`, { method: 'POST', body: {}, token });
  } else {
    await schedulerFetch(`${jobResource}:pause`, { method: 'POST', body: {}, token });
  }

  let presync = null;
  const presyncCron = shiftCronHoursBack(cron, 2);
  if (presyncCron && BACKEND_API_URL) {
    const presyncName = presyncJobNameFor(scheduleId);
    const presyncResource = `${parent}/jobs/${presyncName}`;
    const presyncUri =
      `${BACKEND_API_URL}/api/v1/ops/mirror-presync`
      + `?environment=production&schedule_id=${encodeURIComponent(scheduleId)}`
      + `&token=${encodeURIComponent(INCREMENTAL_SYNC_TOKEN)}`;
    const presyncBody = {
      name: presyncResource,
      schedule: presyncCron,
      timeZone: timezone,
      attemptDeadline: '1800s',
      httpTarget: {
        uri: presyncUri,
        httpMethod: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Token': INCREMENTAL_SYNC_TOKEN,
        },
        body: Buffer.from(
          JSON.stringify({
            environment: 'production',
            schedule_id: scheduleId,
          }),
        ).toString('base64'),
      },
    };

    let presyncAction = 'updated';
    try {
      await schedulerFetch(`${presyncResource}`, { method: 'GET', token });
      await schedulerFetch(
        `${presyncResource}?updateMask=schedule,timeZone,httpTarget,attemptDeadline`,
        { method: 'PATCH', body: presyncBody, token },
      );
    } catch (err) {
      if (err.status === 404) {
        await schedulerFetch(`${parent}/jobs`, {
          method: 'POST',
          body: presyncBody,
          token,
        });
        presyncAction = 'created';
      } else {
        throw err;
      }
    }

    if (isActive) {
      await schedulerFetch(`${presyncResource}:resume`, { method: 'POST', body: {}, token });
    } else {
      await schedulerFetch(`${presyncResource}:pause`, { method: 'POST', body: {}, token });
    }

    presync = {
      job_name: presyncName,
      action: presyncAction,
      schedule: presyncCron,
      state: isActive ? 'ENABLED' : 'PAUSED',
    };
  }

  let readiness = null;
  const readinessCron = shiftCronMinutesBack(cron, 10);
  if (readinessCron && BACKEND_API_URL) {
    const readinessName = readinessJobNameFor(scheduleId);
    const readinessResource = `${parent}/jobs/${readinessName}`;
    const readinessUri =
      `${BACKEND_API_URL}/api/v1/ops/mail-readiness`
      + `?environment=production&schedule_id=${encodeURIComponent(scheduleId)}`
      + `&token=${encodeURIComponent(INCREMENTAL_SYNC_TOKEN)}`;
    const readinessBody = {
      name: readinessResource,
      schedule: readinessCron,
      timeZone: timezone,
      attemptDeadline: '300s',
      httpTarget: {
        uri: readinessUri,
        httpMethod: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Token': INCREMENTAL_SYNC_TOKEN,
        },
        body: Buffer.from(
          JSON.stringify({
            environment: 'production',
            schedule_id: scheduleId,
          }),
        ).toString('base64'),
      },
    };

    let readinessAction = 'updated';
    try {
      await schedulerFetch(`${readinessResource}`, { method: 'GET', token });
      await schedulerFetch(
        `${readinessResource}?updateMask=schedule,timeZone,httpTarget,attemptDeadline`,
        { method: 'PATCH', body: readinessBody, token },
      );
    } catch (err) {
      if (err.status === 404) {
        await schedulerFetch(`${parent}/jobs`, {
          method: 'POST',
          body: readinessBody,
          token,
        });
        readinessAction = 'created';
      } else {
        throw err;
      }
    }

    if (isActive) {
      await schedulerFetch(`${readinessResource}:resume`, { method: 'POST', body: {}, token });
    } else {
      await schedulerFetch(`${readinessResource}:pause`, { method: 'POST', body: {}, token });
    }

    readiness = {
      job_name: readinessName,
      action: readinessAction,
      schedule: readinessCron,
      state: isActive ? 'ENABLED' : 'PAUSED',
    };
  }

  return {
    ok: true,
    job_name: jobName,
    action,
    state: isActive ? 'ENABLED' : 'PAUSED',
    schedule: cron,
    timezone,
    mail_presync: presync,
    mail_readiness: readiness,
  };
}

module.exports = {
  syncScheduleCloudJob,
  jobNameFor,
  knownCloudJobName,
  resolveLegacySchedulerId,
  shiftCronHoursBack,
  shiftCronMinutesBack,
  presyncJobNameFor,
  readinessJobNameFor,
  SCHEDULE_CLOUD_JOB_NAMES,
};
