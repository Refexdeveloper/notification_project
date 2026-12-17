import { describe, expect, it } from 'vitest';
import {
  assignedRecordLabel,
  buildMisUsersFromRecords,
  buildPmProjectState,
  countTodayActivity,
  countPmPortfolio,
  ensureFilterOption,
  emsCompanyOptionsFromRecords,
  emsEntityOptionsFromRecords,
  filterAppRecords,
  leadWebsiteMatchesEntity,
  leadEntityCounts,
  leadUsersOnRecords,
  userMatchesEmsCompanyKey,
  websiteCountsFromRecords,
  mergeRosterWithTicketCounts,
  mergeUserFilterOptions,
  misEligibleUsers,
  pmRowMatchesPack,
  unionRosterWithTicketUsers,
  uniqueUsersForFilter,
  recordMatchesAssigned,
  stampAppUsersWithCompanyFromRecords,
  stampRecordsWithAssigneeCompany,
} from './appDashboardClientFilter';
import {
  buildRefexCompanyOptions,
  companyIdFromLabel,
  recordMatchesCompany,
  travelUserInCompanyScope,
  travelCompanyMatchesEntity,
  itsmCompaniesForEntity,
  travelEntityCompanyCatalog,
  userMatchesClaimCompanies,
  userMatchesCompanyFilter,
} from './refexCompanies';
import { isPlaceholderPersonName, normalizeItsmPersonLabel, personLabelMatches, uniquePersonLabels } from './personName';
import type { AppRecordRow } from '@/services/appRecordsApi';

describe('countPmPortfolio', () => {
  it('splits Project Task vs Sub Task and derives projects from Project ID', () => {
    const rows: AppRecordRow[] = [
      { id: '1', process_id: 'Project_Sub_Task_A01', project_id: 'P1', status: 'open' },
      { id: '2', process_id: 'Project_Sub_Task_A01', project_id: 'P1', status: 'closed' },
      { id: '3', process_id: 'Project_Sub_Task_A01', project_id: 'P2', status: 'closed' },
      { id: '4', process_id: 'Project_Sub_Task_A01', status: 'open' },
      { id: '5', process_id: 'Sub_Task_Process_A00', status: 'closed' },
      { id: '6', process_id: 'Live_IT_Service_Request_A00', status: 'open' },
    ];
    const p = countPmPortfolio(rows);
    expect(p.tasks_total).toBe(4);
    expect(p.tasks_open).toBe(2);
    expect(p.linked_tasks).toBe(3);
    expect(p.individual_total).toBe(1);
    expect(p.projects_total).toBe(2);
    expect(p.projects_open).toBe(1);
    expect(p.projects_closed).toBe(1);
    expect(p.subtasks_total).toBe(1);
    expect(p.subtasks_closed).toBe(1);
  });

  it('does not treat Project_Sub_Task as a sub-task', () => {
    const p = countPmPortfolio([
      { id: '1', process_id: 'Project_Sub_Task_A01', status: 'open' },
    ]);
    expect(p.subtasks_total).toBe(0);
    expect(p.tasks_total).toBe(1);
  });

  it('filters MIS rows for Projects / Tasks portfolio card clicks', () => {
    const rows: AppRecordRow[] = [
      { id: '1', process_id: 'Project_Sub_Task_A01', project_id: 'P1', status: 'open' },
      { id: '2', process_id: 'Project_Sub_Task_A01', project_id: 'P1', status: 'closed' },
      { id: '3', process_id: 'Project_Sub_Task_A01', project_id: 'P2', status: 'closed' },
      { id: '4', process_id: 'Project_Sub_Task_A01', status: 'open' },
      { id: '5', process_id: 'Sub_Task_Process_A00', status: 'closed' },
    ];
    const state = buildPmProjectState(rows);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'projects', metric: 'total' }, state)).map((r) => r.id))
      .toEqual(['1', '2', '3']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'projects', metric: 'open' }, state)).map((r) => r.id))
      .toEqual(['1', '2']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'projects', metric: 'closed' }, state)).map((r) => r.id))
      .toEqual(['3']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'tasks', metric: 'open' }, state)).map((r) => r.id))
      .toEqual(['1', '4']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'individual', metric: 'total' }, state)).map((r) => r.id))
      .toEqual(['4']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'subtasks', metric: 'closed' }, state)).map((r) => r.id))
      .toEqual(['5']);
  });

  it('matches overdue projects, at-risk tasks, and breached sub-tasks', () => {
    const now = Date.parse('2026-12-08T06:30:00Z');
    const rows: AppRecordRow[] = [
      { id: '1', process_id: 'Project_Sub_Task_A01', project_id: 'P1', status: 'open', expected_at: '2026-12-01T00:00:00Z' },
      { id: '2', process_id: 'Project_Sub_Task_A01', project_id: 'P1', status: 'closed', expected_at: '2026-12-01T00:00:00Z' },
      { id: '3', process_id: 'Project_Sub_Task_A01', project_id: 'P2', status: 'open', expected_at: '2026-12-10T00:00:00Z' },
      { id: '4', process_id: 'Sub_Task_Process_A00', status: 'open', expected_at: '2026-12-01T00:00:00Z' },
    ];
    const state = buildPmProjectState(rows);
    const opts = { nowMs: now };
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'projects', metric: 'projects_overdue' }, state, opts)).map((r) => r.id))
      .toEqual(['1']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'tasks', metric: 'at_risk' }, state, opts)).map((r) => r.id))
      .toEqual(['3']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'subtasks', metric: 'sla_breached' }, state, opts)).map((r) => r.id))
      .toEqual(['4']);
    expect(rows.filter((r) => pmRowMatchesPack(r, { key: 'tasks', metric: 'sla_breached' }, state, opts)).map((r) => r.id))
      .toEqual(['1']);
  });
});

