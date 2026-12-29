import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  LayoutGrid,
  Users,
  Shield,
  ShieldCheck,
  Mail,
  CalendarClock,
  RefreshCw,
  Rocket,
  History,
  Settings,
  KeyRound,
  Plug,
  Database,
  AtSign,
  Contact,
  Bell,
} from 'lucide-react';

export interface NavItem {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  path: string;
}

/** Product nav: Dashboard → Applications → … */
export const navigationItems: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', hint: 'Metrics & recent sends', icon: LayoutDashboard, path: '/dashboard' },
  { id: 'applications', label: 'Applications', hint: 'Connect Kissflow apps', icon: LayoutGrid, path: '/applications' },
  { id: 'database', label: 'Database', hint: 'Raw Cloud SQL rows by application', icon: Database, path: '/database' },
  { id: 'users', label: 'User management', hint: 'Users by app · Open / Closed / Rejected', icon: Users, path: '/users' },
  { id: 'access', label: 'Access', hint: 'Kissflow users · roles · groups inventory', icon: ShieldCheck, path: '/access' },
  { id: 'platform-users', label: 'Platform users', hint: 'Portal access & roles', icon: Shield, path: '/platform-users' },
  { id: 'templates', label: 'Report templates', hint: 'HTML emails per app', icon: Mail, path: '/templates' },
  { id: 'schedulers', label: 'Schedules', hint: 'When & who to send', icon: CalendarClock, path: '/schedulers' },
  { id: 'schedules', label: 'Schedules', hint: 'Timings, recipients, history', icon: CalendarClock, path: '/schedules' },
  { id: 'followup-reminders', label: 'Follow-up reminders', hint: '30-minute alerts and morning digest', icon: Bell, path: '/followup-reminders' },
  { id: 'sync-logs', label: 'Sync logs', hint: 'Hourly, midnight, and mirror sync by application', icon: RefreshCw, path: '/sync-logs' },
  { id: 'deploy-requests', label: 'Deploy requests', hint: 'Ask, review, and approve production deploys', icon: Rocket, path: '/deploy-requests' },
  { id: 'history', label: 'Sent history', hint: 'What went out', icon: History, path: '/history' },
  { id: 'email-settings', label: 'Settings', hint: 'Email and refresh', icon: KeyRound, path: '/email-settings' },
  { id: 'external-apis', label: 'External APIs', hint: 'GCP APIs used outside Notification Engine, with request logs', icon: Plug, path: '/external-apis' },
  { id: 'comment-mail', label: 'Comment mail', hint: 'Who receives a Tech Help Desk comment', icon: AtSign, path: '/comment-mail' },
  { id: 'refexone-user-list', label: 'RefexOne user list', hint: 'Import RefexOne users into Kissflow dataset', icon: Contact, path: '/refexone-user-list' },
  { id: 'settings', label: 'Settings', hint: 'Users & email setup', icon: Settings, path: '/settings' },
];
