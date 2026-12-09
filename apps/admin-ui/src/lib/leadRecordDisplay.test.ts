import { describe, expect, it } from 'vitest';
import {
  countLeadSlaBreached,
  ensureLeadSlaColumn,
  isLeadSlaBreached,
  leadSlaBadgeText,
  leadSlaDisplay,
  leadSlaFilterLabel,
} from './leadRecordDisplay';

describe('leadSlaDisplay', () => {
  const now = Date.parse('2026-12-04T10:00:00Z');

  it('shows breached with whole days past the Kissflow deadline', () => {
    const row = {
      id: '1',
      status: 'open',
      expected_at: '2026-12-02T10:00:00Z',
    };
    const sla = leadSlaDisplay(row, now);
    expect(sla.days).toBe(2);
    expect(leadSlaBadgeText(sla)).toBe('Breached · 2 days');
    expect(leadSlaFilterLabel(row, now)).toBe('Breached');
    expect(isLeadSlaBreached(row, now)).toBe(true);
  });

  it('uses one day, and does not breach closed or future leads', () => {
    expect(leadSlaBadgeText(leadSlaDisplay({
      id: '2',
      status: 'open',
      Deadline: '2026-12-03T10:00:00Z',
    }, now))).toBe('Breached · 1 day');
    expect(isLeadSlaBreached({
      id: '3',
      status: 'closed',
      expected_at: '2026-12-01T10:00:00Z',
    }, now)).toBe(false);
    expect(leadSlaDisplay({
      id: '4',
      status: 'open',
      expected_at: '2026-12-10T10:00:00Z',
    }, now).primary).toBe('On track');
    expect(countLeadSlaBreached([
      { id: '1', status: 'open', expected_at: '2026-12-02T10:00:00Z' },
      { id: '3', status: 'closed', expected_at: '2026-12-01T10:00:00Z' },
    ], now)).toBe(1);
  });
});

describe('ensureLeadSlaColumn', () => {
  it('inserts SLA after Status', () => {
    expect(ensureLeadSlaColumn([
      { id: 'request_id', label: 'Lead ID' },
      { id: 'status', label: 'Status' },
      { id: 'website', label: 'Website' },
    ]).map((col) => col.id)).toEqual(['request_id', 'status', 'sla', 'website']);
  });
});
