export const ACCESS_SECTION_IDS = [
  'cleanup',
  'users',
  'segregation',
  'roles',
  'groups',
  'recommendations',
  'missing',
  'mappings',
  'schema',
  'unresolved',
] as const;

export type AccessSectionId = (typeof ACCESS_SECTION_IDS)[number];

export type AccessSectionPrefs = Record<AccessSectionId, boolean>;

const DEFAULT_VISIBLE: AccessSectionPrefs = {
  cleanup: true,
  users: true,
  segregation: true,
  roles: true,
  groups: true,
  recommendations: true,
  missing: true,
  mappings: true,
  schema: true,
  unresolved: true,
};

function storageKey(scope: string) {
  return `ne_access_section_visible_v1:${scope || 'all'}`;
}

export function loadAccessSectionPrefs(scope: string): AccessSectionPrefs {
  try {
    const raw = localStorage.getItem(storageKey(scope));
    if (!raw) return { ...DEFAULT_VISIBLE };
    const parsed = JSON.parse(raw) as Partial<AccessSectionPrefs>;
    return { ...DEFAULT_VISIBLE, ...parsed };
  } catch {
    return { ...DEFAULT_VISIBLE };
  }
}

export function saveAccessSectionPrefs(scope: string, prefs: AccessSectionPrefs) {
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(prefs));
  } catch {
    /* ignore quota */
  }
}

export function rowMatchesFilter(row: Record<string, unknown>, filter: string): boolean {
  const q = String(filter || '').trim().toLowerCase();
  if (!q) return true;
  return Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(q));
}
