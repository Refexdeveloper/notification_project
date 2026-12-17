# Deploy — Platform users Save fix
User asked: pull latest + fix Save (Power BI login / platform users).
## Changes
- [x] apps/admin-ui: platform-users edit modal shows errors, saving state, role preference
- [x] services/backend-api: reject production auth stub for platform-users mutations; harden missing role
- [x] Power BI password reset on live while verifying API: powerbi@refex.co.in
## Protected areas
- [ ] speed / incremental sync — not touched
- [ ] KPI/status — not touched
- [ ] schedules / email formats — not touched
## Runbook
- [x] 28 build-deploy (admin-ui + backend-api) live traffic
