import { describe, expect, it } from 'vitest';
import { buildUsagePeople, dayWasUsed, filterUsagePeople, summarizeUsage, uniqueUsagePeople, usageWeek } from './travelUserUsage';

const DAY = '2026-12-10';

describe('travel user usage', () => {
  it('builds the seven days ending on the selected day', () => {
    expect(usageWeek(DAY)).toEqual([
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ]);
  });

  it('does not count usage before 21 Nov 2026', () => {
    expect(dayWasUsed('2026-11-20', new Set(['2026-11-20']))).toBe(false);
    expect(dayWasUsed('2026-11-21', new Set(['2026-11-21']))).toBe(true);
  });

  it('counts used, open, overdue, and done for the selected day', () => {
    const people = buildUsagePeople(
      [
        { user_id: '1', user_name: 'Ada Lovelace', email: 'ada@refex.co.in', company: 'Travel desk', last_sign_in: '2026-12-10T05:18:00Z' },
        { user_id: '2', user_name: 'Grace Hopper', email: 'grace@refex.co.in', last_sign_in: '2026-12-01T05:00:00Z' },
      ],
      [
        { id: 'a', request_id: 'TR-1', assigned_to: 'Ada Lovelace', status: 'open', expected_at: '2026-12-09T10:00:00+05:30', created_at: '2026-12-08T04:00:00Z' },
        { id: 'b', request_id: 'TR-2', requested_by: 'Ada Lovelace', status: 'open', expected_at: '2026-12-10T10:00:00+05:30' },
        { id: 'c', request_id: 'TR-3', assigned_to: 'Ada Lovelace', status: 'closed', closed_at: '2026-12-10T08:00:00+05:30', created_at: '2026-11-01T00:00:00Z' },
        { id: 'd', request_id: 'TR-4', assigned_to: 'Grace Hopper', status: 'open', expected_at: '2026-12-20T10:00:00+05:30' },
      ],
      DAY,
    );
    const ada = people.find((row) => row.name === 'Ada Lovelace');
    const grace = people.find((row) => row.name === 'Grace Hopper');
    expect(ada?.usedOnDay).toBe(true);
    expect(ada?.open).toBe(2);
    expect(ada?.overdue).toBe(1);
    expect(ada?.dueToday).toBe(1);
    expect(ada?.doneToday).toBe(1);
    expect(ada?.completed).toBe(1);
    expect(ada?.days.find((day) => day.ymd === '2026-12-08')?.used).toBe(true);
    expect(grace?.usedOnDay).toBe(false);
    expect(grace?.open).toBe(1);

    const summary = summarizeUsage(people);
    expect(summary.activeUsers).toBe(2);
    expect(summary.usedToday).toBe(1);
    expect(summary.notUsedToday).toBe(1);
    expect(summary.openTasks).toBe(3);
    expect(summary.doneToday).toBe(1);
    expect(filterUsagePeople(people, 'not_used', '').map((row) => row.name)).toEqual(['Grace Hopper']);
    expect(filterUsagePeople(people, 'everyone', 'ada').map((row) => row.name)).toEqual(['Ada Lovelace']);
    expect(ada?.openTasks[0]).toMatchObject({ title: 'TR-1', detail: '', overdueSince: null });
  });

  it('uses a lead task title, name, and overdue time when one is provided', () => {
    const people = buildUsagePeople(
      [{ user_id: '1', user_name: 'Ranjana Singh', company: 'Relevance Reviewer' }],
      [{
        id: 'lead-1',
        request_id: 'CA-2026-0036',
        subject: 'Transportation of Ash from NTPC Sipat',
        assigned_to: 'Ranjana Singh',
        status: 'open',
        current_step: 'EMD clarification',
        expected_at: '2026-11-12T15:53:00+05:30',
      }],
      DAY,
      {
        describeOpenTask: (row, overdue) => ({
          title: `${row.request_id} · ${row.current_step}`,
          detail: String(row.subject || ''),
          overdueSince: overdue ? '2026-11-12T15:53:00+05:30' : null,
        }),
      },
    );
    expect(people[0]?.openTasks).toEqual([{
      id: 'lead-1',
      title: 'CA-2026-0036 · EMD clarification',
      detail: 'Transportation of Ash from NTPC Sipat',
      overdueSince: '2026-11-12T15:53:00+05:30',
    }]);
  });

  it('counts one active user when the same person has two ids', () => {
    const people = uniqueUsagePeople([
      { user_id: 'Us-1', user_name: 'Ada Lovelace', email: 'ada@refex.co.in', last_sign_in: '2026-12-01T05:00:00Z' },
      { user_id: 'Us-2', user_name: 'Ada Lovelace', last_sign_in: '2026-12-10T05:18:00Z' },
      { user_id: 'Us-3', user_name: 'Grace Hopper' },
    ]);
    expect(people.map((person) => person.user_name)).toEqual(['Ada Lovelace', 'Grace Hopper']);
    expect(people[0]?.last_sign_in).toBe('2026-12-10T05:18:00Z');
    const rows = buildUsagePeople(people, [], DAY);
    expect(summarizeUsage(rows).activeUsers).toBe(2);
  });
});
