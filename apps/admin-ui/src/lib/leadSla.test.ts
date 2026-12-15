import { describe, expect, it } from 'vitest';
import { countLeadSlaBreached, isLeadSlaBreached, leadPublicId, leadSlaDisplay } from './leadSla';

describe('lead SLA — Kissflow Deadline', () => {
  const now = new Date('2026-12-08T12:00:00+05:30');

  it('counts only open leads whose Deadline has passed', () => {
    const rows = [
      { id: '1', status: 'open', expected_at: '2026-12-01T10:00:00Z' },
      { id: '2', status: 'open', expected_at: '2026-12-20T10:00:00Z' },
      { id: '3', status: 'closed', expected_at: '2026-11-01T10:00:00Z' },
      { id: '4', status: 'open' },
    ];
    expect(isLeadSlaBreached(rows[0], now)).toBe(true);
    expect(isLeadSlaBreached(rows[1], now)).toBe(false);
    expect(isLeadSlaBreached(rows[2], now)).toBe(false);
    expect(countLeadSlaBreached(rows, now)).toBe(1);
  });

  it('shows Breached with the number of days in the SLA column', () => {
    expect(leadSlaDisplay(
      { id: '1', status: 'open', expected_at: '2026-12-06T04:00:00Z' },
      now,
    )).toEqual({
      primary: 'Breached · 2 days',
      state: 'breached',
    });
    expect(leadSlaDisplay(
      { id: '2', status: 'open', expected_at: '2026-12-07T04:00:00Z' },
      now,
    ).primary).toBe('Breached · 1 day');
  });

  it('counts a finished lead only when it closed after Deadline', () => {
    expect(isLeadSlaBreached({
      id: '1',
      status: 'closed',
      expected_at: '2026-12-01T10:00:00Z',
      closed_at: '2026-12-05T10:00:00Z',
    }, now)).toBe(true);
    expect(isLeadSlaBreached({
      id: '2',
      status: 'closed',
      expected_at: '2026-12-10T10:00:00Z',
      closed_at: '2026-12-05T10:00:00Z',
    }, now)).toBe(false);
  });
});

describe('leadPublicId', () => {
  it('keeps a lead number such as LEAD-RMC-0024 in the ID column', () => {
    expect(leadPublicId({ id: 'Pk1', request_id: 'LEAD-RMC-0024' })).toBe('LEAD-RMC-0024');
    expect(leadPublicId({
      id: 'Pk1',
      request_id: 'Pk1',
      subject: 'Acme',
      Lead_ID: '{"Name":"LEAD-RMC-0024"}',
    })).toBe('LEAD-RMC-0024');
    expect(leadPublicId({ id: 'Pk1', request_id: 'Pk1', subject: 'Acme' })).toBe('Pk1');
    expect(leadPublicId({
      id: 'Pk2',
      request_id: '1209',
      website: 'Refex Mobility',
    })).toBe('Refex Mobility-1209');
    expect(leadPublicId({
      id: 'Pk3',
      request_id: 'Refex Mobility-1209',
      website: 'Refex Mobility',
    })).toBe('Refex Mobility-1209');
  });
});
