import { describe, expect, it } from 'vitest';
import { pmSlaDisplay, pmSlaFilterMatches } from './pmSla';

describe('pmSlaDisplay', () => {
  const now = Date.parse('2026-12-04T10:00:00+05:30');

  it('shows open overdue tasks as Breached with IST calendar days', () => {
    const row = {
      id: '1',
      status: 'open',
      expected_at: '2026-12-01T00:00:00+05:30',
    };
    expect(pmSlaDisplay(row, now)).toMatchObject({
      primary: 'Breached · 3 days',
      state: 'breached',
    });
    expect(pmSlaFilterMatches(row, 'Breached', now)).toBe(true);
    expect(pmSlaFilterMatches(row, 'On track', now)).toBe(false);
  });

  it('uses the singular day label and keeps due-today rows out of breached', () => {
    expect(pmSlaDisplay({
      id: '2',
      status: 'open',
      expected_at: '2026-12-03T00:00:00+05:30',
    }, now).primary).toBe('Breached · 1 day');
    expect(pmSlaDisplay({
      id: '3',
      status: 'open',
      expected_at: '2026-12-04T00:00:00+05:30',
    }, now).primary).toBe('Due today');
    expect(pmSlaDisplay({
      id: '4',
      status: 'open',
      expected_at: '2026-12-20T00:00:00+05:30',
    }, now).primary).toBe('On track');
  });
});
