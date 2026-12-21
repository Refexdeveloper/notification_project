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

const PERSON_FIELDS = new Set([
  'ActedBy',
  'actedBy',
  'Acted_By',
  'AssignedTo',
  'assignedTo',
  '_assigned_to',
  'Approvers',
  'DelegatedFrom',
  'delegatedFrom',
  'DelegatedBy',
  'delegatedBy',
  'ReassignedFrom',
  'ReassignedTo',
  'ActualAssignedTo',
  'CreatedBy',
  '_created_by',
  '_modified_by',
]);

function hiddenStepName(name) {
  const key = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return !key || key === 'activityinstance' || key === 'workflowstep';
}

function stepDisplayName(step) {
  const name = String(step?.Name || step?.name || '').trim();
  const script = String(step?.ScriptName || step?.scriptName || step?.ActivityName || step?.StepName || '').trim();
  if (script && (!name || /^activity[_-]/i.test(name))) return script;
  return name || script;
}

function isActivity(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (!stepDisplayName(obj)) return false;
  return Boolean(
    obj._status
    || obj.Status
    || obj.status
    || obj.NodeType
    || obj.Type
    || obj.ActedBy
    || obj.AssignedTo
    || obj.ActedAt,
  );
}

function isBranchContainer(nodeType) {
  return /gateway|parallel|exclusive|inclusive|subflow|subprocess/i.test(String(nodeType || ''));
}

function delegationNote(step, people) {
  const written = [];
  for (const value of [step?.Note, step?.note, step?._note, step?.Message, step?.Comment]) {
    if (typeof value === 'string' && /delegat/i.test(value)) written.push(value.trim());
  }
  const comments = step?.Comments || step?.comments || step?.Notes || step?.ActivityNotes;
  if (Array.isArray(comments)) {
    for (const item of comments) {
      const text = typeof item === 'string'
        ? item
        : String(item?.Content || item?.Message || item?.Note || item?.Text || '');
      if (/delegat/i.test(text)) written.push(text.trim());
    }
  }
  if (written.length) {
    const text = written[0];
    return /[.!?]$/.test(text) ? text : `${text}.`;
  }
  const from = peopleFrom(
    step?.DelegatedFrom || step?.delegatedFrom || step?.DelegatedBy || step?.delegatedBy || step?.ReassignedFrom,
    '',
  ).map((person) => person.name);
  const to = (people || []).map((person) => person.name).filter((name) => {
    return name && !from.some((source) => source.toLowerCase() === name.toLowerCase());
  });
  if (!from.length || !to.length) return '';
  return `${from[0]} delegated this item to ${to.join(', ')}.`;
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
  const people = described.state === 'skipped'
    ? []
    : described.state === 'done'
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
  const note = described.state === 'skipped' ? '' : delegationNote(step, people);
  return {
    name,
    status: described.status,
    state: described.state,
    assignee: people[0]?.name || '',
    assignees: people.map((person) => person.name),
    ...(people.length ? { people } : {}),
    ...(at ? { at, acted_at: at } : {}),
    ...(deadline && described.state !== 'done' && described.state !== 'skipped' ? { deadline } : {}),
    ...(note ? { note } : {}),
  };
}

/**
 * Kissflow /progress → horizontal stepper steps.
 * Completed steps keep the person who acted and the time.
 * The current and not-started steps keep every assignee, including a role such as Finance Team.
 */