describe('recordMatchesAssigned', () => {
  const row: AppRecordRow = {
    id: 't1',
    request_id: 'IT-1',
    assigned_to: 'Bhukkay Naik',
    assignee_id: 'Us-abc1234',
    assignee_email: 'bhukkay.naik@refex.co.in',
    status: 'open',
  };

  it('matches Kissflow user id even when assigned_to is a display name', () => {
    expect(recordMatchesAssigned(row, 'Bhukkay Naik', 'Us-abc1234')).toBe(true);
    expect(recordMatchesAssigned(row, undefined, 'Us-abc1234')).toBe(true);
  });

  it('matches compact display names', () => {
    expect(recordMatchesAssigned(row, 'Bhukkay Naik')).toBe(true);
    expect(recordMatchesAssigned(row, 'bhukkay naik')).toBe(true);
  });

  it('does not treat Pravin R as Pravin Kumar Raja', () => {
    expect(recordMatchesAssigned(
      { id: 'p1', assigned_to: 'Pravin R', status: 'open' },
      'Pravin Kumar Raja',
    )).toBe(false);
    expect(recordMatchesAssigned(
      { id: 'p2', assigned_to: 'Pravin Kumar Raja', status: 'open' },
      'Pravin Kumar Raja',
    )).toBe(true);
  });

  it('matches P2P requester when assigned_to is blank', () => {
    const row: AppRecordRow = {
      id: '29',
      request_id: '29',
      assigned_to: '—',
      requested_by: 'reginold.j',
      status: 'open',
    };
    expect(recordMatchesAssigned(row, 'Reginold J')).toBe(true);
  });

  it('does not treat ITSM requesters as Assigned to, but matches the human closer', () => {
    const row: AppRecordRow = {
      id: 't2',
      request_id: 'IT-2',
      assigned_to: '—',
      requested_by: 'Ada Lovelace',
      closed_by: 'Sakthivel',
      status: 'closed',
    };
    expect(recordMatchesAssigned(row, 'Ada Lovelace', undefined, { matchRequester: false })).toBe(false);
    expect(recordMatchesAssigned(row, 'Sakthivel', undefined, { matchRequester: false })).toBe(true);
  });

  it('matches aliased ITSM role names to the person', () => {
    expect(recordMatchesAssigned(
      { id: 't3', assigned_to: 'IT Manager Refex', status: 'open' },
      'Sakthivel',
    )).toBe(true);
  });
});

describe('filterAppRecords', () => {
  it('drops drafts and placeholder assignees from user-scoped counts', () => {
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'A', assigned_to: 'Bhukkay Naik', assignee_id: 'Us-abc1234', status: 'open' },
      { id: '2', request_id: 'B', assigned_to: '—', status: 'open' },
      { id: '3', request_id: 'C', assigned_to: 'Bhukkay Naik', status: 'open', status_raw: 'Draft' },
    ];
    const filtered = filterAppRecords(rows, { assigned: 'Bhukkay Naik', assignedId: 'Us-abc1234' });
    expect(filtered.map((r) => r.id)).toEqual(['1']);
  });

  it('drops process_status Draft rows', () => {
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'A', assigned_to: 'Ada', status: 'open' },
      { id: '2', request_id: 'B', assigned_to: 'Ada', status: 'open', process_status: 'Draft' },
    ];
    expect(filterAppRecords(rows).map((r) => r.id)).toEqual(['1']);
  });

  it('ITSM user filter does not include requester-only tickets', () => {
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'IT-1', assigned_to: 'Bhukkay Naik', requested_by: 'Ada Lovelace', status: 'open' },
      { id: '2', request_id: 'IT-2', assigned_to: '—', requested_by: 'Ada Lovelace', status: 'open' },
    ];
    expect(filterAppRecords(rows, { assigned: 'Ada Lovelace', itsmCompanyMode: true }).map((r) => r.id)).toEqual([]);
    expect(filterAppRecords(rows, { assigned: 'Bhukkay Naik', itsmCompanyMode: true }).map((r) => r.id)).toEqual(['1']);
  });

  it('ITSM Top users Open drill matches requester + open bucket (not closed/rejected)', () => {
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'IT-1', requested_by: 'Sudhaya K', behalf_of_name: 'Sudhaya K', status: 'open' },
      { id: '2', request_id: 'IT-2', requested_by: 'Sudhaya K', behalf_of_name: 'Sudhaya K', status: 'inprogress' },
      { id: '3', request_id: 'IT-3', requested_by: 'Sudhaya K', behalf_of_name: 'Sudhaya K', status: 'closed' },
      { id: '4', request_id: 'IT-4', requested_by: 'Other', behalf_of_name: 'Other', status: 'open' },
      {
        id: '5',
        request_id: 'IT-5',
        requested_by: 'Fazulahemed',
        raised_by: 'Fazulahemed',
        behalf_of_name: 'Sudhaya K',
        status: 'open',
      },
    ];
    expect(filterAppRecords(rows, {
      itsmCompanyMode: true,
      requester: 'Sudhaya K',
      status: 'open',
    }).map((r) => r.id)).toEqual(['1', '2', '5']);
  });

  it('ITSM Top users Closed / ticket-kind drill is closed-only (excludes rejected)', () => {
    const rows: AppRecordRow[] = [
      {
        id: '1',
        request_id: 'IT-1',
        requested_by: 'Tech',
        ticket_type: 'Incident',
        status: 'closed',
      },
      {
        id: '2',
        request_id: 'IT-2',
        requested_by: 'Tech',
        ticket_type: 'Incident',
        status: 'rejected',
      },
      {
        id: '3',
        request_id: 'IT-3',
        requested_by: 'Tech',
        ticket_type: 'Service Request',
        status: 'closed',
      },
      {
        id: '4',
        request_id: 'IT-4',
        requested_by: 'Other',
        ticket_type: 'Incident',
        status: 'closed',
      },
    ];
    expect(filterAppRecords(rows, {
      itsmCompanyMode: true,
      requester: 'Tech',
      ticketKind: 'incident',
      status: 'closed',
    }).map((r) => r.id)).toEqual(['1']);
  });

  it('Today activity window includes closed tickets created earlier', () => {
    const today = new Date().toISOString();
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'A', status: 'closed', created_at: yesterday, closed_at: today },
      { id: '2', request_id: 'B', status: 'open', created_at: yesterday },
    ];
    expect(filterAppRecords(rows, { dateFrom: ymd, dateTo: ymd }).map((r) => r.id)).toEqual([]);
    expect(filterAppRecords(rows, { dateFrom: ymd, dateTo: ymd, activityDates: true }).map((r) => r.id)).toEqual(['1']);
  });
});

