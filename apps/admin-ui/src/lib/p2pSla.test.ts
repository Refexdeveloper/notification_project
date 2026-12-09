import { describe, expect, it } from 'vitest';
import { isP2pSlaBreached, p2pSlaDisplay, p2pSlaFilterMatches } from './p2pSla';

describe('p2p SLA', () => {
  const now = new Date('2026-12-08T12:00:00+05:30');

  it('labels an open purchase order past expected delivery with whole days', () => {
    const row = {
      id: 'PO-151',
      process_id: 'purchase_orders',
      status: 'open',
      expected_at: '2026-12-05T00:00:00.000Z',
    };
    expect(isP2pSlaBreached(row, now)).toBe(true);
    expect(p2pSlaDisplay(row, now).primary).toBe('Breached · 3 days');
    expect(p2pSlaFilterMatches(row, 'Breached', now)).toBe(true);
    expect(p2pSlaFilterMatches(row, 'On track', now)).toBe(false);
  });

  it('does not count a closed request that has no close time', () => {
    const row = {
      id: 'PR-143',
      process_id: 'purchase_requests',
      status: 'closed',
      expected_at: '2026-10-13T00:00:00.000Z',
    };
    expect(isP2pSlaBreached(row, now)).toBe(false);
    expect(p2pSlaDisplay(row, now).state).toBe('ok');
  });

  it('uses one day when the required date was yesterday', () => {
    const row = {
      id: 'PR-9',
      status: 'open',
      required_date: '2026-12-07T00:00:00.000Z',
    };
    expect(p2pSlaDisplay(row, now).primary).toBe('Breached · 1 day');
  });
});
