# Kissflow access inventory — API & identity reference

## Base URL

```
https://{subdomain}.kissflow.{region}/{service}/{version}/...
```

Refex hosts commonly used in this repo:

- Production: `refexgroup.kissflow.com`
- Development: `development-refexgroup.kissflow.com`

## Authentication

| Header | Value |
|---|---|
| `X-Access-Key-Id` | Access key ID |
| `X-Access-Key-Secret` | Access key secret |

Keys are user-scoped. Prefer server-side calls. Rotate if exposed.

## Core user endpoints

| Step | Method + path |
|---|---|
| List users | `GET /user/2/{account_id}/?page_number=&page_size=` |
| User detail | `GET /user/2/{account_id}/{user_id}` |

User detail is required for **AppRoles**. Official note: app roles live on the user record; there is no separate “list all app roles” catalog endpoint for this workflow.

## Field map (do not mix)

| Concept | Typical JSON fields | Notes |
|---|---|---|
| Account role | `UserType` | Account privilege, not app access |
| Application role | `AppRoles` (`_id`, `Name`) | Per-application role assignment |
| Groups | `Groups`, `UserGroups`, backup `Descendants` | Membership collections |
| Status | `Status` | Active, InActive, Invited, … |
| Identity | `_id`, `Email`, `Name` | Stable join keys |

## Backup export (offline inventory)

From Kissflow backup / community docs (`UserAndGroup.json`):

| `Kind` | Meaning |
|---|---|
| `User` | Human user |
| `ExternalUser` | Portal external user |
| `ServiceAccount` | Automation account (`SA-…`) |
| `Group` / `ExternalGroup` | Group |
| `Role` / `AppRole` | Permission level (`AppRole` ids often `Ro…`) |

## Rate limits

- ~400 API calls per minute (programmatic + UI)
- Detail-enrich users with concurrency + backoff
- Existing helpers: `fetchAllKissflowUsers`, `enrichKissflowUsersWithDetails` (backend), admin-ui `kissflowUsers.ts`

## Repo helpers (prefer these)

| Area | Path |
|---|---|
| Backend Kissflow client | `services/backend-api/src/lib/kissflowClient.js` |
| Discovery | `services/backend-api/src/lib/kissflowDiscovery.js` |
| Admin user fetch | `apps/admin-ui/src/services/kissflowUsers.ts` |
| Access tab UI | `apps/admin-ui/src/pages/applications/detail/components/AccessTab.tsx` |
| Access inventory builder | `apps/admin-ui/src/services/accessInventory.ts` |

## Naming examples (recommendations only)

| Application | Role | Recommended group |
|---|---|---|
| Project Management | Admin | `PM_Admin` |
| Project Management | Employee | `PM_Employee` |
| Finance | Admin | `Finance_Admin` |
| Finance | Approver | `Finance_Approver` |

These are naming examples, not confirmed live Kissflow applications or groups.