describe('countTodayActivity', () => {
  it('counts closed today from closed_at, not created_at', () => {
    const today = new Date().toISOString();
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const counts = countTodayActivity([
      { id: '1', request_id: 'A', status: 'open', created_at: today },
      { id: '2', request_id: 'B', status: 'closed', created_at: yesterday, closed_at: today },
      { id: '3', request_id: 'C', status: 'closed', created_at: yesterday, closed_at: yesterday },
    ], ymd);
    expect(counts.opened).toBe(1);
    expect(counts.closed).toBe(1);
  });

  it('ITSM Closed Today uses Reopen-step move — not modified_at or created-today fallback', () => {
    const today = new Date().toISOString();
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const counts = countTodayActivity([
      { id: '1', request_id: 'A', status: 'closed', created_at: yesterday, closed_at: today },
      { id: '2', request_id: 'B', status: 'closed', created_at: yesterday, modified_at: today },
      { id: '3', request_id: 'C', status: 'closed', created_at: today },
      {
        id: '4',
        request_id: 'D',
        status: 'closed',
        created_at: yesterday,
        current_step: 'IT Tech Reopen',
        reopen_entered_at: today,
      },
      {
        id: '5',
        request_id: 'E',
        status: 'closed',
        created_at: yesterday,
        current_step: 'ReOpen Window',
        agent_closed_at: today,
      },
      {
        id: '6',
        request_id: 'F',
        status: 'closed',
        created_at: yesterday,
        current_step: 'Ticket Reopen',
        modified_at: today,
      },
    ], ymd, { itsmStrict: true });
    expect(counts.opened).toBe(1);
    expect(counts.closed).toBe(3);
  });
});

describe('filterAppRecords todayKind', () => {
  it('keeps only records opened or closed today', () => {
    const today = new Date().toISOString();
    const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'A', status: 'open', created_at: today, assigned_to: 'Ada' },
      { id: '2', request_id: 'B', status: 'closed', created_at: yesterday, closed_at: today, assigned_to: 'Ada' },
    ];
    expect(filterAppRecords(rows, { todayKind: 'opened' }).map((r) => r.id)).toEqual(['1']);
    expect(filterAppRecords(rows, { todayKind: 'closed' }).map((r) => r.id)).toEqual(['2']);
  });
});

describe('assignedRecordLabel', () => {
  it('uses closed_by then requester instead of Unknown for non-ITSM', () => {
    expect(assignedRecordLabel({ id: '1', assigned_to: '—', closed_by: 'Sakthivel' })).toBe('Sakthivel');
    expect(assignedRecordLabel({ id: '2', assigned_to: 'Unknown', requested_by: 'Ada Lovelace' })).toBe('Ada Lovelace');
    expect(assignedRecordLabel({ id: '3', assigned_to: '—' })).toBe('—');
  });

  it('ITSM hides bots and uses the human closer when Assigned To is empty', () => {
    expect(assignedRecordLabel(
      { id: '1', assigned_to: '—', closed_by: 'Sakthivel', requested_by: 'Ada Lovelace' },
      { itsmCompanyMode: true },
    )).toBe('Sakthivel');
    expect(assignedRecordLabel(
      { id: '2', assigned_to: 'ITSM Bot', closed_by: 'Sakthivel', requested_by: 'Ada Lovelace' },
      { itsmCompanyMode: true },
    )).toBe('Sakthivel');
    expect(assignedRecordLabel(
      { id: '3', assigned_to: 'Unknown', requested_by: 'Ada Lovelace' },
      { itsmCompanyMode: true },
    )).toBe('—');
    expect(assignedRecordLabel(
      { id: '4', assigned_to: 'Bhukkay Naik', closed_by: 'Sakthivel', requested_by: 'Ada' },
      { itsmCompanyMode: true },
    )).toBe('Bhukkay Naik');
    expect(assignedRecordLabel(
      { id: '5', assigned_to: 'IT Manager Refex' },
      { itsmCompanyMode: true },
    )).toBe('Sakthivel');
  });
});

describe('company filter sort', () => {
  it('sorts A–Z and keeps numeric-leading names last', () => {
    const rows = buildRefexCompanyOptions({}, { includeAll: true });
    expect(rows[0]).toMatchObject({ id: 'all' });
    const labels = rows.slice(1).map((r) => r.label);
    const firstDigit = labels.findIndex((label) => /^[0-9]/.test(label));
    expect(labels[0].toLowerCase().startsWith('a')).toBe(true);
    expect(firstDigit).toBeGreaterThan(0);
    expect(labels.slice(firstDigit).every((label) => /^[0-9]/.test(label))).toBe(true);
    expect(labels[firstDigit]).toMatch(/^3i /);
    expect(labels.at(-1)).toMatch(/^3i /);
  });
});

describe('ensureFilterOption', () => {
  it('keeps a selected id that dropped out of the rebuilt list', () => {
    const rows = ensureFilterOption(
      [{ id: 'all', label: 'All Users' }, { id: 'Us-1', label: 'Ada' }],
      'Us-2',
      'Bhukkay Naik',
    );
    expect(rows.some((o) => o.id === 'Us-2' && o.label === 'Bhukkay Naik')).toBe(true);
  });
});

