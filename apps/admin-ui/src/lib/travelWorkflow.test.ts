import { describe, expect, it } from 'vitest';
import type { AppRecordRow } from '@/services/appRecordsApi';
import { buildTravelWorkflow, travelAgingLabel } from './travelWorkflow';

const NOW = new Date('2026-12-14T04:42:00Z');

function booking(overrides: Partial<AppRecordRow> = {}): AppRecordRow {
  return {
    id: 'inst-1',
    request_id: 'TRB-RIL_Ash Handling-FY26-015',
    process_id: 'Travel booking',
    status: 'open',
    current_step: 'Booked',
    requested_by: 'Vishesh H Mehta',
    assigned_to: 'Vishesh H Mehta',
    created_at: '2026-12-12T15:54:00Z',
    ...overrides,
  };
}

describe('travel workflow timeline', () => {
  it('counts aging in IST calendar days', () => {
    expect(travelAgingLabel('2026-12-12T15:54:00Z', NOW)).toBe('2 days');
    expect(travelAgingLabel('2026-12-14T02:00:00Z', NOW)).toBe('0 days');
    expect(travelAgingLabel('2026-12-13T12:00:00Z', NOW)).toBe('1 day');
  });

  it('puts the request date on Start and aging on the current step', () => {
    const steps = buildTravelWorkflow(booking(), null, NOW);
    const start = steps.find((step) => step.name === 'Start');
    const booked = steps.find((step) => step.name === 'Booked');
    expect(start?.at).toBe('2026-12-12T15:54:00Z');
    expect(booked?.state).toBe('current');
    expect(booked?.aging).toBe('2 days');
    expect(steps.filter((step) => step.name === 'Travel Desk - Shares Booking Options')[0]?.at).toBeUndefined();
  });

  it('uses step times from the timeline when they are present', () => {
    const steps = buildTravelWorkflow(booking(), [
      { name: 'Start', acted_at: '2026-12-12T15:54:00Z' },
      { name: 'Travel Desk - Shares Booking Options', acted_at: '2026-12-13T04:00:00Z' },
      { name: 'Booked', entered_at: '2026-12-13T10:00:00Z' },
    ], NOW);
    const desk = steps.find((step) => step.name === 'Travel Desk - Shares Booking Options');
    const booked = steps.find((step) => step.name === 'Booked');
    expect(desk?.aging).toBe('1 day');
    expect(booked?.at).toBe('2026-12-13T10:00:00Z');
    expect(booked?.aging).toBe('0 days');
  });
});
