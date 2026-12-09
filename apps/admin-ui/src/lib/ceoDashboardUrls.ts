/**
 * Kissflow CEO component URLs — same Admin UI embed (mirror-backed) that analytics edits.
 * Paths stay stable (/techhelpdesk …); nginx redirects into embed dashboards.
 * analytics/report-ui UI changes → Admin UI deploy → CEO reflects automatically.
 */
export const CEO_DASHBOARD_HOST = 'https://refex-admin-ui-dhwffeu7pq-el.a.run.app';

/** Legacy separate CEO host (pre mirror-unify). Keep for docs / cutover checks only. */
export const LEGACY_CEO_DASHBOARD_HOST = 'https://refex-ceo-dashboards-dhwffeu7pq-el.a.run.app';

/** Top bar title on the legacy CEO dashboards host. */
export const CEO_DASHBOARD_BRAND = 'Chief Technology Officer';

export function isCeoDashboardsHost(hostname?: string): boolean {
  const host = String(
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : ''),
  ).toLowerCase();
  return host.includes('refex-ceo-dashboards');
}

const CEO_DASHBOARD_PATH_BY_APP: Record<string, string> = {
  IT_Service_Management_A00: '/techhelpdesk',
  Expense_and_Travel_Management_A00: '/travel',
  EMS_001_A00: '/expense',
  Solar_Site_Expense_Governance_Syst_A00: '/solar',
};

export function kissflowCeoDashboardUrl(applicationId?: string | null): string {
  const id = String(applicationId || '').trim().replace(/^(production|development)-/i, '');
  const path = CEO_DASHBOARD_PATH_BY_APP[id];
  return path ? `${CEO_DASHBOARD_HOST}${path}` : '';
}