describe('isPlaceholderPersonName', () => {
  it('treats dash placeholders as empty', () => {
    expect(isPlaceholderPersonName('—')).toBe(true);
    expect(isPlaceholderPersonName('-')).toBe(true);
    expect(isPlaceholderPersonName('Bhukkay Naik')).toBe(false);
  });

  it('does not treat Inactive as a person name', () => {
    expect(isPlaceholderPersonName('Inactive')).toBe(true);
    expect(isPlaceholderPersonName('Deepan Duraisamy')).toBe(false);
  });

  it('keeps Deepan Duraisamy instead of rewriting to Inactive', () => {
    expect(normalizeItsmPersonLabel('Deepan Duraisamy')).toBe('Deepan Duraisamy');
    expect(normalizeItsmPersonLabel('Inactive')).toBe('Deepan Duraisamy');
  });
});

describe('buildMisUsersFromRecords', () => {
  it('attributes ITSM tickets to assignees only, not requesters', () => {
    const rows: AppRecordRow[] = [
      { id: '1', assigned_to: 'Bhukkay Naik', requested_by: 'Ada', status: 'open' },
      { id: '2', assigned_to: '—', requested_by: 'Ada', status: 'closed' },
    ];
    const users = buildMisUsersFromRecords(rows, []);
    expect(users).toHaveLength(1);
    expect(users[0].user_name).toBe('Bhukkay Naik');
    expect(users[0].open).toBe(1);
  });

  it('can attribute P2P tickets to the requester when assigned is empty', () => {
    const users = buildMisUsersFromRecords(
      [{ id: '1', assigned_to: '—', requested_by: 'Reginold J', status: 'open' }],
      [],
      { ownerMode: 'assignee_or_requester' },
    );
    expect(users).toHaveLength(1);
    expect(users[0].user_name).toBe('Reginold J');
  });
});

describe('ITSM entity filter', () => {
  it('keeps Extrovis tickets even when company text looks like a Refex legal entity', () => {
    const rows: AppRecordRow[] = [
      {
        id: '1',
        request_id: 'IT-SR-Extrovis-1',
        entity_key: 'extrovis',
        entity: 'Extrovis',
        company_name: 'Refex Industries Limited',
        assignee_company: 'Refex Industries Limited',
        company_key: 'refex-industries-limited',
        status: 'open',
        assigned_to: 'Upendra Kumar Boddu',
      },
      {
        id: '2',
        request_id: 'IT-SR-Refex-1',
        entity_key: 'refex',
        entity: 'Refex',
        company_name: 'Refex',
        status: 'open',
        assigned_to: 'Sakthivel',
      },
    ];
    const ext = filterAppRecords(rows, { entity: 'extrovis', itsmCompanyMode: true });
    expect(ext.map((r) => r.id)).toEqual(['1']);
    const ref = filterAppRecords(rows, { entity: 'refex', itsmCompanyMode: true });
    expect(ref.map((r) => r.id)).toEqual(['2']);
  });

  it('builds MIS from Extrovis tickets including non-roster assignees', () => {
    const rows: AppRecordRow[] = [
      {
        id: '1',
        request_id: 'E1',
        entity_key: 'extrovis',
        assigned_to: 'First Approver Extrovis',
        status: 'open',
      },
      {
        id: '2',
        request_id: 'E2',
        entity_key: 'extrovis',
        assigned_to: 'Upendra Kumar Boddu',
        status: 'open',
      },
      {
        id: '3',
        request_id: 'R1',
        entity_key: 'refex',
        assigned_to: 'Agnes Simon',
        status: 'open',
      },
    ];
    const scoped = filterAppRecords(rows, { entity: 'extrovis', itsmCompanyMode: true });
    const mis = buildMisUsersFromRecords(scoped, [
      { user_id: '1', user_name: 'Upendra Kumar Boddu', email: 'u@refex.co.in' },
      { user_id: '2', user_name: 'Agnes Simon', email: 'a@refex.co.in' },
    ]);
    expect(mis.map((u) => u.user_name).sort()).toEqual([
      'First Approver Extrovis',
      'Upendra Kumar Boddu',
    ]);
    expect(mis.find((u) => u.user_name === 'Agnes Simon')).toBeUndefined();
  });
});

describe('mergeRosterWithTicketCounts', () => {
  it('keeps the APP_ROLE roster length and overlays assignee counts', () => {
    const roster = [
      { user_id: '1', user_name: 'Bhukkay Naik', email: 'b@refex.co.in', open: 0, closed: 0, rejected: 0, total: 0 },
      { user_id: '2', user_name: 'Agnes Simon', email: 'a@refex.co.in', open: 0, closed: 0, rejected: 0, total: 0 },
    ];
    const tickets = buildMisUsersFromRecords(
      [
        { id: '1', assigned_to: 'Bhukkay Naik', requested_by: 'Visitor', status: 'open' },
        { id: '2', assigned_to: 'Visitor', requested_by: 'Visitor', status: 'closed' },
      ],
      roster,
    );
    const merged = mergeRosterWithTicketCounts(roster, tickets);
    expect(merged).toHaveLength(2);
    expect(merged.find((u) => u.user_name === 'Bhukkay Naik')?.open).toBe(1);
    expect(merged.find((u) => u.user_name === 'Agnes Simon')?.total).toBe(0);
  });

  it('Entity=All unions missing ITSM assignees onto the roster', () => {
    const roster = [
      { user_id: '1', user_name: 'Extrovis Agent', email: 'e@extrovis.com', open: 0, closed: 0, rejected: 0, total: 0 },
    ];
    const tickets = buildMisUsersFromRecords(
      [
        { id: '1', request_id: 'A', assigned_to: 'Extrovis Agent', entity_key: 'extrovis', status: 'open' },
        { id: '2', request_id: 'B', assigned_to: 'Sakthivel', entity_key: 'refex', status: 'open' },
      ],
      roster,
    );
    const merged = mergeRosterWithTicketCounts(roster, tickets);
    expect(merged.map((u) => u.user_name)).toEqual(['Extrovis Agent']);
    const unioned = unionRosterWithTicketUsers(roster, tickets);
    expect(unioned.map((u) => u.user_name).sort()).toEqual(['Extrovis Agent', 'Sakthivel']);
  });
});

