/**
 * Kissflow CEO component URLs — aasik_ITSM CEO packs hosted on refex-ceo-dashboards
 * (CeoUrlHost: /techhelpdesk /travel /expense /solar).
 * Not the Notification Engine Admin UI embed (/applications/…?embed=1).
 */
export const CEO_DASHBOARD_HOST = 'https://refex-ceo-dashboards-dhwffeu7pq-el.a.run.app';

/** Same host — kept for callers that still import the legacy name. */
export const LEGACY_CEO_DASHBOARD_HOST = CEO_DASHBOARD_HOST;

/** Admin UI host — NE embed / analytics only. Do not use for Kissflow CEO component URLs. */
export const ADMIN_UI_CEO_SHORT_HOST = 'https://refex-admin-ui-dhwffeu7pq-el.a.run.app';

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
