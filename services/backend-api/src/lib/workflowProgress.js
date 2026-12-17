'use strict';

const { coerceKissflowDate, kissflowGetUrl, resolveKissflowCredentials } = require('./kissflowClient');

const DEADLINE_KEYS = [
  'ExpectedAt',
  'expectedAt',
  '_expected_at',
  'Deadline',
  'deadline',
  'DueDate',
  'Due_Date',
  'SLA_Deadline',
  'ScheduledAt',
];

function deadlineFrom(obj) {
  if (!obj || typeof obj !== 'object') return '';
  for (const key of DEADLINE_KEYS) {
    const parsed = coerceKissflowDate(obj[key]);
    if (parsed) return parsed;
  }
  if (obj.SLA && typeof obj.SLA === 'object') {
    const sla = deadlineFrom(obj.SLA);
    if (sla) return sla;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (!/expected|deadline|due/i.test(key) || key === 'AssignedTo' || key === 'ActedBy') continue;
    const parsed = coerceKissflowDate(value);
    if (parsed) return parsed;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = deadlineFrom(value);
      if (nested) return nested;
    }
  }
  return '';
}

function peopleFrom(field, fallbackDeadline) {
  const list = Array.isArray(field) ? field : (field ? [field] : []);
  const people = [];
  const seen = new Set();
  for (const item of list) {
    if (item == null) continue;
    let name = '';
    let deadline = fallbackDeadline || '';
    if (typeof item === 'string') name = item.trim();
    else if (typeof item === 'object') {
      name = String(item.Name || item.name || item.DisplayName || item.Email || '').trim();
      deadline = deadlineFrom(item) || fallbackDeadline || '';
    }
    if (!name || name === '—') continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    people.push(deadline ? { name, deadline } : { name });
  }
  return people;
}

function hiddenStepName(name) {
  const key = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return !key || key === 'activityinstance' || key === 'workflowstep';
}

function describeStatus(raw) {
  const token = String(raw || '').toLowerCase().replace(/[\s_-]+/g, '');
  if (!token) return { status: 'Not started', state: 'upcoming' };
  if (token.includes('skip')) return { status: 'Skipped', state: 'skipped' };
  if (token.includes('reject')) return { status: 'Rejected', state: 'done' };
  if (token.includes('withdraw')) return { status: 'Withdrawn', state: 'done' };
  if (token === 'inprogress' || token === 'waiting' || token === 'open' || token === 'pending') {
    return { status: 'In progress', state: 'current' };
  }
  if (token === 'notstarted' || token === 'upcoming' || token === 'draft') {
    return { status: 'Not started', state: 'upcoming' };
  }
  if (
    token === 'completed'
    || token === 'complete'
    || token === 'approved'
    || token === 'submitted'
    || token === 'done'
    || token === 'closed'
  ) {
    return { status: 'Completed', state: 'done' };
  }
  return { status: String(raw).trim(), state: 'upcoming' };
}

function nestedSteps(step) {
  const nested = [];
  if (Array.isArray(step?.Steps)) nested.push(...step.Steps);
  if (Array.isArray(step?.steps)) nested.push(...step.steps);
  if (step?.Process && Array.isArray(step.Process.Steps)) nested.push(...step.Process.Steps);
  return nested;
}

function progressRoots(progress) {
  if (!progress) return [];
  if (Array.isArray(progress)) return progress;
  if (Array.isArray(progress.Steps)) return progress.Steps;
  if (Array.isArray(progress.steps)) return progress.steps;
  if (progress.Data) return progressRoots(progress.Data);
  if (progress.Process && Array.isArray(progress.Process.Steps)) return progress.Process.Steps;
  return [];
}

function mapLeaf(step, name) {
  const described = describeStatus(step._status || step.Status || step.status || step.State);
  const stepDeadline = described.state === 'done' || described.state === 'skipped'
    ? ''
    : deadlineFrom(step);
  const acted = peopleFrom(step.ActedBy || step.actedBy || step.Acted_By, '');
  const assigned = peopleFrom(
    step.AssignedTo || step.assignedTo || step._assigned_to || step.Approvers,
    stepDeadline,
  );
  const people = described.state === 'done'
    ? (acted.length ? acted : assigned)
    : (assigned.length ? assigned : acted);
  const at = described.state === 'done'
    ? (
      coerceKissflowDate(step.ActedAt)
      || coerceKissflowDate(step.actedAt)
      || coerceKissflowDate(step.CompletedAt)
      || coerceKissflowDate(step._acted_at)
      || ''
    )
    : '';
  const deadline = people.map((person) => person.deadline).find(Boolean) || stepDeadline;
  return {
    name,
    status: described.status,
    state: described.state,
    assignee: people[0]?.name || '',
    assignees: people.map((person) => person.name),
    ...(people.length ? { people } : {}),
    ...(at ? { at, acted_at: at } : {}),
    ...(deadline && described.state !== 'done' && described.state !== 'skipped' ? { deadline } : {}),
  };
}

/**
 * Kissflow /progress → horizontal stepper steps.
 * Completed steps keep the person who acted and the time.
 * The current and not-started steps keep every assignee, including a role such as Finance Team.
 */
function timelineFromProgress(progress) {
  const workflow = [];
  function walk(steps) {
    for (const step of steps || []) {
      if (!step || typeof step !== 'object') continue;
      const nodeType = String(step.NodeType || step.Type || '');
      const nested = nestedSteps(step);
      if (/gateway|parallel|exclusive|inclusive/i.test(nodeType) || nested.length) {
        walk(nested);
        continue;
      }
      const name = String(step.Name || step.name || '').trim();
      if (hiddenStepName(name)) continue;
      workflow.push(mapLeaf(step, name));
    }
  }
  walk(progressRoots(progress));
  return { workflow, events: [] };
}

async function loadRecordWorkflowTimeline({ environment, instanceId, processId }) {
  const instance = String(instanceId || '').trim();
  const process = String(processId || '').trim();
  if (!instance || !process) return { workflow: [], events: [] };
  const credentials = await resolveKissflowCredentials(environment);
  const account = credentials.accountId;
  if (!account || !credentials.keyId || !credentials.secret) return { workflow: [], events: [] };
  const { data } = await kissflowGetUrl({
    environment,
    credentials,
    urlPath: `/process/2/${encodeURIComponent(account)}/${encodeURIComponent(process)}/${encodeURIComponent(instance)}/progress`,
  });
  return timelineFromProgress(data);
}

module.exports = {
  timelineFromProgress,
  loadRecordWorkflowTimeline,
};
