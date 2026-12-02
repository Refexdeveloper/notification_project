import { apiV1Fetch, isBackendApiMode } from '@/services/backendApi';
import type { AccessInventoryResult } from '@/services/accessInventory';

type FetchOptions = {
  environment?: string;
  applicationId?: string;
  applicationName?: string;
  refresh?: boolean;
};

export function accessInventoryUsesServer(): boolean {
  return isBackendApiMode();
}

/** Read or refresh the PostgreSQL snapshot. Null only when the API cannot be reached. */
export async function fetchStoredAccessInventory(
  options: FetchOptions = {},
): Promise<AccessInventoryResult | null> {
  if (!isBackendApiMode()) return null;
  const environment = options.environment || 'production';
  const params = new URLSearchParams({ environment });
  if (options.applicationId) params.set('applicationId', options.applicationId);
  if (options.applicationName) params.set('applicationName', options.applicationName);

  const path = options.refresh
    ? `/access/inventory/refresh?${params.toString()}`
    : `/access/inventory?${params.toString()}`;

  const res = await apiV1Fetch<AccessInventoryResult>(
    path,
    options.refresh ? { method: 'POST', body: JSON.stringify({ environment }) } : { cache: 'no-store' },
    { timeoutMs: options.refresh ? 180000 : 30000 },
  );

  if (res.data) return res.data;
  if (!res.ok) {
    return {
      ok: false,
      pendingDataAccess: true,
      generatedAt: new Date().toISOString(),
      applicationLabel: options.applicationName || 'Access inventory',
      summary: {
        activatedUsers: 0,
        userRoleRows: 0,
        groupsObserved: 0,
        rolesObserved: 0,
        missingMemberships: 0,
        recommendedNewGroups: 0,
      },
      users: [],
      segregation: [],
      roleInventory: [],
      groups: [],
      recommendations: [],
      missingMemberships: [],
      mappings: [],
      proposedSchema: [],
      unresolved: [],
      errors: [res.error || 'Could not read the access inventory snapshot'],
      warning: res.error || 'Access inventory is stored in PostgreSQL kissflow_access_inventory.',
    };
  }
  return null;
}
