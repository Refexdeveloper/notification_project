/**
 * Kissflow CEO component URLs — same Admin UI embed (mirror-backed) that analytics edits.
 * Paths stay stable (/techhelpdesk …); nginx redirects into embed dashboards.
 * analytics/report-ui UI changes → Admin UI deploy → CEO reflects automatically.
 */
export const CEO_DASHBOARD_HOST = 'https://refex-admin-ui-dhwffeu7pq-el.a.run.app';

/** Legacy separate CEO host (pre mirror-unify). Keep for docs / cutover checks only. */
export const LEGACY_CEO_DASHBOARD_HOST = 'https://refex-ceo-dashboards-dhwffeu7pq-el.a.run.app';

/** Greeting name on the legacy CEO dashboards host, replacing "Refex Analytics". */
export const CEO_GREETING_NAME = 'Chief Technology Officer';

export function isCeoDashboardsHost(hostname?: string): boolean {
  const host = String(
    hostname ?? (typeof window !== 'undefined' ? window.location.hostname : ''),
  ).toLowerCase();
  return host.includes('refex-ceo-dashboards');
}

/** Keep every other name. On the CEO host, the greeting name Refex Analytics becomes the officer title. */
export function ceoGreetingName(name: string, hostname?: string): string {
  const trimmed = String(name || '').trim();
  if (!isCeoDashboardsHost(hostname)) return trimmed;
  if (trimmed.toLowerCase() === 'refex analytics') return CEO_GREETING_NAME;
  return trimmed;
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
