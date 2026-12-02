# Analytics mirror report lane

One branch + one permission lane for analytics members: **mirror DB → dashboard / report UI only**.  
Real-time Kissflow APIs, Admin settings, schedules, and mail are **restricted**.

## What analytics may do (Cursor)

On branch **`analytics/report-ui`**, using Cursor:

| OK | Not OK |
|----|--------|
| Change dashboard **colours**, card order, layout, spacing | Call or add Kissflow **live APIs** |
| Rearrange KPI cards / MIS columns / labels | Touch credentials, Settings, Schedules |
| Fix report **presentation** from **mirror** data already on screen | Change ingest, schedule-runner, SMTP, Cloud Scheduler |
| Deploy **Admin UI** after merge (platform or UI-only pipeline) | Deploy schedule-runner / provision schedulers |

Login role: **`ANALYTICS`** (created by Admin under Platform users).  
Nav is trimmed: Dashboard, Applications (cards/MIS/Users), Database, History — no Settings / Access / Schedules.

Data plane: backend already serves non-Admin from **`kissflow_mirror`** (no live Kissflow on dashboard GET / refresh).

## Branch (give this to analytics)

```text
analytics/report-ui
```

- Base: `main` (after mirror + ANALYTICS role are on main — commit `7efebe1`+)
- Analytics open PRs **from this branch only** into `main`
- Platform reviews via CODEOWNERS on forbidden paths

Cursor rule (auto for allowed UI files): [`.cursor/rules/analytics-mirror-report-lane.mdc`](../../.cursor/rules/analytics-mirror-report-lane.mdc)

Allowlist file: [`ops/runbooks/analytics-allowlist.txt`](analytics-allowlist.txt)

## Allowed paths (only these)

See `analytics-allowlist.txt`. Summary:

- `AppDashboardTab` / `RecordsTab` / `EngagementTab` / dashboard pages
- KPI card components (`EmbedKpiCard`, etc.), shared UI under `components/ui`
- Presentation helpers (no new Kissflow HTTP)
- This runbook + allowlist + analytics Cursor rule

## Forbidden (platform / Admin only)

- Kissflow credentials, `settingsKissflow`, Secret Manager
- `cloudSchedulerSync`, schedule provision, schedule-runner deploy
- Ingest / engagement-pipeline / live overlay scripts
- `mirrorStore` writers, migrations (unless platform asks)
- SMTP / outbox / test-send conditions
- KPI **business rules** that must stay equal on CEO host (Opened/Closed Today, entity) — escalate to platform for NE + CEO parity

## Merge → main (must not affect mail / APIs)

**Before merge, platform or analytics lead runs:**

```bash
bash ops/runbooks/49-analytics-merge-to-main-check.sh origin/main...analytics/report-ui
```

### Merge checklist

- [ ] Branch is `analytics/report-ui` (or PR from it)
- [ ] `49-analytics-merge-to-main-check.sh` **PASS**
- [ ] Diff has **no** `services/backend-api`, `engagement-pipeline`, `db/migrations`, scheduler runbooks
- [ ] No new Kissflow fetch / `force_live` / credential strings
- [ ] Login as Analytics: cards/MIS look correct; Network tab has **no** Kissflow host
- [ ] Admin can still live-refresh (Admin-only)
- [ ] Merge to `main`
- [ ] Deploy **Admin UI only** (`28-deploy-backend-api-and-admin-ui-shadow.sh` admin path) — **do not** run `32-deploy-schedule-runner.sh`
- [ ] CEO live reflect: `bash ops/runbooks/51-ceo-dashboard-reflect-check.sh` then follow [`51-ceo-dashboard-reflect.md`](51-ceo-dashboard-reflect.md)

If check fails → fix PR; **do not merge**.

## Main / secure deploy (Pravin, Aasik) — Gowtham mail

If a deploy/merge touches **anything outside** the analytics allowlist (main DB, APIs, schedulers, ingest):

```bash
bash ops/runbooks/50-risk-deploy-notify-gowtham.sh origin/main...HEAD
```

- **To:** `gowtham.s@refex.co.in`  
- **Cc:** Pravin + Aasik  
- Runbook **28** also calls this automatically before build/deploy (set `RISK_NOTIFY=false` to skip).

Analytics-only UI diffs do **not** send this mail.

## Admin handoff (create Analytics access)

1. Platform users → create user → role **Analytics**
2. Git: write access to `analytics/*` only (optional CODEOWNERS protect `main`)
3. Point them at this runbook + branch `analytics/report-ui`
4. Tell them: Cursor may only edit allowlisted UI; run `49-…-check.sh` before asking for merge
5. Cloud SQL RO on `kissflow_mirror` if they query DB directly — **no** Kissflow/SMTP secrets

## Mirror data (they do not sync)

Platform already runs:

- **00:00** + **05:30** IST reconcile  
- Mail **T−2h** dirty pre-sync  

Analytics only **consume** mirror data for UI.

## CEO dashboard (auto-reflect)

CEO paths on **Admin UI** (`/techhelpdesk` …) are the **same embed UI** analytics edits.  
After Admin UI deploy, CEO shows those changes and uses **mirror** data.  
See [`51-ceo-dashboard-reflect.md`](51-ceo-dashboard-reflect.md).
