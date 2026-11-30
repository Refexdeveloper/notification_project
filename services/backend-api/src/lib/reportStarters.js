'use strict';

const fs = require('fs');
const path = require('path');
const { defaultReportHtml } = require('./defaultReportHtml');
const { repoRoot } = require('./templateContent');

function readSeedHtml(relativePath) {
  const full = path.join(repoRoot(), relativePath);
  if (!fs.existsSync(full)) {
    // Cloud Run image copies seeds to /app/db/seeds
    const alt = path.join('/app', relativePath);
    if (fs.existsSync(alt)) {
      return fs.readFileSync(alt, 'utf8');
    }
    return null;
  }
  return fs.readFileSync(full, 'utf8');
}

function simpleMetricStarter(appName) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="color-scheme" content="light only">
<title>{{ReportTitle}}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef0f2 !important;" bgcolor="#eef0f2">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef0f2 !important;" bgcolor="#eef0f2">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="background-color:#ffffff !important;border-radius:10px;overflow:hidden;" bgcolor="#ffffff">

<tr><td style="padding:26px 32px;" bgcolor="#ffffff">
<img src="https://storage.googleapis.com/aasik-refex-report-assets/refexone-logo.png" alt="refexOne" width="140" height="27" style="display:block;max-width:140px;height:auto;">
<div style="font-size:18px;font-weight:bold;color:#1a1a1a !important;margin-top:14px;">{{ReportTitle}}</div>
<div style="font-size:12px;color:#6b6b6b !important;margin-top:4px;">${appName} · Generated {{ReportDate}}</div>
</td></tr>

<tr><td style="padding:8px 32px 20px 32px;" bgcolor="#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="32%" align="center" style="border:1px solid #dfe8f2;border-radius:8px;padding:16px 8px;">
<div style="font-size:22px;font-weight:bold;color:#1a1a1a !important;">{{TotalTickets}}</div>
<div style="font-size:11px;color:#5b7ba3 !important;margin-top:4px;">Total</div>
</td>
<td width="2%"></td>
<td width="32%" align="center" style="border:1px solid #f2e2c4;border-radius:8px;padding:16px 8px;">
<div style="font-size:22px;font-weight:bold;color:#1a1a1a !important;">{{OpenTickets}}</div>
<div style="font-size:11px;color:#9a7a3a !important;margin-top:4px;">Open</div>
</td>
<td width="2%"></td>
<td width="32%" align="center" style="border:1px solid #c7ead4;border-radius:8px;padding:16px 8px;">
<div style="font-size:22px;font-weight:bold;color:#1a1a1a !important;">{{ClosedTickets}}</div>
<div style="font-size:11px;color:#3f8f63 !important;margin-top:4px;">Closed</div>
</td>
</tr></table>
</td></tr>

<tr><td style="padding:8px 32px 24px 32px;" bgcolor="#ffffff">
<div style="font-size:12px;font-weight:bold;color:#8a8a8a !important;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px;">Details</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #ececea;border-radius:8px;overflow:hidden;">
<tr style="background-color:#0f6b4c;" bgcolor="#0f6b4c">
<td style="padding:10px 14px;color:#ffffff !important;font-size:12px;font-weight:bold;">User</td>
<td style="padding:10px 14px;color:#ffffff !important;font-size:12px;font-weight:bold;">Last Signed In</td>
<td style="padding:10px 14px;color:#ffffff !important;font-size:12px;font-weight:bold;" align="center">Open</td>
<td style="padding:10px 14px;color:#ffffff !important;font-size:12px;font-weight:bold;" align="center">Closed</td>
</tr>
{{UserTableHtml}}
</table>
<p style="margin:14px 0 0;font-size:12px;color:#6b6b6b !important;line-height:1.5;">{{ReportBody}}</p>
</td></tr>

<tr><td style="padding:14px 32px 22px 32px;border-top:1px solid #ececea;font-size:11px;color:#8a9aa5 !important;" bgcolor="#ffffff">
{{CompanyName}} · Automated report — do not reply
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}