function timelineFromProgress(progress) {
  const workflow = [];
  function walk(node, depth) {
    if (depth > 8 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;
    if (isActivity(node)) {
      const nested = [];
      for (const [key, value] of Object.entries(node)) {
        if (PERSON_FIELDS.has(key) || !value || typeof value !== 'object') continue;
        walkInto(value, nested, depth + 1);
      }
      const nodeType = String(node.NodeType || node.Type || '');
      const name = stepDisplayName(node);
      if (nested.length || isBranchContainer(nodeType)) {
        workflow.push(...nested);
        return;
      }
      if (hiddenStepName(name)) return;
      workflow.push(mapLeaf(node, name));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (PERSON_FIELDS.has(key) || !value || typeof value !== 'object') continue;
      walk(value, depth + 1);
    }
  }
  function walkInto(node, bucket, depth) {
    if (depth > 8 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) walkInto(item, bucket, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;
    if (isActivity(node)) {
      const nested = [];
      for (const [key, value] of Object.entries(node)) {
        if (PERSON_FIELDS.has(key) || !value || typeof value !== 'object') continue;
        walkInto(value, nested, depth + 1);
      }
      const nodeType = String(node.NodeType || node.Type || '');
      const name = stepDisplayName(node);
      if (nested.length || isBranchContainer(nodeType)) {
        bucket.push(...nested);
        return;
      }
      if (hiddenStepName(name)) return;
      bucket.push(mapLeaf(node, name));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (PERSON_FIELDS.has(key) || !value || typeof value !== 'object') continue;
      walkInto(value, bucket, depth + 1);
    }
  }
  walk(progress, 0);
  return { workflow, events: [] };
}

function kissflowInstanceId(value) {
  const id = String(value || '').trim();
  return /^Pk[A-Za-z0-9_-]{4,}$/.test(id) ? id : '';
}

/** Child process instances hanging off a parallel branch, such as the REFEX path. */
function branchInstanceTargets(progress, parentId) {
  const found = [];
  const seen = new Set();
  function consider(id, processId, status) {
    const instanceId = kissflowInstanceId(id);
    const process = String(processId || '').trim();
    if (!instanceId || instanceId === parentId || seen.has(instanceId)) return;
    seen.add(instanceId);
    found.push({
      instanceId,
      processId: /^[A-Za-z0-9_]+$/.test(process) ? process : '',
      status: String(status || ''),
    });
  }
  function visit(node, depth) {
    if (depth > 8 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const nodeType = String(node.NodeType || node.Type || '');
    if (isBranchContainer(nodeType)) {
      const processId = node._model_id || node.ModelId || node.ProcessId || node.process_id || '';
      const status = node._status || node.Status || node.status || '';
      consider(node._instance_id, processId, status);
      consider(node.InstanceId, processId, status);
      consider(node.ChildInstanceId, processId, status);
      consider(node.ProcessInstanceId, processId, status);
      const process = node.Process || node.process || node.ProcessInstance || node.processInstance;
      const list = Array.isArray(process) ? process : (process && typeof process === 'object' ? [process] : []);
      for (const item of list) {
        if (!item || typeof item !== 'object' || item.Steps || item.steps) continue;
        consider(
          item._id || item._instance_id || item.InstanceId,
          item._model_id || item.ProcessId || processId,
          item._status || item.Status || status,
        );
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (PERSON_FIELDS.has(key) || !value || typeof value !== 'object') continue;
      visit(value, depth + 1);
    }
  }
  visit(progress, 0);
  const rank = (status) => {
    const token = String(status || '').toLowerCase().replace(/[\s_-]+/g, '');
    if (token.includes('progress') || token === 'waiting' || token === 'open') return 0;
    if (token.includes('complete') || token.includes('skip')) return 2;
    return 1;
  };
  found.sort((a, b) => rank(a.status) - rank(b.status));
  return found;
}

function stepStrength(step) {
  if (step?.state === 'current') return 3;
  if (step?.state === 'done') return 2;
  if (step?.state === 'upcoming') return 1;
  return 0;
}

function mergeBranchTimeline(parent, child) {
  const workflow = (parent.workflow || []).slice();
  const index = new Map(workflow.map((step, at) => [String(step.name || '').toLowerCase(), at]));
  const extra = [];
  for (const step of child.workflow || []) {
    const name = String(step.name || '').toLowerCase();
    if (!name || name === 'start') continue;
    if (!index.has(name)) {
      extra.push(step);
      continue;
    }
    const at = index.get(name);
    if (stepStrength(step) > stepStrength(workflow[at])) workflow[at] = step;
  }
  if (!extra.length) return { workflow, events: parent.events || [] };
  const endAt = workflow.findIndex((step) => /^(completed|end)$/i.test(String(step.name || '')));
  if (endAt >= 0) workflow.splice(endAt, 0, ...extra);
  else workflow.push(...extra);
  return { workflow, events: parent.events || [] };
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
  return followBranchProgress({
    environment,
    credentials,
    account,
    processId: process,
    instanceId: instance,
    data,
    depth: 0,
  });
}

async function followBranchProgress({
  environment,
  credentials,
  account,
  processId,
  instanceId,
  data,
  depth,
}) {
  let timeline = timelineFromProgress(data);
  if (depth >= 2) return timeline;
  const targets = branchInstanceTargets(data, instanceId).slice(0, 4);
  for (const target of targets) {
    const childProcess = target.processId || processId;
    try {
      const child = await kissflowGetUrl({
        environment,
        credentials,
        urlPath: `/process/2/${encodeURIComponent(account)}/${encodeURIComponent(childProcess)}/${encodeURIComponent(target.instanceId)}/progress`,
      });
      const nested = await followBranchProgress({
        environment,
        credentials,
        account,
        processId: childProcess,
        instanceId: target.instanceId,
        data: child.data,
        depth: depth + 1,
      });
      timeline = mergeBranchTimeline(timeline, nested);
    } catch {
      // A parallel branch with no separate progress payload still keeps the parent steps.
    }
  }
  return timeline;
}

module.exports = {
  timelineFromProgress,
  loadRecordWorkflowTimeline,
};
