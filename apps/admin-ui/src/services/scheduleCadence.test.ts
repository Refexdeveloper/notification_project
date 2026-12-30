import { describe, expect, it } from 'vitest';
import {
  cadenceStateToCron,
  cronToCadenceState,
  describeScheduleCadence,
} from './scheduleCadence';

describe('twice-daily schedule cadence', () => {
  it('parses every-day morning and evening cron', () => {
    const state = cronToCadenceState('0 9,17 * * *');
    expect(state.pattern).toBe('twice_daily');
    expect(state.time).toBe('09:00');
    expect(state.eveningTime).toBe('17:00');
    expect(cadenceStateToCron(state)).toBe('0 9,17 * * *');
    expect(describeScheduleCadence(state)).toContain('09:00 and 17:00');
  });

  it('parses weekday morning and evening cron', () => {
    const state = cronToCadenceState('0 9,17 * * 1-5');
    expect(state.pattern).toBe('twice_daily_weekdays');
    expect(cadenceStateToCron(state)).toBe('0 9,17 * * 1-5');
  });

  it('keeps a single daily time as daily', () => {
    const state = cronToCadenceState('0 9 * * *');
    expect(state.pattern).toBe('daily');
    expect(cadenceStateToCron(state)).toBe('0 9 * * *');
  });
});
