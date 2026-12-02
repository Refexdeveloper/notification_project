# Analytics mirror report lane

Power BI–style lane for the analytics team: **kissflow_mirror + report / CEO presentation only**.

Platform owns: Kissflow credentials, ingest, Cloud Scheduler, schedule-runner, SMTP, mirror writers (queue / 00:00 / 05:30 / T-2h).

## Roles

| Platform role | Kissflow live APIs | Data plane | UI |
|---------------|--------------------|------------|-----|
| `ADMIN` | Yes (refresh, settings, inventory) | Live + PG | Full Admin UI |
| `ANALYTICS` | **No** | `kissflow_mirror` only | Dashboard, Applications (cards/MIS/Users), Database, History |
| `VIEWER` | **No** | `kissflow_mirror` (same read gate) | Broader read-only nav (not analytics-trimmed) |

Create analytics users in **Platform users** with role **Analytics**.

## Git branch

- Branch: `analytics/report-ui`
- Base: `main` after mirror + role gates are merged
- PR review: CODEOWNERS requires platform review on forbidden paths

## Allowed paths (analytics may change)

- `apps/admin-ui/src/pages/applications/detail/components/AppDashboardTab.tsx`
- `apps/admin-ui/src/pages/applications/detail/components/RecordsTab.tsx`
- `apps/admin-ui/src/pages/applications/detail/components/EngagementTab.tsx`
- KPI / MIS presentation components under `apps/admin-ui/src/components/`
- Embed presentation helpers that do **not** add Kissflow HTTP
- Docs under `ops/runbooks/46-analytics-mirror-report-lane.md`

## Forbidden paths (platform only)

- `services/backend-api/src/routes/settingsKissflow.js` and credential migrations
- `services/backend-api/src/lib/cloudSchedulerSync.js`, `ops/runbooks/32-provision-schedulers*`, `36-schedule-hourly*`, `47-schedule-mirror*`, `48-provision-mail-presync*`
- `ops/runbooks/32-deploy-schedule-runner.sh`, `services/engagement-pipeline/**` ingest/render/send
- `services/backend-api/src/lib/mirrorStore.js`, `db/migrations/006-*` (unless platform asks)
- SMTP / outbox / test-send condition changes
- Secret Manager / `.env` / Kissflow API keys

## Local / deploy

1. **No Kissflow credentials** in analytics local env.
2. Point backend at Cloud SQL with **read** access to `kissflow_mirror` (and read for `engagement_reporting` metadata as needed by Admin UI).
3. Deploy **Admin UI** (and backend-api only if platform merges API changes). **Never** run `32-deploy-schedule-runner.sh` or scheduler provision scripts.
4. CEO host (`refex-ceo-dashboards`): presentation-only under the same allow/deny; KPI **condition** parity stays platform (see `.cursor/rules/ceo-dashboard-url-parity.mdc`).

## Verify before merge

- [ ] Login as `ANALYTICS` — sidebar has no Settings / Schedules / Access / Platform users / External APIs
- [ ] App detail shows Dashboard / Records / Users / Sent only
- [ ] Network tab: no Kissflow host calls; dashboard `data_source` / `data_plane` is `kissflow_mirror` when mirror is bootstrapped
- [ ] Admin login can still POST `/api/v1/dashboard/refresh`
- [ ] PR does not touch scheduler, credentials, or schedule-runner

## Access handoff checklist (platform)

1. Apply migration: `db/migrations/006-kissflow-mirror-and-analytics-role.sql`
2. Bootstrap mirror: `DEPLOY_APPROVED=true bash ops/runbooks/46-bootstrap-kissflow-mirror.sh`
3. Schedule reconcile: `DEPLOY_APPROVED=true bash ops/runbooks/47-schedule-mirror-reconcile.sh`
4. Mail T-2h companions: `DEPLOY_APPROVED=true bash ops/runbooks/48-provision-mail-presync-jobs.sh` (after backend-api deploy with `cloudSchedulerSync` changes)
5. Create `ANALYTICS` platform users
6. Grant Git write to `analytics/*` branches
7. Cloud SQL: RO role `GRANT USAGE ON SCHEMA kissflow_mirror; GRANT SELECT ON ALL TABLES IN SCHEMA kissflow_mirror TO ne_analytics_ro;`
8. Do **not** grant Secret Manager Kissflow/SMTP secrets to analytics SA
9. Open / push branch `analytics/report-ui` for their day-to-day UI work

## Mirror sync reminder

- **00:00** and **05:30** IST — full reconcile (`47-schedule-mirror-reconcile.sh`)
- **Mail cron − 2h** — dirty pre-sync only (`/api/v1/ops/mirror-presync`)
- Scheduled mail still ingests into `engagement_reporting`; then refreshes mirror. Opt-in `USE_MIRROR_FOR_MAIL=true` on schedule-runner skips live KPI overlay after parity is proven.
