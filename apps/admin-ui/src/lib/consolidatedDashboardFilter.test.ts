import { describe, expect, it } from 'vitest';
import {
  dashboardUserCardMetrics,
  usersForDashboardCompany,
} from '@/lib/consolidatedDashboardFilter';

describe('consolidated dashboard company cards', () => {
  const users = [
    { user_id: 'u1', user_name: 'Asha R', company: 'Refex Industries Limited', last_sign_in: new Date().toISOString(), ever_logged_in: true },
    { user_id: 'u2', user_name: 'Bala K', company: 'Venwind Refex Power Limited', ever_logged_in: true },
  ];

  it('keeps the users of the selected company', () => {
    const scoped = usersForDashboardCompany(users, [], 'refex-industries-limited', false);
    expect(scoped.map((user) => user.user_name)).toEqual(['Asha R']);
    const cards = dashboardUserCardMetrics(scoped, false);
    expect(cards.total_users).toBe(1);
    expect(cards.sign_in_today).toBe(1);
  });

  it('uses people on the company records when the roster has no company', () => {
    const roster = [
      { user_id: 'u1', user_name: 'Asha R', ever_logged_in: true },
      { user_id: 'u2', user_name: 'Bala K', ever_logged_in: true },
    ];
    const scoped = usersForDashboardCompany(roster, [{ assignee_id: 'u1', request_id: '1' }], 'refex-industries-limited', false);
    expect(scoped.map((user) => user.user_id)).toEqual(['u1']);
  });

  it('zeros the user cards when the company has no items', () => {
    expect(dashboardUserCardMetrics(users, true).total_users).toBe(0);
  });
});
