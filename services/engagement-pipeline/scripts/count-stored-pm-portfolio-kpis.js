#!/usr/bin/env node
'use strict';

const path = require('path');
const { loadStoredEngagementCache, recordProcessId, storedRecordAsRaw } = require('./load-stored-engagement-cache');
const { recordInPmRmcScope } = require('./entity-code');
const { classifyPmSla } = require(path.join(__dirname, '../../backend-api/src/lib/pmSla.js'));

function currentApplicationId() {
  return process.env.APPLICATION_ID || 'Project_Management_Tracker_A00';
}
function currentTaskProcess() {
  return process.env.PM_TASK_PROCESS_ID || process.env.PROCESS_ID || 'Project_Sub_Task_A01';
}
function currentSubtaskProcess() {
  return process.env.PM_SUBTASK_PROCESS_ID || 'Sub_Task_Process_A00';
}
function currentEntityScope() {
  return String(process.env.ENTITY_FILTER || '').trim().toLowerCase() === 'ril_rmc' ? 'ril_rmc' : 'common';
}

function isTask(record) {
  const pid = recordProcessId(record);
  return pid === currentTaskProcess() || /project_sub_task/i.test(pid);
}

function isSubtask(record) {
  const pid = recordProcessId(record);
  const subtaskProcess = currentSubtaskProcess();
  return pid === subtaskProcess || (/sub_task_process/i.test(pid) && !/project_sub_task/i.test(pid));
}

function bucket(record) {
  const status = String(record.status || '').toLowerCase();
  if (status === 'closed' || status === 'completed') return 'closed';
  if (status === 'rejected') return 'rejected';
  return 'open';
}

function projectKey(record) {
  return String(record.project_id || record.project_key || '').trim();
}

function countStoredPmPortfolio(records) {
  const scoped = (records || []).filter((record) => recordInPmRmcScope(storedRecordAsRaw(record), currentEntityScope()));
  const tasks = scoped.filter(isTask);
  const subtasks = scoped.filter(isSubtask);
  const projectMap = new Map();
  let pending = 0;
  let completed = 0;
  let linked = 0;
  let linkedPending = 0;
  let linkedCompleted = 0;
  let individual = 0;
  let individualPending = 0;
  let individualCompleted = 0;
  let taskSla = 0;
  let subtaskSla = 0;
  let atRisk = 0;
  const overdueProjects = new Set();

  for (const record of tasks) {
    const state = bucket(record);
    if (state === 'rejected') continue;
    if (state === 'closed') completed += 1;
    else pending += 1;
    const key = projectKey(record);
    if (key && !/^individual task$/i.test(key)) {
      linked += 1;
      if (state === 'closed') linkedCompleted += 1;
      else linkedPending += 1;
      const entry = projectMap.get(key) || { hasOpen: false, hasClosed: false };
      if (state === 'open') entry.hasOpen = true;
      if (state === 'closed') entry.hasClosed = true;
      projectMap.set(key, entry);
    } else {
      individual += 1;
      if (state === 'closed') individualCompleted += 1;
      else individualPending += 1;
    }
    const sla = classifyPmSla({
      ...record,
      status: record.status,
      expected_at: record.expected_at,
      closed_at: record.closed_at,
    });
    if (sla.reason === 'open_past') {
      taskSla += 1;
      if (key) overdueProjects.add(key);
    }
    if (sla.reason === 'at_risk' || sla.reason === 'due_today') atRisk += 1;
  }

  let subPending = 0;
  let subCompleted = 0;
  for (const record of subtasks) {
    const state = bucket(record);
    if (state === 'rejected') continue;
    if (state === 'closed') subCompleted += 1;
    else subPending += 1;
    const sla = classifyPmSla(record);
    if (sla.reason === 'open_past') subtaskSla += 1;
  }

  let openProjects = 0;
  let completedProjects = 0;
  for (const entry of projectMap.values()) {
    if (entry.hasOpen) openProjects += 1;
    else if (entry.hasClosed) completedProjects += 1;
  }

  const completionSynced = [...tasks, ...subtasks].some((record) => {
    const sla = classifyPmSla(record);
    return sla.reason === 'closed_late' || sla.reason === 'closed_on_time';
  });

  return {
    total_projects: projectMap.size,
    open_projects: openProjects,
    completed_projects: completedProjects,
    projects_source: 'engagement_cache',
    board_project_count: 0,
    total_tasks: pending + completed,
    pending_tasks: pending,
    completed_tasks: completed,
    sla_breached_tasks: taskSla,
    sla_breached_subtasks: subtaskSla,
    at_risk_tasks: atRisk,
    projects_overdue: overdueProjects.size,
    sla_late_note: completionSynced ? '' : 'Late completions not tracked (completion date not synced)',
    linked_tasks: linked,
    linked_pending: linkedPending,
    linked_completed: linkedCompleted,
    individual_tasks: individual,
    individual_pending: individualPending,
    individual_completed: individualCompleted,
    total_subtasks: subPending + subCompleted,
    pending_subtasks: subPending,
    completed_subtasks: subCompleted,
    task_process: currentTaskProcess(),
    subtask_process: currentSubtaskProcess(),
  };
}

function main() {
  const cache = loadStoredEngagementCache(currentApplicationId());
  const records = Array.isArray(cache?.records) ? cache.records : [];
  if (!records.length) {
    console.error('No stored engagement_cache records');
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(countStoredPmPortfolio(records)));
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { countStoredPmPortfolio };
