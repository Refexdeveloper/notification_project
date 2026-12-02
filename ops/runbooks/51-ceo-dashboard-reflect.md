# CEO dashboard reflect (analytics → live CEO)

Analytics fixes NE dashboards from **`kissflow_mirror`**.  
Live CEO URLs are a **separate** Cloud Run host — they do **not** auto-update.

## Stable CEO URLs (do not change paths)

Host: `https://refex-ceo-dashboards-dhwffeu7pq-el.a.run.app`

| App | Path |
|-----|------|
| Tech Helpdesk | `/techhelpdesk` |
| Travel | `/travel` |
| Expense | `/expense` |
| Solar | `/solar` |

Source of URLs in NE: `apps/admin-ui/src/lib/ceoDashboardUrls.ts`

## When analytics (or platform) changes NE UI

### A) Presentation only (colours, card order, layout)

1. Land on NE via `analytics/report-ui` → runbook **49** PASS → Admin UI deploy  
2. Copy the same presentation into `refex-ceo-dashboards` (aasik_ITSM / finance CEO components — see `.cursor/rules/ceo-dashboard-url-parity.mdc`)  
3. Redeploy Cloud Run **`refex-ceo-dashboards`**  
4. Keep public paths unchanged — no new Kissflow zip  

### B) KPI / filter / condition changes (numbers)

Must stay identical on:

1. NE main dashboard  
2. NE embed dashboard  
3. CEO host (`neGcpDashboardMath.js` / related)  

Then redeploy `refex-ceo-dashboards`. Escalate to platform (Pravin / Aasik); analytics alone must not diverge CEO math.

## Checklist before saying “CEO live reflects”

- [ ] NE Admin / Analytics login shows correct cards from mirror  
- [ ] Embed (if used) matches  
- [ ] CEO host code updated for same look **or** same conditions  
- [ ] `refex-ceo-dashboards` redeployed  
- [ ] Spot-check `/techhelpdesk` `/travel` `/expense` `/solar`  
- [ ] If conditions changed: Gowtham notified via runbook **50** (risk path)

## Commands (platform)

```bash
# After analytics UI merge — Admin UI only
DEPLOY_APPROVED=true bash ops/runbooks/28-deploy-backend-api-and-admin-ui-shadow.sh deploy-admin

# Risk / condition change — notify Gowtham first
bash ops/runbooks/50-risk-deploy-notify-gowtham.sh origin/main...HEAD

# CEO host redeploy is outside this repo — use the refex-ceo-dashboards project pipeline
```

## Security reminder

- **Main DB / live Kissflow** — Admin only (Pravin, Aasik)  
- **Mirror** — analytics dashboards / report presentation  
- CEO host redeploy does not grant analytics Kissflow credentials  
