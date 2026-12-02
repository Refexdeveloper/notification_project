# CEO dashboard = NE embed (mirror) — auto-reflect from analytics

CEO Kissflow components use the **same Admin UI** as analytics (`analytics/report-ui`).

| Layer | Behaviour |
|-------|-----------|
| UI | Same React dashboard (`AppDashboardTab`, KPI cards, MIS) |
| Data | **`kissflow_mirror`** when `embed=1` / `mirror=1` (never live Kissflow on CEO) |
| Deploy | Admin UI deploy after analytics merge → **CEO reflects automatically** |

No separate copy into `refex-ceo-dashboards` for presentation.

## Stable CEO paths (nginx on Admin UI)

Host: `https://refex-admin-ui-dhwffeu7pq-el.a.run.app`

| Path | Redirects to |
|------|----------------|
| `/techhelpdesk` | ITSM embed dashboard + mirror |
| `/travel` | Travel embed + mirror |
| `/expense` | Expense embed + mirror |
| `/solar` | Solar embed + mirror |

Settings → `kissflowCeoDashboardUrl()` returns these URLs.  
Update Kissflow component URLs once if they still point at legacy `refex-ceo-dashboards-…`.

Legacy host (optional cutover check only): `LEGACY_CEO_DASHBOARD_HOST` in `ceoDashboardUrls.ts`.

## Analytics workflow

1. Branch `analytics/report-ui` — colours / layout / MIS only  
2. `bash ops/runbooks/49-analytics-merge-to-main-check.sh` → PASS  
3. Merge → deploy **Admin UI** (runbook 28 `deploy-admin` or full UI)  
4. CEO paths above show the new UI + mirror data — **no extra CEO UI PR**

## KPI condition changes

Still keep math identical on main + embed (same code). CEO uses that same code now — no third math host for these four apps.

If you change backend KPI rules, run risk notify (runbook **50**) for Gowtham.

## Checklist

- [ ] Analytics PR allowlist-only (49 PASS)  
- [ ] Admin UI deployed  
- [ ] Spot-check `/techhelpdesk` `/travel` `/expense` `/solar` on Admin UI host  
- [ ] Kissflow component URL uses Admin UI host (not legacy CEO host)  
- [ ] Network: no Kissflow Admin Get-all-items on CEO embed (mirror only)  
