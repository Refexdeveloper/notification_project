import { adoptionCounts, type AdoptionUser } from '@/lib/adoptionReport';
import { leadUsersOnRecords } from '@/lib/appDashboardClientFilter';
import { userMatchesCompanyFilter } from '@/lib/refexCompanies';
import type { AppRecordRow } from '@/services/appRecordsApi';

export type DashboardRosterUser = AdoptionUser & {
  application_id?: string;
};

export function dashboardAppKey(app: { environment?: string; application_id?: string }): string {
  return `${app.environment || ''}-${app.application_id || ''}`;
}

/** Users whose company matches, otherwise the people on this company's records. */
export function usersForDashboardCompany(
  users: DashboardRosterUser[],
  records: AppRecordRow[],
  company: string,
  itsmCompanyMode = false,
): DashboardRosterUser[] {
  const filter = String(company || 'all').trim();
  if (!filter || filter === 'all') return users || [];
  const stamped = (users || []).filter((user) => userMatchesCompanyFilter(user, filter, itsmCompanyMode));
  if (stamped.length) return stamped;
  return leadUsersOnRecords(users || [], records);
}

export function dashboardUserCardMetrics(
  users: DashboardRosterUser[],
  idle: boolean,
): {
  total_users: number;
  sign_in_today: number;
  sign_in_rate_overall: number;
  sign_in_rate_today: number;
} {
  if (idle || !users.length) {
    return { total_users: 0, sign_in_today: 0, sign_in_rate_overall: 0, sign_in_rate_today: 0 };
  }
  const counts = adoptionCounts(users);
  return {
    total_users: counts.all,
    sign_in_today: counts.today,
    sign_in_rate_overall: Math.round((counts.ever / counts.all) * 100),
    sign_in_rate_today: Math.round((counts.today / counts.all) * 100),
  };
}
