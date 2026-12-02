---
name: kissflow-ne-access-inventory
description: >-
  Discovers and consolidates Kissflow users, application roles, and groups,
  then recommends application-role group mappings for the Refex Notification
  Engine as a central access layer. Use when the user asks for Kissflow user
  inventory, app-role groups, group mapping, NE access consolidation, Access
  tab work, or Kissflow IAM discovery. Analysis and recommendation only unless
  the user explicitly approves mutations.
---

# Kissflow → Notification Engine access inventory

## Objective

Make the Notification Engine the central user-access management layer for Kissflow applications via application-wise and role-wise user groups.

Two stages:

1. **Discovery and consolidation** — identify activated users, apps they can access, assigned application roles, and existing groups.
2. **Group mapping and configuration** — recommend who belongs in each application-role group; after approval, prepare Kissflow schema and NE config.

**Current work is stage 1 only** unless the user explicitly approves writes.

## Hard constraints

- Do **not** activate/deactivate users, create groups, change membership, or alter permissions unless the user explicitly approves after reviewing the mapping.
- Do **not** mix:
  - **Account roles** (`UserType`: Super Admin, IAM Admin, User Admin, User, …)
  - **Application roles** (`AppRoles` on user detail: Admin, Employee, Finance, …)
  - **Groups** (collections of users used for app access)
- Do **not** assume an activated account has access to every application. Verify membership and application role per app.
- Do **not** merge this into the existing Users (`engagement`) tab or alter Dashboard / mail / other working tabs.
- Ship UI only as the separate application-detail **Access** tab (`?tab=access`).
- Prefer existing NE Kissflow helpers (`services/backend-api/src/lib/kissflowClient.js`, `kissflowDiscovery.js`, admin-ui `kissflowUsers.ts`) over inventing a new client.
- Never print, commit, or hardcode Access Key secrets. If an exposed Kissflow API secret is found in notes/docs, warn the user to rotate it.
- Architecture for **this** repo: Node/Express `backend-api` + Postgres + React `admin-ui`. Do **not** assume FastAPI/Mongo from older RefexOne docs.

## Canonical docs

- https://api.kissflow.com/
- https://community.kissflow.com/
- https://kfdocs.kissflow.com/help/docs/get-started/for-developers
- https://kfdocs.kissflow.com/help/knowledge-base/connections-and-api/get-app-roles-through-api

Auth: `X-Access-Key-Id` / `X-Access-Key-Secret` against `https://{subdomain}.kissflow.{region}/…`.  
Rate limit: 400 calls/min.

## Identity model

| Layer | Source | Examples |
|---|---|---|
| Account role | `UserType` | Super Admin, IAM Admin, User |
| Application role | `AppRoles` on user detail | Admin, Employee, Finance |
| Group | Groups APIs / user `Groups` / backup `Descendants` | PM_Admin, Finance_Approver |

## Discovery path (read-only)

1. List users: `GET /user/2/{account_id}/` (paginate; prefer Active).
2. User detail: `GET /user/2/{account_id}/{user_id}` → Status, Email, UserType, Groups, AppRoles.
3. Inventory existing groups + members (API and/or `UserAndGroup.json` backup).
4. Diff vs expected `{App}_{Role}` groups.
5. Recommend mappings; **STOP for approval**.

## Deliverables checklist (stage 1 UI)

Rendered in Access surfaces (`/access` workspace + app `?tab=access`):

- [x] Activated user list
- [x] Application-wise segregation
- [x] Application-wise role inventory
- [x] Existing Kissflow groups (+ optional group list API merge)
- [x] Existing group membership (from user records)
- [x] Users missing from expected groups
- [x] Recommended new groups
- [x] Recommended user-to-group mapping
- [x] Proposed Kissflow schema structure
- [x] Unresolved discrepancies

## UI rule

- Application detail tab id: `access`, label: **Access**
- Workspace sidebar route: `/access` (does not replace any existing nav item behavior)
- Component: `apps/admin-ui/src/pages/applications/detail/components/AccessTab.tsx`
- Inventory builder: `apps/admin-ui/src/services/accessInventory.ts`
- **Hard isolation:** never edit `EngagementTab`, Dashboard, Records, Connect, Templates, Schedules, Sent, Settings, Global Users, or mail HTML for Access work. Additive wiring only (`backendSurface` tab id, detail `activeTab === 'access'`, `/access` route/nav). Catalog / session-key fallbacks belong on Access surfaces only — not in shared Applications list loaders.
- **Credential persistence:** Access **Save to DB & use** writes Kissflow keys to PostgreSQL `engagement_reporting.kissflow_api_credential` via `PUT /api/v1/settings/kissflow` (admin only). Requires migration `004-kissflow-api-credentials.sql`. Session storage remains for immediate inventory; DB is the durable store after deploy.
- **System apps only:** `/access` inventories **every application already registered in Notification Engine**. Users/AppRoles/groups are pulled automatically from Kissflow APIs — never entered one-by-one. Application detail `?tab=access` scopes to that one system app only.
- Leave `engagement` (Users), Dashboard, Records, and all other tabs unchanged
- Allowed actions in stage 1: Refresh / Load inventory, section hide/filter
- Stage 2 (Admin confirm in Cleanup suggestions): Deactivate user, Create group, Add/Remove group members via `/api/v1/access/mutations/*`

## Stage 2 (Admin-confirmed in UI)

Cleanup suggestions rank inactive / low-input users vs a 500-seat target. Deactivate and group mutations require `confirm:true` and write an audit event. See Access Cleanup panel and `services/backend-api/src/lib/accessCleanup.js`.
