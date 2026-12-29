import { Navigate, type RouteObject } from "react-router-dom";
import PrototypeOnlyGate from "@/components/routing/PrototypeOnlyGate";
import DashboardPage from "@/pages/dashboard/page";
import ApplicationsPage from "@/pages/applications/page";
import ApplicationDetail from "@/pages/applications/detail/page";
import ResourceWorkspaceRoute from "@/components/routing/ResourceWorkspaceRoute";
import DataformRedirect from "@/pages/applications/DataformRedirect";
import TemplatesPage from "@/pages/templates/page";
import TemplateDetailPage from "@/pages/templates/detail/page";
import SchedulersPage from "@/pages/schedulers/page";
import SchedulerDetailPage from "@/pages/schedulers/detail/page";
import SchedulesPage from "@/pages/schedules/page";
import ScheduleDetailPage from "@/pages/schedules/detail/page";
import SyncLogsPage from "@/pages/sync-logs/page";
import DeployRequestsPage from "@/pages/deploy-requests/page";
import { isBackendApiMode } from "@/services/backendApi";
import HistoryPage from "@/pages/history/page";
import LogsPage from "@/pages/logs/page";
import AuditLogsPage from "@/pages/audit-logs/page";
import SettingsPage from "@/pages/settings/page";
import EmailSettingsPage from "@/pages/email-settings/page";
import ExternalApisPage from "@/pages/external-apis/page";
import CommentMailPage from "@/pages/comment-mail/page";
import FollowupRemindersPage from "@/pages/followup-reminders/page";
import RefexoneUserListPage from "@/pages/refexone-user-list/page";
import UsersPage from "@/pages/users/page";
import AccessPage from "@/pages/access/page";
import PlatformUsersPage from "@/pages/platform-users/page";
import DatabasePage from "@/pages/database/page";
import LoginPage from "@/pages/login/page";
import ResetPasswordPage from "@/pages/reset-password/page";
import NotFound from "@/pages/NotFound";

const routes: RouteObject[] = [
  { path: "/login", element: <LoginPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  { path: "/", element: <Navigate to="/dashboard" replace /> },
  { path: "/dashboard", element: <DashboardPage /> },
  // /techhelpdesk /travel /expense /solar → nginx 302 to refex-ceo-dashboards (aasik_ITSM CEO).
  { path: "/applications", element: <ApplicationsPage /> },
  {
    path: "/applications/:id/resources/:resourceId",
    element: <ResourceWorkspaceRoute />,
  },
  {
    path: "/applications/:id/dataforms/:formId",
    element: <DataformRedirect />,
  },
  { path: "/applications/:id", element: <ApplicationDetail /> },
  { path: "/users", element: <UsersPage /> },
  { path: "/access", element: <AccessPage /> },
  { path: "/platform-users", element: <PlatformUsersPage /> },
  { path: "/database", element: <DatabasePage /> },
  { path: "/database/:applicationId", element: <DatabasePage /> },
  { path: "/templates/:id", element: <TemplateDetailPage /> },
  { path: "/templates", element: <TemplatesPage /> },
  {
    path: "/schedulers/:id",
    element: (
      <PrototypeOnlyGate>
        <SchedulerDetailPage />
      </PrototypeOnlyGate>
    ),
  },
  {
    path: "/schedulers",
    element: (
      <PrototypeOnlyGate>
        <SchedulersPage />
      </PrototypeOnlyGate>
    ),
  },
  {
    path: "/schedules",
    element: isBackendApiMode() ? <SchedulesPage /> : <Navigate to="/schedulers" replace />,
  },
  {
    path: "/schedules/:scheduleId",
    element: isBackendApiMode() ? <ScheduleDetailPage /> : <Navigate to="/schedulers" replace />,
  },
  {
    path: "/sync-logs",
    element: isBackendApiMode() ? <SyncLogsPage /> : <Navigate to="/schedulers" replace />,
  },
  {
    path: "/deploy-requests",
    element: isBackendApiMode() ? <DeployRequestsPage /> : <Navigate to="/schedulers" replace />,
  },
  {
    path: "/history",
    element: <HistoryPage />,
  },
  { path: "/logs", element: <PrototypeOnlyGate><LogsPage /></PrototypeOnlyGate> },
  { path: "/audit-logs", element: <PrototypeOnlyGate><AuditLogsPage /></PrototypeOnlyGate> },
  {
    path: "/settings",
    element: (
      <PrototypeOnlyGate>
        <SettingsPage />
      </PrototypeOnlyGate>
    ),
  },
  { path: "/email-settings", element: <EmailSettingsPage /> },
  { path: "/external-apis", element: <ExternalApisPage /> },
  { path: "/comment-mail", element: <CommentMailPage /> },
  { path: "/followup-reminders", element: <FollowupRemindersPage /> },
  { path: "/refexone-user-list", element: <RefexoneUserListPage /> },
  { path: "*", element: <NotFound /> },
];

export default routes;