const STARTER_CATALOG = [
  {
    id: 'itsm',
    name: 'ITSM engagement report',
    description: 'Same layout as the live Tech Helpdesk email (sign-in + tickets + user table).',
    seed_path: 'db/seeds/itsm-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'SignedInUsers',
      'SignInRate',
      'SignedInToday',
      'SignInRateToday',
      'NeverSignedIn',
      'TotalUsers',
      'TotalTickets',
      'OpenTickets',
      'ClosedTickets',
      'SlaBreachedTotal',
      'OpenedToday',
      'ClosedToday',
      'SourceBreakdownHtml',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['IT_Service_Management_A00', 'itsm'],
  },
  {
    id: 'itsm-extrovis',
    name: 'Extrovis ITSM report',
    description: 'Extrovis entity tickets only — no user sign-in overview. Users limited to @extrovis.com.',
    seed_path: 'db/seeds/itsm-extrovis-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalTickets',
      'OpenTickets',
      'ClosedTickets',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'OpenedToday',
      'ClosedToday',
      'SourceBreakdownHtml',
      'UserTableHtml',
      'SapTickets',
      'SapOpenTickets',
      'SapClosedTickets',
      'SapAgentTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['extrovis', 'IT_Service_Management_A00'],
  },
  {
    id: 'itsm-kavispharma',
    name: 'Kavis Pharma ITSM report',
    description: 'KavisPharma entity tickets only on the Extrovis process — same layout as Extrovis (no sign-in overview). Users limited to @kavispharma.com.',
    seed_path: 'db/seeds/itsm-kavispharma-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalTickets',
      'OpenTickets',
      'ClosedTickets',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'OpenedToday',
      'ClosedToday',
      'SourceBreakdownHtml',
      'UserTableHtml',
      'SapTickets',
      'SapOpenTickets',
      'SapClosedTickets',
      'SapAgentTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['kavispharma', 'kavis', 'IT_Service_Management_A00'],
  },
  {
    id: 'itsm-modepro',
    name: 'ModePro ITSM report',
    description: 'ModePro entity tickets only on the Extrovis process — same layout as Extrovis (no sign-in overview). Users limited to @modepro.com.',
    seed_path: 'db/seeds/itsm-modepro-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalTickets',
      'OpenTickets',
      'ClosedTickets',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'OpenedToday',
      'ClosedToday',
      'SourceBreakdownHtml',
      'UserTableHtml',
      'SapTickets',
      'SapOpenTickets',
      'SapClosedTickets',
      'SapAgentTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['modepro', 'IT_Service_Management_A00'],
  },
  {
    id: 'pm',
    name: 'Project Management portfolio report',
    description:
      'Today’s activity, then Total / In Progress / Completed for projects, all tasks, individual tasks, and sub-tasks.',
    seed_path: 'db/seeds/pm-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalProjects',
      'OpenProjects',
      'CompletedProjects',
      'TotalTasks',
      'PendingTasks',
      'CompletedTasks',
      'LinkedTasks',
      'IndividualTasks',
      'IndividualPending',
      'IndividualCompleted',
      'TotalSubTasks',
      'PendingSubTasks',
      'CompletedSubTasks',
      'SlaBreachedTasks',
      'SlaBreachedSubTasks',
      'AtRiskTasks',
      'SlaLateNote',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['Project_Management_Tracker_A00', 'pm', 'project'],
    recommended_resources: {
      process_ids: ['Project_Sub_Task_A01', 'Sub_Task_Process_A00'],
      board_ids: ['Project_Management_A01'],
    },
  },
  {
    id: 'pm-ril-rmc',
    name: 'Project Management · RIL_RMC entity report',
    description:
      'RMC project report. One MIS table: user, last sign-in, workflow step, pending with, days, pending and completed. Other entities stay on the common Project Management report.',
    seed_path: 'db/seeds/pm-ril-rmc-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityCode',
      'EntityName',
      'EntityScope',
      'TotalProjects',
      'OpenProjects',
      'CompletedProjects',
      'TotalTasks',
      'PendingTasks',
      'CompletedTasks',
      'LinkedTasks',
      'IndividualTasks',
      'IndividualPending',
      'IndividualCompleted',
      'TotalSubTasks',
      'PendingSubTasks',
      'CompletedSubTasks',
      'SlaBreachedTasks',
      'SlaBreachedSubTasks',
      'AtRiskTasks',
      'SlaLateNote',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['Project_Management_Tracker_A00', 'pm', 'project', 'ril_rmc'],
    recommended_resources: {
      process_ids: ['Project_Sub_Task_A01', 'Sub_Task_Process_A00'],
      board_ids: ['Project_Management_A01'],
    },
    default_entity: 'RIL_RMC',
  },
  {
    id: 'solar-reinvestment',
    name: 'Solar Reinvestment Request report',
    description:
      'Solar Expense Hub layout with Total / Open / Closed / SLA Breached (past Kissflow Deadline while open) + Operation vs Finance (Open / Closed / Rejected; Operation Closed = moved to Finance) + MIS user table. Drafts excluded.',
    seed_path: 'db/seeds/solar-reinvestment-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalRequests',
      'SignInRateToday',
      'OpenRequests',
      'ClosedRequests',
      'SlaBreachedTotal',
      'OpenedToday',
      'ClosedToday',
      'CategorySectionsHtml',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['Solar_Site_Expense_Governance_Syst_A00', 'solar', 'reinvestment', 'technician_reimbursement'],
  },
  {
    id: 'lead',
    name: 'Lead Tracker report',
    description:
      'Same Lead Tracker email layout (Total / Open / Closed + user table). Schedule one website at a time — use the 3iMedtech, Refex Mobility, Adonis, Modepro, or Venwind starters so the email never sends the full report. Form/Website RMC with entity code RIL_RMC uses the separate RMC - Lead Management report.',
    seed_path: 'db/seeds/lead-tracker-report-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'CompanyName',
      'GroupName',
      'WebsiteName',
      'TotalLeads',
      'OpenLeads',
      'ClosedLeads',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'LeadTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead'],
    default_company: null,
  },
  {
    id: 'lead-3imedtech',
    name: 'Lead Tracker · 3iMedtech website report',
    description:
      '3iMedtech-only Lead Tracker email. Same cards and user table. Sends 3iMedtech website leads and those users only.',
    seed_path: 'db/seeds/lead-tracker-report-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'CompanyName',
      'GroupName',
      'WebsiteName',
      'TotalLeads',
      'OpenLeads',
      'ClosedLeads',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'LeadTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead', '3imedtech'],
    default_company: '3iMedtech',
  },
  {
    id: 'lead-refex-mobility',
    name: 'Lead Tracker · Refex Mobility website report',
    description:
      'Refex Mobility-only Lead Tracker email. Same cards and user table. Sends Refex Mobility website leads and those users only.',
    seed_path: 'db/seeds/lead-tracker-report-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'CompanyName',
      'GroupName',
      'WebsiteName',
      'TotalLeads',
      'OpenLeads',
      'ClosedLeads',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'LeadTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead', 'refex-mobility'],
    default_company: 'Refex Mobility',
  },
  {
    id: 'lead-adonis',
    name: 'Lead Tracker · Adonis website report',
    description:
      'Adonis-only Lead Tracker email. Same cards and user table. Sends Adonis website leads and those users only.',
    seed_path: 'db/seeds/lead-tracker-report-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'CompanyName',
      'GroupName',
      'WebsiteName',
      'TotalLeads',
      'OpenLeads',
      'ClosedLeads',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'LeadTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead', 'adonis'],
    default_company: 'Adonis',
  },
  {
    id: 'lead-modepro',
    name: 'Lead Tracker · Modepro website report',
    description:
      'Modepro-only Lead Tracker email. Same cards and user table. Sends Modepro website leads and those users only.',
    seed_path: 'db/seeds/lead-tracker-report-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'CompanyName',
      'GroupName',
      'WebsiteName',
      'TotalLeads',
      'OpenLeads',
      'ClosedLeads',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'LeadTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead', 'modepro'],
    default_company: 'Modepro',
  },
  {
    id: 'lead-venwind',
    name: 'Lead Tracker · Venwind website report',
    description:
      'Venwind-only Lead Tracker email. Same cards and user table. Sends Venwind website leads and those users only.',
    seed_path: 'db/seeds/lead-tracker-report-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'CompanyName',
      'GroupName',
      'WebsiteName',
      'TotalLeads',
      'OpenLeads',
      'ClosedLeads',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'LeadTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead', 'venwind'],
    default_company: 'Venwind',
  },
  {
    id: 'lead-rmc',
    name: 'RMC - Lead Management - Report',
    description:
      'Separate Lead Management email for Form/Website RMC and entity code RIL_RMC. Shows total, pending, and completed counts, plus who raised each request, who it is pending with, the workflow step, and days pending. Other websites keep their existing Lead Tracker emails.',
    seed_path: 'db/seeds/lead-rmc-ril-rmc-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'WebsiteName',
      'EntityCode',
      'TotalRequests',
      'PendingRequests',
      'CompletedRequests',
      'RequestTableHtml',
      'ReportBody',
    ],
    best_for: ['Lead_Trcaker_A00', 'lead', 'rmc', 'ril_rmc'],
    default_company: 'RMC',
    default_entity: 'RIL_RMC',
  },
  {
    id: 'expense',
    name: 'Expense Management report',
    description: 'Same layout as Project Tracker, labelled for claims (Pending / Closed + user table).',
    seed_path: 'db/seeds/expense-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalClaims',
      'PendingClaims',
      'ClosedClaims',
      'SlaBreachedTotal',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['EMS_001_A00', 'expense'],
  },
  {
    id: 'expense-ril-rmc',
    name: 'Expense Management · RIL_RMC entity report',
    description:
      'RMC expense report. One MIS table: user, last sign-in, workflow step, pending with, days, pending and completed. Other entities stay on the common Expense report.',
    seed_path: 'db/seeds/expense-ril-rmc-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityCode',
      'EntityName',
      'EntityScope',
      'TotalClaims',
      'PendingClaims',
      'ClosedClaims',
      'SlaBreachedTotal',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['EMS_001_A00', 'expense', 'ril_rmc'],
    default_entity: 'RIL_RMC',
  },
  {
    id: 'travel',
    name: 'Travel Management usage report',
    description:
      'Entity-scoped Travel report. Combines Payment Request, Expense Management, and Travel Management with per-process KPI rows + MIS pending/completed. Use Venwind or Refex starters for entity-specific templates.',
    seed_path: 'db/seeds/travel-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityScope',
      'EntityName',
      'TotalRequests',
      'PendingRequests',
      'CompletedRequests',
      'RejectedRequests',
      'UsersWithPending',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'ProcessSectionsHtml',
      'UserTableHtml',
      'UserTableSectionHtml',
      'PendingDetailsHtml',
      'PendingDetailHtml',
      'SlaAnalysisHtml',
      'ReportBody',
    ],
    best_for: ['Expense_and_Travel_Management_A00', 'travel'],
    recommended_resources: {
      process_ids: [
        'Advance_Payment_Request_Process_A01',
        'Expense_Management_A03',
        'Travel_Management_A02',
      ],
      board_ids: [],
    },
    default_entity: null,
  },
  {
    id: 'travel-venwind',
    name: 'Travel · Venwind entity report',
    description:
      'Venwind-only Travel Management email. KPI cards for Payment Request, Expense Management, and Travel Management + MIS pending/completed. Never mixes Refex.',
    seed_path: 'db/seeds/travel-venwind-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityScope',
      'EntityName',
      'TotalRequests',
      'PendingRequests',
      'CompletedRequests',
      'RejectedRequests',
      'UsersWithPending',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'ProcessSectionsHtml',
      'UserTableHtml',
      'UserTableSectionHtml',
      'PendingDetailsHtml',
      'PendingDetailHtml',
      'SlaAnalysisHtml',
      'ReportBody',
    ],
    best_for: ['Expense_and_Travel_Management_A00', 'travel', 'venwind'],
    recommended_resources: {
      process_ids: [
        'Advance_Payment_Request_Process_A01',
        'Expense_Management_A03',
        'Travel_Management_A02',
      ],
      board_ids: [],
    },
    default_entity: 'Venwind',
  },
  {
    id: 'travel-refex',
    name: 'Travel · Refex entity report',
    description:
      'Refex-only Travel Management email (includes blank Entity). KPI cards per process + MIS pending/completed. Never mixes Venwind.',
    seed_path: 'db/seeds/travel-refex-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityScope',
      'EntityName',
      'TotalRequests',
      'PendingRequests',
      'CompletedRequests',
      'RejectedRequests',
      'UsersWithPending',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'ProcessSectionsHtml',
      'UserTableHtml',
      'UserTableSectionHtml',
      'PendingDetailsHtml',
      'PendingDetailHtml',
      'SlaAnalysisHtml',
      'ReportBody',
    ],
    best_for: ['Expense_and_Travel_Management_A00', 'travel', 'refex'],
    recommended_resources: {
      process_ids: [
        'Advance_Payment_Request_Process_A01',
        'Expense_Management_A03',
        'Travel_Management_A02',
      ],
      board_ids: [],
    },
    default_entity: 'Refex',
  },
  {
    id: 'travel-desk-refex',
    name: 'Travel Desk · Refex report',
    description:
      'Refex-only Travel Desk email. Travel Request process only (no Advance / Expense / Venwind). One Summary row + stage conversion (Completed / Booking / Travel Desk / Manager Approval) + MIS.',
    seed_path: 'db/seeds/travel-desk-refex-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityScope',
      'EntityName',
      'TotalRequests',
      'PendingRequests',
      'CompletedRequests',
      'RejectedRequests',
      'UsersWithPending',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'StageConversionHtml',
      'UserTableHtml',
      'UserTableSectionHtml',
      'ReportBody',
    ],
    best_for: ['Expense_and_Travel_Management_A00', 'travel', 'travel-desk', 'refex'],
    recommended_resources: {
      process_ids: ['Travel_Management_A02'],
      board_ids: [],
    },
    default_entity: 'Refex',
  },
  {
    id: 'travel-ril-rmc',
    name: 'Travel · RIL_RMC entity report',
    description:
      'RMC travel report. One MIS table: user, last sign-in, workflow step, pending with, days, pending and completed. Venwind and Refex emails exclude this entity code.',
    seed_path: 'db/seeds/travel-ril-rmc-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'EntityScope',
      'EntityName',
      'EntityCode',
      'TotalRequests',
      'PendingRequests',
      'CompletedRequests',
      'RejectedRequests',
      'UsersWithPending',
      'SlaBreachedTotal',
      'SlaBreachedOpen',
      'SlaBreachedClosed',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'ProcessSectionsHtml',
      'UserTableHtml',
      'UserTableSectionHtml',
      'PendingDetailsHtml',
      'PendingDetailHtml',
      'SlaAnalysisHtml',
      'ReportBody',
    ],
    best_for: ['Expense_and_Travel_Management_A00', 'travel', 'ril_rmc'],
    recommended_resources: {
      process_ids: [
        'Advance_Payment_Request_Process_A01',
        'Expense_Management_A03',
        'Travel_Management_A02',
      ],
      board_ids: [],
    },
    default_entity: 'RIL_RMC',
  },
  {
    id: 'p2p',
    name: 'Procurement to Pay report',
    description:
      'Non-Kissflow P2P email layout. Data comes from Cloud SQL MySQL p2p_system via a dedicated read-only user — never p2p_app, never writes.',
    seed_path: 'db/seeds/p2p-engagement-template.html',
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalRequests',
      'OpenRequests',
      'ClosedRequests',
      'TotalUsers',
      'SignedInToday',
      'OpenedToday',
      'ClosedToday',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
    ],
    best_for: ['Procurement_to_Pay_A00', 'p2p', 'procurement'],
  },
  {
    id: 'simple',
    name: 'Simple metrics + table',
    description: 'Easy starter for any new app. Edit labels and click placeholders.',
    seed_path: null,
    placeholders: [
      'ReportTitle',
      'ReportDate',
      'TotalTickets',
      'OpenTickets',
      'ClosedTickets',
      'UserTableHtml',
      'PendingDetailHtml',
      'ReportBody',
      'CompanyName',
    ],
    best_for: ['generic'],
  },
  {
    id: 'blank',
    name: 'Minimal blank',
    description: 'Very small starter with title, date, and body only.',
    seed_path: null,
    placeholders: ['ReportTitle', 'ReportDate', 'RecipientName', 'ReportBody', 'CompanyName'],
    best_for: [],
  },
];

