import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  LayoutGrid,
  Users,
  Shield,
  ShieldCheck,
  Mail,
  CalendarClock,
  History,
  Settings,
  KeyRound,
  Plug,
  Database,
  AtSign,
  Terminal,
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
  { id: 'schedules', label: 'Schedules', hint: 'All HTML report schedules · To, Cc, Bcc', icon: CalendarClock, path: '/schedules' },
  { id: 'cron-control', label: 'Cron Control', hint: 'Pause cron · To/Cc · run now · daily sent/failed reports', icon: Terminal, path: '/cron-control' },
  { id: 'history', label: 'Sent history', hint: 'What went out', icon: History, path: '/history' },
  { id: 'email-settings', label: 'Settings', hint: 'SMTP login, app password, and full refresh', icon: KeyRound, path: '/email-settings' },
  { id: 'external-apis', label: 'External APIs', hint: 'GCP APIs used outside Notification Engine, with request logs', icon: Plug, path: '/external-apis' },
  { id: 'comment-mail', label: 'Comment mail', hint: 'Who receives a Tech Help Desk comment', icon: AtSign, path: '/comment-mail' },
  { id: 'settings', label: 'Settings', hint: 'Users & email setup', icon: Settings, path: '/settings' },
];
