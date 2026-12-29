import type { LucideIcon } from 'lucide-react';
import {
  Home,
  LayoutDashboard,
  Radar,
  Mail,
  CalendarClock,
  History,
  Users,
  Plug,
  Layers,
  Settings,
  Table2,
  Shield,
} from 'lucide-react';
import { navigationItems, type NavItem } from '@/mocks/navigation';
import { isBackendApiMode } from '@/services/backendApi';

export type AppDetailTabId =
  | 'overview'
  | 'dashboard'
  | 'connection'
  | 'discovery'
  | 'resources'
  | 'records'
  | 'engagement'
  | 'access'
  | 'templates'
  | 'schedulers'
  | 'history'
  | 'settings';

export type AppDetailTab = {
  id: AppDetailTabId;
  label: string;
  icon: LucideIcon;
  /** Hidden in backend-api mode (prototype / localStorage only). */
  prototypeOnly?: boolean;
};

/** All application detail tabs (prototype mode). */
export const APP_DETAIL_TABS: AppDetailTab[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'records', label: 'Records', icon: Table2 },
  { id: 'overview', label: 'Overview', icon: Home },
  { id: 'connection', label: 'Connect', icon: Plug, prototypeOnly: true },
  { id: 'discovery', label: 'Sync fields', icon: Radar },
  { id: 'resources', label: 'Processes', icon: Layers, prototypeOnly: true },
  { id: 'engagement', label: 'Users', icon: Users },
  { id: 'access', label: 'Access', icon: Shield },
  { id: 'templates', label: 'Templates', icon: Mail },
  { id: 'schedulers', label: 'Schedules', icon: CalendarClock },
  { id: 'history', label: 'Sent', icon: History },
  { id: 'settings', label: 'App settings', icon: Settings },
];

/** Sidebar routes hidden in backend-api mode (prototype / localStorage only, or Kissflow-owned). */
/** Keep Users + Platform users visible in backend mode. Login will use these portal accounts. */
const PROTOTYPE_NAV_IDS = new Set(['templates', 'schedulers', 'settings']);

export function applicationDetailTabs(): AppDetailTab[] {
  if (!isBackendApiMode()) return APP_DETAIL_TABS;
  return APP_DETAIL_TABS.filter((tab) => !tab.prototypeOnly);
}

/** Refexone embed: Dashboard + Records; Project Tracker also gets Users.
 * Access inventory is intentionally excluded from embed — separate flow only. */
const EMBED_TAB_IDS = new Set<AppDetailTabId>(['dashboard', 'records']);

export function applicationDetailTabsForEmbed(applicationId?: string): AppDetailTab[] {
  const ids = new Set<AppDetailTabId>(EMBED_TAB_IDS);
  const hay = String(applicationId || '').toLowerCase();
  if (hay.includes('project_management') || hay.includes('project_management_tracker')) {
    ids.add('engagement'); // Users
  }
  // Never add 'access' here — Access stays a separate admin surface.
  return APP_DETAIL_TABS.filter((tab) => ids.has(tab.id));
}

/** Backend-only sidebar routes (PostgreSQL); prototype mode keeps its own Schedules page. */
const BACKEND_ONLY_NAV_IDS = new Set(['schedules', 'sync-logs', 'deploy-requests']);

/** Analytics role: dashboards / apps / MIS records / users only — no credentials or schedulers. */
const ANALYTICS_NAV_IDS = new Set(['dashboard', 'applications', 'database', 'users', 'history']);

const ANALYTICS_APP_TAB_IDS = new Set<AppDetailTabId>(['dashboard', 'records', 'engagement', 'history']);

export function sidebarNavigationItems(role?: string): NavItem[] {
  const upper = String(role || '').toUpperCase();
  let items: NavItem[];
  if (!isBackendApiMode()) {
    items = navigationItems.filter((item) => !BACKEND_ONLY_NAV_IDS.has(item.id));
  } else {
    items = navigationItems.filter((item) => !PROTOTYPE_NAV_IDS.has(item.id));
  }
  if (upper === 'ANALYTICS') {
    return items.filter((item) => ANALYTICS_NAV_IDS.has(item.id));
  }
  return items;
}

export function applicationDetailTabsForRole(role?: string, applicationId?: string, embed?: boolean): AppDetailTab[] {
  if (embed) return applicationDetailTabsForEmbed(applicationId);
  const tabs = applicationDetailTabs();
  if (String(role || '').toUpperCase() === 'ANALYTICS') {
    return tabs.filter((tab) => ANALYTICS_APP_TAB_IDS.has(tab.id));
  }
  return tabs;
}

export function isPrototypeOnlyAppTab(tabId: string): boolean {
  const tab = APP_DETAIL_TABS.find((t) => t.id === tabId);
  return Boolean(tab?.prototypeOnly);
}

export function defaultApplicationTab(): AppDetailTabId {
  return 'dashboard';
}