describe('ITSM company filter', () => {
  it('does not match Industries Limited from Entity bucket text', () => {
    const row: AppRecordRow = {
      id: '1',
      request_id: 'IT-1',
      company_name: 'Refex',
      entity: 'Refex',
      entity_key: 'refex',
      status: 'open',
    };
    expect(recordMatchesCompany(row, 'refex-industries-limited', false)).toBe(false);
  });

  it('defaults blank / bucket-only ITSM company to Refex Industries Limited', () => {
    const row: AppRecordRow = {
      id: '1',
      request_id: 'IT-1',
      company_name: 'Refex',
      entity_key: 'refex',
      status: 'open',
    };
    expect(recordMatchesCompany(row, 'refex-industries-limited', true)).toBe(true);
    expect(recordMatchesCompany(row, 'refex-green-energy-limited', true)).toBe(false);
  });

  it('matches only the lookup legal company, not other Refex catalog names', () => {
    const row: AppRecordRow = {
      id: '1',
      request_id: 'IT-1',
      company_name: 'Refex Green Energy Limited',
      entity: 'Refex',
      entity_key: 'refex',
      status: 'open',
    };
    expect(recordMatchesCompany(row, 'refex-green-energy-limited', true)).toBe(true);
    expect(recordMatchesCompany(row, 'refex-industries-limited', true)).toBe(false);
  });

  it('does not stamp assignee company over ITSM lookup / default', () => {
    const stamped = stampRecordsWithAssigneeCompany(
      [{
        id: '1',
        request_id: 'IT-1',
        company_name: 'Refex',
        assigned_to: 'Ada',
        status: 'open',
      }],
      [{ user_id: '1', user_name: 'Ada', company: 'Venwind Refex Power Limited', total: 0 }],
      { itsmCompanyMode: true },
    );
    expect(stamped[0].company_name).toBe('Refex Industries Limited');
    expect(stamped[0].company_key).toBe('refex-industries-limited');
  });

  it('stamps a Procure to Pay requester with the legal company stored on the entity', () => {
    const stamped = stampAppUsersWithCompanyFromRecords(
      [{ user_id: '1', user_name: 'Ada', total: 0, open: 0, closed: 0, rejected: 0 }],
      [{
        id: 'PR-1',
        request_id: 'PR-1',
        requested_by: 'Ada',
        entity: 'Refex Industries Limited',
        entity_key: '2',
        status: 'open',
      }],
    );
    expect(stamped[0].company).toBe('Refex Industries Limited');
  });

  it('still stamps assignee company for non-ITSM bucket-only rows', () => {
    const stamped = stampRecordsWithAssigneeCompany(
      [{
        id: '1',
        request_id: 'PM-1',
        company_name: 'Refex',
        assigned_to: 'Ada',
        status: 'open',
      }],
      [{ user_id: '1', user_name: 'Ada', company: 'Venwind Refex Power Limited', total: 0 }],
    );
    expect(stamped[0].company_name).toBe('Venwind Refex Power Limited');
  });

  it('excludes Venwind companies from the ITSM Refex entity tab', () => {
    const rows: AppRecordRow[] = [
      {
        id: '1',
        request_id: 'A',
        company_name: 'Refex Industries Limited',
        entity_key: 'refex',
        status: 'open',
      },
      {
        id: '2',
        request_id: 'B',
        company_name: 'Venwind Refex Power Limited',
        entity_key: 'refex',
        status: 'open',
      },
    ];
    expect(filterAppRecords(rows, { entity: 'refex', itsmCompanyMode: true }).map((r) => r.id)).toEqual(['1']);
  });
});