/**
 * Pick a starter layout from application / process / field signals.
 * Application id wins over attached process names (e.g. ITSM app with Extrovis process).
 * @param {string} applicationId
 * @param {{ applicationName?: string, processIds?: string[], processNames?: string[], fieldNames?: string[] }} [context]
 */
function suggestStarterId(applicationId = '', context = {}) {
  const id = String(applicationId || '').toLowerCase();
  // App id first — never map Lead_* Modepro to ITSM Modepro starters.
  if (id.includes('it_service') || id.includes('itsm')) {
    if (id.includes('kavis')) return 'itsm-kavispharma';
    if (id.includes('modepro')) return 'itsm-modepro';
    if (id.includes('extrovis')) return 'itsm-extrovis';
    return 'itsm';
  }
  if (id.includes('project_management') || id.includes('project_sub_task')) return 'pm';
  if (id.includes('solar') || id.includes('technician_reimbursement') || id.includes('reinvestment')) {
    return 'solar-reinvestment';
  }
  if (id.includes('lead')) return 'lead';
  if (id.includes('procurement') || id === 'procurement_to_pay_a00' || id.includes('p2p')) return 'p2p';
  if (id.includes('ems_001') || (id.includes('expense') && !id.includes('travel') && !id.includes('solar'))) {
    return 'expense';
  }
  if (id.includes('expense_and_travel') || id.includes('venwind') || id.includes('travel')) return 'travel';

  const haystack = [
    context.applicationName,
    ...(context.processIds || []),
    ...(context.processNames || []),
    ...(context.fieldNames || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const isItsmHay =
    haystack.includes('it_service')
    || haystack.includes('itsm')
    || haystack.includes('sla_breach')
    || (haystack.includes('ticket') && haystack.includes('assigned'));
  // Only when ITSM context — Lead "Modepro website" must stay lead-modepro / lead.
  if (isItsmHay && haystack.includes('kavis')) return 'itsm-kavispharma';
  if (isItsmHay && haystack.includes('modepro')) return 'itsm-modepro';
  if (isItsmHay && haystack.includes('extrovis')) return 'itsm-extrovis';
  if (isItsmHay) {
    return 'itsm';
  }
  if (
    haystack.includes('project_management')
    || haystack.includes('project_sub_task')
    || (haystack.includes('project') && haystack.includes('task'))
  ) {
    return 'pm';
  }
  if (
    haystack.includes('solar')
    || haystack.includes('technician_reimbursement')
    || haystack.includes('reinvestment')
  ) {
    return 'solar-reinvestment';
  }
  if (haystack.includes('lead')) return 'lead';
  if (
    haystack.includes('ems_001')
    || (haystack.includes('expense') && !haystack.includes('travel') && !haystack.includes('solar'))
  ) {
    return 'expense';
  }
  if (haystack.includes('expense_and_travel') || haystack.includes('venwind') || haystack.includes('travel')) {
    return 'travel';
  }
  return 'simple';
}

function listStarters(applicationId = '') {
  const suggested = suggestStarterId(applicationId);
  return STARTER_CATALOG.map((item) => ({
    id: item.id,
    name: item.name,
    description: item.description,
    placeholders: item.placeholders,
    recommended: item.id === suggested,
    recommended_resources: item.recommended_resources || null,
    default_entity: item.default_entity || null,
    default_company: item.default_company || null,
  }));
}

function recommendedResourcesForApp(applicationId = '') {
  const starterId = suggestStarterId(applicationId);
  const item = STARTER_CATALOG.find((row) => row.id === starterId);
  return item?.recommended_resources || null;
}

function getStarterHtml(starterId, appName = 'Application') {
  const item = STARTER_CATALOG.find((row) => row.id === starterId);
  if (!item) {
    const err = new Error(`Unknown starter: ${starterId}`);
    err.code = 'STARTER_NOT_FOUND';
    throw err;
  }

  if (item.id === 'blank') {
    return defaultReportHtml(appName);
  }
  if (item.id === 'simple') {
    return simpleMetricStarter(appName);
  }
  if (item.seed_path) {
    const html = readSeedHtml(item.seed_path);
    if (html) return html;
  }
  return simpleMetricStarter(appName);
}

module.exports = {
  listStarters,
  getStarterHtml,
  suggestStarterId,
  recommendedResourcesForApp,
  STARTER_CATALOG,
};
