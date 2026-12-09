import { describe, expect, it } from 'vitest';
import {
  countP2pSlaBreached,
  ensureP2pSlaColumn,
  isP2pSlaBreached,
  p2pSlaBadgeText,
  p2pSlaDisplay,
  p2pSlaFilterLabel,
} from './p2pRecordDisplay';

describe('p2pSlaDisplay', () => {
  const now = Date.parse('2026-12-04T10:00:00Z');

  it('shows breached with whole days past the deadline', () => {
    const row = {
      id: 'PO-1',
      status: 'open',
      expected_at: '2026-12-01T10:00:00Z',
    };
    const sla = p2pSlaDisplay(row, now);
    expect(sla.days).toBe(3);
    expect(p2pSlaBadgeText(sla)).toBe('Breached · 3 days');
    expect(p2pSlaFilterLabel(row, now)).toBe('Breached');
    expect(isP2pSlaBreached(row, now)).toBe(true);
  });

  it('counts open purchase orders past delivery and open requests past the required date', () => {
    expect(p2pSlaBadgeText(p2pSlaDisplay({
      id: 'PO-2',
      status: 'open',
      due_date: '2026-12-03T10:00:00Z',
    }, now))).toBe('Breached · 1 day');
    expect(isP2pSlaBreached({
      id: 'PO-3',
      status: 'closed',
      expected_at: '2026-12-01T10:00:00Z',
    }, now)).toBe(false);
    expect(isP2pSlaBreached({
      id: 'PR-4',
      status: 'open',
      process_id: 'purchase_requests',
      required_date: '2026-11-01T10:00:00Z',
    }, now)).toBe(true);
    expect(isP2pSlaBreached({
      id: 'PO-5',
      status: 'open',
      expected_delivery_date: '2026-12-20T10:00:00Z',
    }, now)).toBe(false);
    expect(isP2pSlaBreached({
      id: 'PO-6',
      status: 'closed',
      expected_at: '2026-12-01T10:00:00Z',
      closed_at: '2026-12-03T10:00:00Z',
    }, now)).toBe(true);
    expect(countP2pSlaBreached([
      { id: '1', status: 'open', expected_at: '2026-12-01T10:00:00Z' },
      { id: '2', status: 'open', expected_at: '2026-12-20T10:00:00Z' },
      { id: '3', status: 'open', required_date: '2026-11-30T10:00:00Z' },
      { id: '4', status: 'closed', expected_at: '2026-11-01T10:00:00Z' },
    ], now)).toBe(2);
  });
});

describe('ensureP2pSlaColumn', () => {
  it('inserts SLA after Status', () => {
    expect(ensureP2pSlaColumn([
      { id: 'request_id', label: 'Doc ID' },
      { id: 'status', label: 'Status' },
      { id: 'amount', label: 'Amount' },
    ]).map((col) => col.id)).toEqual(['request_id', 'status', 'sla', 'amount']);
  });
});