describe('Lead Tracker website filter', () => {
  const rows: AppRecordRow[] = [
    { id: '1', request_id: 'LEAD-1', website: 'Refex Mobility', status: 'open' },
    { id: '2', request_id: 'LEAD-2', website_name: 'Modepro', status: 'closed' },
    { id: '3', request_id: 'LEAD-3', Website_and_form: 'Adonis', status: 'open' },
    { id: '4', request_id: 'LEAD-4', company_name: 'Refex', status: 'open' },
  ];

  it('keeps each entity to its own websites', () => {
    expect(leadWebsiteMatchesEntity('Refex Mobility', 'refex')).toBe(true);
    expect(leadWebsiteMatchesEntity('Modepro', 'refex')).toBe(false);
    expect(leadWebsiteMatchesEntity('Venwind Refex', 'refex')).toBe(false);
    expect(leadWebsiteMatchesEntity('Modepro', 'extrovis')).toBe(true);
    expect(leadWebsiteMatchesEntity('Refex Mobility', 'extrovis')).toBe(false);
    expect(leadWebsiteMatchesEntity('Venwind Refex', 'venwind')).toBe(true);
    expect(leadWebsiteMatchesEntity('RMC', 'venwind')).toBe(false);
    const rows: AppRecordRow[] = [
      { id: '1', request_id: 'LEAD-1', website: 'Refex Mobility', entity_key: 'refex', status: 'open' },
      { id: '2', request_id: 'LEAD-2', website: 'Modepro', entity_key: 'refex', status: 'open' },
      { id: '3', request_id: 'LEAD-3', website: 'Venwind Refex', entity_key: 'refex', status: 'open' },
    ];
    expect(filterAppRecords(rows, { entity: 'refex', leadMode: true }).map((row) => row.id)).toEqual(['1']);
    expect(filterAppRecords(rows, { entity: 'extrovis', leadMode: true }).map((row) => row.id)).toEqual(['2']);
    expect(filterAppRecords(rows, { entity: 'venwind', leadMode: true }).map((row) => row.id)).toEqual(['3']);
  });

  it('filters by Website_and_form, not legal company', () => {
    expect(filterAppRecords(rows, { company: 'Refex Mobility', leadWebsiteMode: true }).map((r) => r.id)).toEqual(['1']);
    expect(filterAppRecords(rows, { company: 'Modepro', leadWebsiteMode: true }).map((r) => r.id)).toEqual(['2']);
    expect(filterAppRecords(rows, { company: 'Adonis', leadWebsiteMode: true }).map((r) => r.id)).toEqual(['3']);
    expect(filterAppRecords(rows, { company: 'Refex Industries Limited', leadWebsiteMode: true }).map((r) => r.id)).toEqual([]);
  });

  it('counts websites into Refex, Extrovis, and Venwind', () => {
    expect(leadEntityCounts([
      { id: '1', website: 'Refex Mobility' },
      { id: '2', website: 'Modepro' },
      { id: '3', website: 'Venwind' },
      { id: '4', website: '3iMedtech' },
    ]).map((row) => `${row.id}:${row.count}`)).toEqual(['refex:2', 'extrovis:1', 'venwind:1']);
  });

  it('keeps adoption users who are on the selected website leads', () => {
    const users = [
      { user_id: 'Us-1', user_name: 'Asha R', email: 'asha@refex.co.in' },
      { user_id: 'Us-2', user_name: 'Bala K', email: 'bala@refex.co.in' },
    ];
    const modepro = leadUsersOnRecords(users, [
      { id: '1', website: 'Modepro', requested_by: 'Asha R', assigned_to: 'Asha R' },
    ]);
    expect(modepro.map((user) => user.user_id)).toEqual(['Us-1']);
  });

  it('lists website options from the Website field', () => {
    expect(websiteCountsFromRecords(rows).map((r) => r.label)).toEqual([
      'Adonis',
      'Modepro',
      'Refex Mobility',
    ]);
  });
});

describe('misEligibleUsers — User filter matches MIS table', () => {
  const roster = [
    {
      user_id: 'agnes',
      user_name: 'Agnes Simon',
      email: 'agnes@refex.co.in',
      last_sign_in: '2026-09-01T10:00:00.000Z',
      ever_logged_in: true,
      open: 0,
      closed: 0,
      rejected: 0,
      total: 0,
    },
    {
      user_id: 'bhukkay',
      user_name: 'Bhukkay Naik',
      email: 'bhukkay@refex.co.in',
      last_sign_in: '2026-09-15T10:00:00.000Z',
      ever_logged_in: true,
      open: 0,
      closed: 0,
      rejected: 0,
      total: 0,
    },
    {
      user_id: 'no-login',
      user_name: 'No Login Agent',
      email: 'nologin@refex.co.in',
      last_sign_in: null,
      ever_logged_in: false,
      open: 2,
      closed: 0,
      rejected: 0,
      total: 2,
    },
  ];

  it('drops roster-only names with zero tickets (Agnes Simon)', () => {
    const tickets = buildMisUsersFromRecords(
      [{ id: '1', assigned_to: 'Bhukkay Naik', status: 'open' }],
      roster,
    );
    const eligible = misEligibleUsers(tickets, roster);
    expect(eligible.map((u) => u.user_name)).toEqual(['Bhukkay Naik']);
    expect(eligible.find((u) => u.user_name === 'Agnes Simon')).toBeUndefined();
  });

  it('drops assignees who never logged in even when they have tickets', () => {
    const tickets = buildMisUsersFromRecords(
      [
        { id: '1', assigned_to: 'Bhukkay Naik', status: 'open' },
        { id: '2', assigned_to: 'No Login Agent', status: 'open' },
      ],
      roster,
    );
    const eligible = misEligibleUsers(tickets, roster);
    expect(eligible.map((u) => u.user_name)).toEqual(['Bhukkay Naik']);
  });

  it('keeps the login when an unsigned roster row is listed before the same person', () => {
    const roster = [
      {
        user_id: 'UsNoSign',
        user_name: 'Somasundaram J',
        email: '',
        last_sign_in: null,
        ever_logged_in: false,
        open: 0,
        closed: 0,
        rejected: 0,
        total: 0,
      },
      {
        user_id: 'UsSigned',
        user_name: 'Somasundaram J',
        email: 'somasundaram.j@refex.co.in',
        last_sign_in: '2026-12-04T08:14:59Z',
        ever_logged_in: true,
        open: 0,
        closed: 0,
        rejected: 0,
        total: 0,
      },
    ];
    const tickets = buildMisUsersFromRecords(
      [{ id: '1', assigned_to: 'Somasundaram J', assignee_id: 'UsNoSign', status: 'open' }],
      roster,
    );
    const eligible = misEligibleUsers(tickets, roster);
    expect(eligible.map((u) => u.user_name)).toEqual(['Somasundaram J']);
    expect(eligible[0]?.last_sign_in).toBe('2026-12-04T08:14:59Z');
  });

  it('keeps a roster member once they have tickets and a login', () => {
    const tickets = buildMisUsersFromRecords(
      [
        { id: '1', assigned_to: 'Agnes Simon', status: 'closed' },
        { id: '2', assigned_to: 'Bhukkay Naik', status: 'open' },
      ],
      roster,
    );
    const eligible = misEligibleUsers(tickets, roster);
    expect(eligible.map((u) => u.user_name).sort()).toEqual(['Agnes Simon', 'Bhukkay Naik']);
  });
});

describe('uniquePersonLabels', () => {
  it('dedupes requester names that differ only by spacing or a trailing initial', () => {
    expect(uniquePersonLabels(['Keerthana', 'Keerthana ', 'Keerthana S', 'keerthana'])).toEqual(['Keerthana S']);
  });

  it('merges Balaraju Ilaiveni spelling variants into one label', () => {
    expect(uniquePersonLabels(['Balaraju Ilaiveni', 'Balaraju Ilaveni'])).toHaveLength(1);
    expect(personLabelMatches('Balaraju Ilaveni', 'Balaraju Ilaiveni')).toBe(true);
  });

  it('matches a selected requester to compact name variants', () => {
    expect(personLabelMatches('Keerthana', 'Keerthana S')).toBe(true);
    expect(personLabelMatches('Keerthana S', 'Keerthana')).toBe(true);
    expect(personLabelMatches('Ada Lovelace', 'Keerthana')).toBe(false);
  });
});

describe('uniqueUsersForFilter', () => {
  it('lists one person when the same name has two Kissflow ids', () => {
    const rows = uniqueUsersForFilter([
      { user_id: 'UsDO-1', user_name: 'Kalyanaraman Subramanian', email: 'one@refex.co.in', total: 0 },
      { user_id: 'UsEg-2', user_name: 'Kalyanaraman Subramanian', email: 'two@refex.co.in', total: 0 },
      { user_id: 'Us-3', user_name: 'Pradeep Selvam', email: 'pradeep@refex.co.in', total: 1 },
    ]);
    expect(rows.filter((row) => /kalyanaraman/i.test(String(row.user_name)))).toHaveLength(1);
    expect(rows).toHaveLength(2);
  });
});

describe('mergeUserFilterOptions', () => {
  it('merges Sakthivel casing and separate Kissflow ids into one option', () => {
    const merged = mergeUserFilterOptions([
      { id: 'Us-one', label: 'sakthivel' },
      { id: 'Us-two', label: 'Sakthivel' },
      { id: 'Us-mgr', label: 'IT Manager Refex' },
    ]);
    const sakthivel = merged.filter((row) => /sakthivel/i.test(row.label));
    expect(sakthivel).toHaveLength(1);
    expect(sakthivel[0].label).toBe('Sakthivel');
  });

  it('merges Balaraju Ilaiveni and Ilaveni into one user option', () => {
    const merged = mergeUserFilterOptions([
      { id: 'Us-a', label: 'Balaraju Ilaiveni' },
      { id: 'Us-b', label: 'Balaraju Ilaveni' },
    ]);
    expect(merged.filter((row) => /balaraju/i.test(row.label))).toHaveLength(1);
  });
});

describe('stampAppUsersWithCompanyFromRecords', () => {
  it('fills company and email from application ticket requester fields', () => {
    const company = 'Refex Life Sciences Private Limited';
    const stamped = stampAppUsersWithCompanyFromRecords(
      [
        {
          user_id: 'Us-1',
          user_name: 'Nehal Surana',
          email: '',
          total: 0,
          company: 'Refex',
        },
      ],
      [
        {
          id: 't1',
          requested_by: 'Nehal Surana',
          requester_email: 'nehal.surana@refex.co.in',
          company_name: company,
        } as AppRecordRow,
      ],
    );
    expect(stamped[0].company).toBe(company);
    expect(stamped[0].email).toBe('nehal.surana@refex.co.in');
    expect(recordMatchesCompany(
      { company: stamped[0].company, company_name: stamped[0].company },
      companyIdFromLabel(company),
      true,
    )).toBe(true);
  });

  it('does not stamp ticket company onto assignees (IT agent on Holding ticket)', () => {
    const holding = 'Refex Holding Private Limited';
    const industries = 'Refex Industries Limited';
    const stamped = stampAppUsersWithCompanyFromRecords(
      [
        {
          user_id: 'Us-mugesh',
          user_name: 'Mugesh M',
          email: 'mugesh.m@refex.co.in',
          total: 0,
          company: industries,
        },
      ],
      [
        {
          id: 't-hold',
          requested_by: 'Harini S',
          assigned_to: 'Mugesh M',
          assignee_id: 'Us-mugesh',
          company_name: holding,
          // Backend often mirrors requester company onto assignee_company.
          assignee_company: holding,
        } as AppRecordRow,
        {
          id: 't-own',
          requested_by: 'Mugesh M',
          requester_email: 'mugesh.m@refex.co.in',
          company_name: industries,
        } as AppRecordRow,
      ],
    );
    expect(stamped[0].company).toBe(industries);
    expect(userMatchesCompanyFilter(stamped[0], companyIdFromLabel(holding))).toBe(false);
    expect(userMatchesCompanyFilter(stamped[0], companyIdFromLabel(industries))).toBe(true);
  });

  it('ignores assignee_company=Holding when agent has no roster company', () => {
    const holding = 'Refex Holding Private Limited';
    const stamped = stampAppUsersWithCompanyFromRecords(
      [
        {
          user_id: 'Us-mugesh',
          user_name: 'Mugesh M',
          email: 'mugesh.m@refex.co.in',
          total: 0,
          company: '',
        },
      ],
      [
        {
          id: 't-hold',
          requested_by: 'Harini S',
          assigned_to: 'Mugesh M',
          assignee_id: 'Us-mugesh',
          company_name: holding,
          assignee_company: holding,
        } as AppRecordRow,
      ],
    );
    expect(stamped[0].company || '').toBe('');
    expect(userMatchesCompanyFilter(stamped[0], companyIdFromLabel(holding))).toBe(false);
  });
});

describe('expense entity and company keys', () => {
  const rows = [
    {
      id: '1',
      entity: 'RIL_RMC',
      entity_key: 'ril_rmc',
      company: 'Refex Industries Limited',
      company_name: 'Refex Industries Limited',
      status: 'open',
    },
    {
      id: '2',
      entity: 'ADMS_MedTech',
      entity_key: 'adms_medtech',
      company: 'Adonismedical',
      company_name: 'Adonismedical',
      company_key: 'adonismedical',
      status: 'open',
    },
  ] as AppRecordRow[];

  it('uses the entity key and the company key as filter values', () => {
    expect(emsEntityOptionsFromRecords(rows).map((row) => [row.id, row.label])).toEqual([
      ['adms_medtech', 'ADMS_MedTech'],
      ['ril_rmc', 'RIL_RMC'],
    ]);
    const companies = emsCompanyOptionsFromRecords(rows, { useCompanyKey: true });
    expect(companies.find((row) => row.label === 'Refex Industries Limited')?.id).toBe('refex-industries-limited');
    expect(companies.find((row) => row.label === 'Adonismedical')?.id).toBe('adonismedical');
    expect(filterAppRecords(rows, { entity: 'ril_rmc', emsEntityMode: true })).toHaveLength(1);
    expect(filterAppRecords(rows, { entity: 'refex', emsEntityMode: true }).map((row) => row.id)).toEqual(['1', '2']);
    expect(filterAppRecords(rows, { company: 'refex-industries-limited', emsCompanyMode: true })).toHaveLength(1);
    expect(userMatchesEmsCompanyKey({ company: 'Refex Industries Limited' }, 'refex-industries-limited')).toBe(true);
  });

  it('keeps Refex, Extrovis, and Venwind claims apart', () => {
    const claims = [
      { id: 'refex', entity: 'RIL_RMC', entity_key: 'ril_rmc', company_name: 'Refex Industries Limited', status: 'open' },
      { id: 'venwind', entity: 'VRPL', entity_key: 'vrpl', company_name: 'Venwind Refex Power Limited', status: 'open' },
      { id: 'extrovis', entity: 'EXT', entity_key: 'ext', company_name: 'Pharmacare', status: 'open' },
    ] as AppRecordRow[];
    expect(filterAppRecords(claims, { entity: 'refex', emsEntityMode: true }).map((row) => row.id)).toEqual(['refex']);
    expect(filterAppRecords(claims, { entity: 'venwind', emsEntityMode: true }).map((row) => row.id)).toEqual(['venwind']);
    expect(filterAppRecords(claims, { entity: 'extrovis', emsEntityMode: true }).map((row) => row.id)).toEqual(['extrovis']);
    expect(filterAppRecords(claims, { entity: 'refex', company: 'refex-industries-limited', emsEntityMode: true, emsCompanyMode: true })).toHaveLength(1);
  });
});

describe('itsmCompaniesForEntity', () => {
  it('keeps each IT Help Desk entity to its own companies', () => {
    const refex = itsmCompaniesForEntity('refex').map((row) => row.label);
    const extrovis = itsmCompaniesForEntity('extrovis').map((row) => row.label);
    const venwind = itsmCompaniesForEntity('venwind').map((row) => row.label);
    expect(refex).toContain('Refex Industries Limited');
    expect(refex).not.toContain('Venwind Refex Power Limited');
    expect(refex).not.toContain('Extrovis');
    expect(extrovis).toEqual(['Extrovis', 'Pharmacare', 'Modepro', 'Kavispharma']);
    expect(venwind).toEqual(['Venwind Refex Power Limited']);
  });
});

describe('travelCompanyMatchesEntity', () => {
  it('keeps Refex companies and leaves out Venwind', () => {
    expect(travelCompanyMatchesEntity('Refex Industries Limited', 'refex')).toBe(true);
    expect(travelCompanyMatchesEntity('Refex Holding Private Limited', 'refex')).toBe(true);
    expect(travelCompanyMatchesEntity('Venwind Refex Power Limited', 'refex')).toBe(false);
    expect(travelCompanyMatchesEntity('Yes', 'refex')).toBe(false);
    expect(travelCompanyMatchesEntity('Venwind Refex Power Limited', 'venwind')).toBe(true);
    expect(travelCompanyMatchesEntity('Refex Industries Limited', 'venwind')).toBe(false);
    expect(travelCompanyMatchesEntity('Pharmacare', 'extrovis')).toBe(true);
    expect(travelCompanyMatchesEntity('Refex Industries Limited', 'extrovis')).toBe(false);
  });

  it('lists Extrovis and Venwind companies for those entities', () => {
    expect(travelEntityCompanyCatalog('extrovis').map((row) => row.label)).toEqual([
      'Extrovis',
      'Pharmacare',
      'Modepro',
      'Kavispharma',
    ]);
    expect(travelEntityCompanyCatalog('venwind').map((row) => row.label)).toEqual([
      'Venwind Refex Power Limited',
    ]);
    expect(travelEntityCompanyCatalog('refex')).toEqual([]);
  });
});

describe('travelUserInCompanyScope', () => {
  const industries = { company: 'Refex Industries Limited' };
  const venwind = { company: 'Venwind Refex Power Limited' };

  it('keeps Refex companies when Refex is selected and All companies is selected', () => {
    expect(travelUserInCompanyScope(industries, 'refex', 'all')).toBe(true);
    expect(travelUserInCompanyScope(venwind, 'refex', 'all')).toBe(false);
  });

  it('keeps users of the companies stored on the selected entity', () => {
    const companies = ['refex industries limited', 'refex holding private limited'];
    expect(userMatchesClaimCompanies({ company: 'Refex Industries Limited' }, companies, 'all')).toBe(true);
    expect(userMatchesClaimCompanies({ company: 'Venwind Refex Power Limited' }, companies, 'all')).toBe(false);
    expect(userMatchesClaimCompanies(
      { company: 'Refex Holding Private Limited' },
      companies,
      'refex holding private limited',
    )).toBe(true);
  });

  it('keeps only the selected company', () => {
    expect(travelUserInCompanyScope(industries, 'refex', companyIdFromLabel('Refex Industries Limited'))).toBe(true);
    expect(travelUserInCompanyScope(venwind, 'venwind', companyIdFromLabel('Refex Industries Limited'))).toBe(false);
  });
});

