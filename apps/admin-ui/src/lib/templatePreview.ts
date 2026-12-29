/** Template placeholder preview — mirrors pipeline apply-report-template.js behaviour. */

import { resolveLeadCompany, sampleLeadReportTableHtml } from '@/services/leadReport';
import { ensureItsmSourcePlaceholders } from '@/lib/itsmTemplateLayout';

export type PreviewContext = {
  templateName?: string;
  subject?: string;
  /** Kissflow application id, e.g. IT_Service_Management_A00 */
  kissflowAppId?: string;
  applicationId?: string;
};

export type TemplateAppKind = 'itsm' | 'pm' | 'solar' | 'lead' | 'expense' | 'travel' | 'generic';

function sampleEngagementUserTableHtml(): string {
  return `<tr style="background-color:#faf9f7;" bgcolor="#faf9f7"><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">Bhukkay Naik</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">2026-07-27 08:22</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center"><b>1</b></td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center">48</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#c8102e !important;" align="center"><b>2</b></td></tr><tr style="background-color:#ffffff;" bgcolor="#ffffff"><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">fazulahemed</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">2026-07-29 10:15</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center"><b>1</b></td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center">45</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#c8102e !important;" align="center"><b>0</b></td></tr><tr style="background-color:#faf9f7;" bgcolor="#faf9f7"><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">Kishore Yepuri</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">-</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center"><b>0</b></td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center">0</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#c8102e !important;" align="center"><b>0</b></td></tr>`;
}

function samplePmUserTableHtml(): string {
  return `<tr style="background-color:#faf9f7;" bgcolor="#faf9f7"><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">Priya Sharma</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">2026-07-29 09:40</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center"><b>3</b></td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center">12</td></tr><tr style="background-color:#ffffff;" bgcolor="#ffffff"><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">Arun Kumar</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">2026-07-28 16:05</td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center"><b>1</b></td><td style="padding:12px 14px; border-bottom:1px solid #ececea; color:#1a1a1a !important;" align="center">8</td></tr>`;
}

function sampleTravelUserTableHtml(): string {
  return (
    `<tr style="background-color:#faf9f7;" bgcolor="#faf9f7"><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">Priya Sharma</td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">2026-08-19 09:40</td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#9a7a3a !important;" align="center"><b>2</b></td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#3f8f63 !important;" align="center"><b>5</b></td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#9a7a3a !important;">8 days · Manager Approval</td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#c8102e !important;" align="center"><b>1</b></td></tr>` +
    `<tr style="background-color:#ffffff;" bgcolor="#ffffff"><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">Arun Kumar</td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#1a1a1a !important;">2026-08-18 16:05</td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#9a7a3a !important;" align="center"><b>1</b></td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#3f8f63 !important;" align="center"><b>3</b></td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#9a7a3a !important;">3 days · Finance Review</td><td style="padding:10px 8px; border-bottom:1px solid #ececea; color:#c8102e !important;" align="center"><b>0</b></td></tr>`
  );
}

function sampleTravelUserTableSectionHtml(usersHtml: string): string {
  return (
    '<tr><td style="padding:26px 32px 6px 32px; font-size:13.5px; font-weight:bold; color:#1a1a1a !important;" bgcolor="#ffffff">MIS · Users (Pending &amp; Completed)</td></tr>' +
    '<tr><td style="padding:8px 32px 28px 32px;" bgcolor="#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; font-size:11.5px;">' +
    '<tr style="background:linear-gradient(90deg,#14503a 0%,#1a8c5c 100%) !important;" bgcolor="#14503a">' +
    '<td style="padding:10px 8px; color:#ffffff !important; font-weight:bold;">User</td>' +
    '<td style="padding:10px 8px; color:#ffffff !important; font-weight:bold;">Last Signed In</td>' +
    '<td style="padding:10px 8px; color:#ffffff !important; font-weight:bold;" align="center">Pending</td>' +
    '<td style="padding:10px 8px; color:#ffffff !important; font-weight:bold;" align="center">Completed</td>' +
    '<td style="padding:10px 8px; color:#ffffff !important; font-weight:bold;">Pending Duration</td>' +
    '<td style="padding:10px 8px; color:#ffffff !important; font-weight:bold;" align="center">SLA Breached</td>' +
    '</tr>' +
    usersHtml +
    '</table></td></tr>'
  );
}

function sampleTravelProcessSectionsHtml(): string {
  const row = (n: number, label: string, total: string, pending: string, completed: string, rejected: string, sla: string, hint: string) =>
    `<tr><td style="padding:18px 32px 4px 32px;" bgcolor="#ffffff"><div style="font-size:12px; font-weight:bold; color:#8a8a8a !important; text-transform:uppercase; letter-spacing:0.5px;">${n}. ${label}</div></td></tr>` +
    `<tr><td style="padding:8px 32px 4px 32px;" bgcolor="#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>` +
    `<td width="18%" align="center" style="background:linear-gradient(180deg,#ffffff 0%,#f2f6fb 100%); border:1px solid #dfe8f2; border-radius:8px; padding:16px 4px;"><div style="font-size:22px; font-weight:bold;">${total}</div><div style="font-size:10px; color:#5b7ba3; margin-top:5px;">TOTAL</div></td><td width="2%"></td>` +
    `<td width="18%" align="center" style="background:linear-gradient(180deg,#fffaf2 0%,#fef3e2 100%); border:1px solid #f2e2c4; border-radius:8px; padding:16px 4px;"><div style="font-size:22px; font-weight:bold;">${pending}</div><div style="font-size:10px; color:#9a7a3a; margin-top:5px;">IN PROGRESS</div></td><td width="2%"></td>` +
    `<td width="18%" align="center" style="background:linear-gradient(180deg,#f4fbf5 0%,#e0f5e8 100%); border:1px solid #c7ead4; border-radius:8px; padding:16px 4px;"><div style="font-size:22px; font-weight:bold;">${completed}</div><div style="font-size:10px; color:#3f8f63; margin-top:5px;">COMPLETED</div></td><td width="2%"></td>` +
    `<td width="18%" align="center" style="background:linear-gradient(180deg,#fff5f5 0%,#ffe9e9 100%); border:1px solid #f3cccc; border-radius:8px; padding:16px 4px;"><div style="font-size:22px; font-weight:bold; color:#c8102e;">${rejected}</div><div style="font-size:10px; color:#a35560; margin-top:5px;">REJECTED</div></td><td width="2%"></td>` +
    `<td width="18%" align="center" style="background:linear-gradient(180deg,#fff5f5 0%,#ffe9e9 100%); border:1px solid #f3cccc; border-radius:8px; padding:16px 4px;"><div style="font-size:22px; font-weight:bold; color:#c8102e;">${sla}</div><div style="font-size:10px; color:#a35560; margin-top:5px;">SLA BREACHED</div><div style="font-size:9px; color:#a35560; margin-top:2px;">${hint}</div></td>` +
    `</tr></table></td></tr>`;
  return (
    row(1, 'Travel Request', '12', '3', '9', '0', '2', 'Air · created after departure') +
    row(2, 'Travel Advance', '8', '2', '6', '1', '1', 'Open · past SLA deadline') +
    row(3, 'Travel Expense', '24', '5', '19', '5', '3', 'Open · past SLA deadline')
  );
}

function sampleTravelDeskStageConversionHtml(): string {
  const card = (value: string, label: string, hint: string, bg: string, border: string, color: string) =>
    `<td width="23%" align="center" valign="top" style="background:${bg}; border:1px solid ${border}; border-radius:10px; padding:20px 8px;"><div style="font-size:26px; font-weight:bold; color:${color};">${value}</div><div style="font-size:11px; color:${color}; margin-top:6px; font-weight:bold; text-transform:uppercase; letter-spacing:0.3px;">${label}</div><div style="font-size:10px; color:${color}; margin-top:4px;">${hint}</div></td>`;
  return (
    '<tr><td style="padding:26px 32px 6px 32px;" bgcolor="#ffffff"><div style="font-size:12px; font-weight:bold; color:#8a8a8a !important; text-transform:uppercase; letter-spacing:0.5px;">Stage conversion</div><div style="font-size:11px; color:#8a8a8a !important; margin-top:3px;">Where open requests are waiting · plus fully completed count</div></td></tr>' +
    '<tr><td style="padding:10px 32px 8px 32px;" bgcolor="#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    card('36', 'Completed', 'Full journey done', 'linear-gradient(180deg,#f4fbf5 0%,#e0f5e8 100%)', '#c7ead4', '#146c43') +
    '<td width="2.5%"></td>' +
    card('4', 'Booking', 'At booking stage', 'linear-gradient(180deg,#fffaf2 0%,#fdecd0 100%)', '#f0d9a8', '#9a7a3a') +
    '<td width="2.5%"></td>' +
    card('3', 'Travel Desk', 'At travel desk', 'linear-gradient(180deg,#f2f6fb 0%,#dfeafa 100%)', '#bcd6f0', '#3468a8') +
    '<td width="2.5%"></td>' +
    card('2', 'Manager Approval', 'At manager approval', 'linear-gradient(180deg,#faf5ff 0%,#ede9fe 100%)', '#ddd6fe', '#6d28d9') +
    '</tr></table></td></tr>'
  );
}

function sampleSolarCategorySectionsHtml(): string {
  const section = (title: string, subtitle: string, accent: string, open: string, closed: string, rejected: string) => {
    const header = accent === 'finance' ? '#92400e' : '#075985';
    return (
      `<tr><td style="padding:18px 32px 4px 32px;" bgcolor="#ffffff"><div style="font-size:12px; font-weight:bold; color:${header} !important; text-transform:uppercase; letter-spacing:0.5px;">${title}</div><div style="font-size:11px; color:#8a8a8a !important; margin-top:2px;">${subtitle}</div></td></tr>` +
      `<tr><td style="padding:8px 32px 4px 32px;" bgcolor="#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>` +
      `<td width="32%" align="center" style="background:linear-gradient(180deg,#fffaf2 0%,#fef3e2 100%); border:1px solid #f2e2c4; border-radius:8px; padding:16px 6px;"><div style="font-size:22px; font-weight:bold;">${open}</div><div style="font-size:10px; color:#9a7a3a; margin-top:5px;">OPEN</div></td><td width="2%"></td>` +
      `<td width="32%" align="center" style="background:linear-gradient(180deg,#f4fbf5 0%,#e0f5e8 100%); border:1px solid #c7ead4; border-radius:8px; padding:16px 6px;"><div style="font-size:22px; font-weight:bold;">${closed}</div><div style="font-size:10px; color:#3f8f63; margin-top:5px;">CLOSED</div></td><td width="2%"></td>` +
      `<td width="32%" align="center" style="background:linear-gradient(180deg,#fcecec 0%,#f9d7d7 100%); border:1px solid #f0c0c0; border-radius:8px; padding:16px 6px;"><div style="font-size:22px; font-weight:bold;">${rejected}</div><div style="font-size:10px; color:#b24e66; margin-top:5px;">REJECTED</div></td>` +
      `</tr></table></td></tr>`
    );
  };
  return (
    '<tr><td style="padding:22px 32px 4px 32px;" bgcolor="#ffffff"><div style="font-size:12px; font-weight:bold; color:#8a8a8a !important; text-transform:uppercase; letter-spacing:0.5px;">Operation vs Finance</div><div style="font-size:11px; color:#8a8a8a !important; margin-top:3px;">Same split as Solar Expense Hub dashboard — Operation Closed = moved to Finance; Rejected uses the last real step</div></td></tr>' +
    section('Operation', 'Start → HO Review → VP Approval · Closed = moved to Finance', 'operation', '27', '130', '39') +
    section('Finance', 'BU Approval → Finance Processing → Completed', 'finance', '127', '3', '0')
  );
}

function sampleItsmSourceBreakdownHtml(): string {
  const row = (label: string, count: string, tone: string, bg: string) =>
    `<tr style="background-color:${bg};" bgcolor="${bg}"><td style="padding:9px 12px; border-bottom:1px solid #ececea; font-size:12px; color:#334155 !important;"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${tone};margin-right:8px;"></span>${label}</td><td style="padding:9px 12px; border-bottom:1px solid #ececea; font-size:13px; font-weight:bold; color:#1a1a1a !important;" align="right">${count}</td></tr>`;
  const panel = (
    title: string,
    subtitle: string,
    total: string,
    headerBg: string,
    headerColor: string,
    counts: string[],
  ) =>
    `<td width="48%" valign="top" style="border:1px solid #e5e7eb; border-radius:10px; overflow:hidden; background:#ffffff !important;" bgcolor="#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:12px 14px; background:${headerBg} !important;" bgcolor="${headerBg}"><div style="font-size:11px; font-weight:bold; color:${headerColor} !important; text-transform:uppercase; letter-spacing:0.4px;">${title}</div><div style="font-size:11px; color:#64748b !important; margin-top:3px;">${subtitle} · <b style="color:#1a1a1a !important;">${total}</b></div></td></tr>${row('Email', counts[0], '#3b82f6', '#ffffff')}${row('WhatsApp', counts[1], '#22c55e', '#f8fafc')}${row('Mobile', counts[2], '#f59e0b', '#ffffff')}${row('Web', counts[3], '#8b5cf6', '#f8fafc')}</table></td>`;
  return (
    '<tr><td style="padding:14px 32px 4px 32px;" bgcolor="#ffffff"><div style="font-size:12px; font-weight:bold; color:#8a8a8a !important; text-transform:uppercase; letter-spacing:0.5px;">Ticket source</div><div style="font-size:11px; color:#8a8a8a !important; margin-top:3px;">How tickets arrived — All tickets vs Today open tickets</div></td></tr>' +
    '<tr><td style="padding:10px 32px 2px 32px;" bgcolor="#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    panel('All tickets', 'By source', '164', '#f1f5f9', '#475569', ['48', '32', '21', '63']) +
    '<td width="4%"></td>' +
    panel('Today open tickets', 'Opened today by source', '5', '#fff7ed', '#9a7a3a', ['2', '1', '1', '1']) +
    '</tr></table></td></tr>'
  );
}

function sampleRmcMisUserTableHtml(): string {
  return (
    '<tr style="background-color:#dcfce7;" bgcolor="#dcfce7"><td style="padding:10px 8px; border-bottom:1px solid #ececea;">Rakesh Kumar Gupta</td><td style="padding:10px 8px; border-bottom:1px solid #bbf7d0; color:#166534; font-weight:bold;">2026-10-17 09:58</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;">L1 Manager Approval</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;">Anil S Kulkarni</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;" align="center">12</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;" align="center"><b>0</b></td></tr>' +
    '<tr style="background-color:#ffffff;" bgcolor="#ffffff"><td style="padding:10px 8px; border-bottom:1px solid #ececea;">Rakesh Kumar Gupta</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;">2026-10-12 11:05</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;">L1 Manager Approval</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;">Tapas Das</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;" align="center">12</td><td style="padding:10px 8px; border-bottom:1px solid #ececea;" align="center"><b>0</b></td></tr>'
  );
}

function sampleRmcMisSectionHtml(rows: string): string {
  return (
    '<tr><td style="padding:26px 32px 6px 32px; font-size:13.5px; font-weight:bold;">Users with pending or recent activity</td></tr>' +
    '<tr><td style="padding:8px 32px 28px 32px;"><table role="presentation" width="100%"><tr style="background:#14503a;">' +
    '<td style="padding:10px 8px; color:#ffffff; font-weight:bold;">User</td>' +
    '<td style="padding:10px 8px; color:#ffffff; font-weight:bold;">Last Signed In</td>' +
    '<td style="padding:10px 8px; color:#ffffff; font-weight:bold;">Pending step</td>' +
    '<td style="padding:10px 8px; color:#ffffff; font-weight:bold;">Pending with</td>' +
    '<td style="padding:10px 8px; color:#ffffff; font-weight:bold;" align="center">Days</td>' +
    '<td style="padding:10px 8px; color:#ffffff; font-weight:bold;" align="center">Completed</td>' +
    '</tr>' +
    rows +
    '</table></td></tr>'
  );
}

function sampleRmcLeadRequestTableHtml(): string {
  const rows = [
    ['Meera Iyer', 'Sales Manager Review', 'Rahul Menon', '4', '0', '#fffaf2'],
    ['Arun Kumar', 'Finance Approval', 'Priya Sharma', '2', '0', '#ffffff'],
    ['Kavya Nair', 'Completed', '—', '7', '1', '#f4fbf5'],
  ];
  return rows
    .map(
      ([user, step, pendingWith, days, completed, bg]) =>
        `<tr style="background-color:${bg};" bgcolor="${bg}"><td style="padding:12px 10px; border-bottom:1px solid #ececea;">${user}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;">—</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;">${step}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;">${pendingWith}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;" align="center">${days}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;" align="center">${completed}</td></tr>`,
    )
    .join('');
}

function sampleMisPendingSectionHtml(): string {
  const rows = [
    ['Meera Iyer', 'Rahul Menon', 'Manager Review', '4'],
    ['Arun Kumar', 'Priya Sharma', 'Finance Approval', '2'],
    ['Suresh Babu', 'Ananya Rao', 'Site Visit', '6'],
  ];
  const body = rows
    .map(
      ([raised, pendingWith, step, days], idx) =>
        `<tr style="background-color:${idx % 2 ? '#ffffff' : '#fffaf2'};"><td style="padding:12px 10px; border-bottom:1px solid #ececea;">${raised}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;">${pendingWith}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;">${step}</td><td style="padding:12px 10px; border-bottom:1px solid #ececea;" align="center">${days}</td></tr>`,
    )
    .join('');
  return (
    '<tr><td style="padding:8px 32px 6px 32px; font-size:13.5px; font-weight:bold; color:#1a1a1a;">Pending requests</td></tr>' +
    '<tr><td style="padding:8px 32px 20px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; font-size:12.5px;">' +
    '<tr style="background:#14503a;"><td style="padding:12px 10px; color:#ffffff; font-weight:bold;">Raised by</td><td style="padding:12px 10px; color:#ffffff; font-weight:bold;">Pending with</td><td style="padding:12px 10px; color:#ffffff; font-weight:bold;">Pending at</td><td style="padding:12px 10px; color:#ffffff; font-weight:bold;" align="center">Days pending</td></tr>' +
    body +
    '</table></td></tr>'
  );
}

export function formatPreviewReportDate(now = new Date()): string {
  return (
    now.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST'
  );
}

export function detectTemplateAppKind(context: PreviewContext = {}): TemplateAppKind {
  const id = `${context.kissflowAppId || ''} ${context.applicationId || ''}`.toLowerCase();
  if (id.includes('project_management') || id.includes('project_sub_task')) return 'pm';
  if (id.includes('solar') || id.includes('technician_reimbursement') || id.includes('reinvestment')) {
    return 'solar';
  }
  if (id.includes('lead')) return 'lead';
  if (id.includes('it_service') || id.includes('itsm')) return 'itsm';
  if (id.includes('ems_001') || (id.includes('expense') && !id.includes('travel') && !id.includes('solar'))) {
    return 'expense';
  }
  if (id.includes('expense_and_travel') || id.includes('venwind') || id.includes('travel')) return 'travel';
  return 'generic';
}

export function defaultReportTitleForApp(kind: TemplateAppKind): string {
  switch (kind) {
    case 'pm':
      return 'Project Management Task Report';
    case 'solar':
      return 'Solar Reinvestment Request Report';
    case 'lead':
      return 'Lead Tracker Report';
    case 'expense':
      return 'Expense Management Report';
    case 'travel':
      return 'Travel Management Daily Usage Report';
    case 'itsm':
      return 'Kissflow User Engagement Report';
    default:
      return 'Scheduled Report';
  }
}

function rilRmcRequested(context: PreviewContext): boolean {
  return /ril[_\s-]*rmc/i.test(`${context.templateName || ''} ${context.subject || ''}`);
}

export function buildPreviewSampleData(context: PreviewContext = {}): Record<string, string> {
  const kind = detectTemplateAppKind(context);
  const templateName = context.templateName?.trim() || '';
  const reportTitle = templateName || defaultReportTitleForApp(kind);
  const reportDate = formatPreviewReportDate();

  const base: Record<string, string> = {
    ReportTitle: reportTitle,
    ReportDate: reportDate,
    RecipientName: 'Team',
    CompanyName: 'REFEX',
    WebsiteName: 'Modepro',
    GroupName: 'Modepro',
    TotalUsers: '2',
    SignedInUsers: '153',
    SignInRate: '46%',
    SignInRateToday: '50%',
    SignedInToday: '1',
    OpenTickets: '5',
    ClosedTickets: '159',
    TotalTickets: '164',
    NeverSignedIn: '173',
    SlaBreachedTotal: '4',
    SlaBreachedOpen: '4',
    SlaBreachedClosed: '0',
    OpenedToday: '5',
    ClosedToday: '4',
    SourceEmailAll: '48',
    SourceWhatsAppAll: '32',
    SourceMobileAll: '21',
    SourceWebAll: '63',
    SourceEmailOpen: '2',
    SourceWhatsAppOpen: '1',
    SourceMobileOpen: '1',
    SourceWebOpen: '1',
    SourceBreakdownHtml: sampleItsmSourceBreakdownHtml(),
    OpenedTodaySourceHtml: '',
    TotalTasks: '240',
    AssignedTasks: '180',
    PendingTasks: '42',
    CompletedTasks: '198',
    SlaBreachedTasks: '552',
    SlaBreachedSubTasks: '189',
    AtRiskTasks: '9',
    SlaLateNote: 'Late completions not tracked (completion date not synced)',
    TotalProjects: '18',
    OpenProjects: '11',
    CompletedProjects: '7',
    LinkedTasks: '212',
    IndividualTasks: '28',
    IndividualPending: '9',
    IndividualCompleted: '19',
    TotalSubTasks: '22',
    PendingSubTasks: '8',
    CompletedSubTasks: '14',
    TotalRequests: '48',
    AssignedRequests: '36',
    OpenRequests: '12',
    ClosedRequests: '36',
    TotalLeads: '6',
    OpenLeads: '3',
    ClosedLeads: '4',
    TotalClaims: '86',
    PendingClaims: '14',
    ClosedClaims: '72',
    PendingRequests: '9',
    CompletedRequests: '39',
    RejectedRequests: '3',
    EntityScope: 'Venwind travel requests only',
    EntityName: 'Venwind',
    UsersWithPending: '2',
    OverallSummaryHtml: '',
    EntitySectionsHtml: '',
    SalesPersons: '3',
    UserTableHtml: sampleEngagementUserTableHtml(),
    SapTickets: '14',
    SapOpenTickets: '6',
    SapClosedTickets: '8',
    SapAgentTableHtml:
      '<tr bgcolor="#ffffff"><td bgcolor="#ffffff" style="padding:12px 14px; font-size:13px;"><font color="#1a1a1a">Kishore Yepuri</font></td><td bgcolor="#ffffff" align="center" style="padding:12px 14px; font-size:13px;"><font color="#1a1a1a"><b>2</b></font></td><td bgcolor="#ffffff" align="center" style="padding:12px 14px; font-size:13px;"><font color="#1a1a1a">3</font></td></tr>',
    PendingDetailHtml: sampleMisPendingSectionHtml(),
    LeadTableHtml: sampleLeadReportTableHtml(),
    ReportBody:
      "Scoped to process Live_IT_Service_Request_A00 (all tickets on this process). SLA Breached compares actual ticket duration against the configured SLA target from Kissflow's Approval Matrix.",
  };

  if (kind === 'pm') {
    base.UserTableHtml = samplePmUserTableHtml();
    base.SignedInToday = '1';
    base.TotalUsers = '2';
    base.OpenedToday = '6';
    base.ClosedToday = '4';
    base.ReportBody =
      "Today’s activity first, then Total / In Progress / Completed for projects, all tasks, individual tasks, and sub-tasks.";
  } else if (kind === 'solar') {
    base.UserTableHtml = samplePmUserTableHtml();
    base.SignedInToday = '1';
    base.TotalUsers = '2';
    base.SlaBreachedTotal = '3';
    base.CategorySectionsHtml = sampleSolarCategorySectionsHtml();
    base.ReportBody =
      'Solar Expense Hub · Reinvestment Request. Operation vs Finance matches the Solar Expense Hub dashboard (Operation Closed = moved to Finance; Rejected uses the last real step). SLA Breached = open past Kissflow Deadline. Drafts excluded.';
  } else if (kind === 'lead') {
    const company =
      resolveLeadCompany(`${context.templateName || ''} ${context.subject || ''}`)?.groupName
      || 'Modepro';
    if (company === 'RMC') {
      base.ReportTitle = 'RMC - Lead Management - Report';
      base.WebsiteName = 'RMC';
      base.EntityCode = 'RIL_RMC';
      base.TotalRequests = '6';
      base.PendingRequests = '4';
      base.CompletedRequests = '2';
      base.RequestTableHtml = sampleRmcLeadRequestTableHtml();
      base.EntityCode = '';
      base.ReportBody = '';
    } else {
      base.UserTableHtml = sampleLeadReportTableHtml();
      base.SignedInToday = '1';
      base.TotalUsers = '3';
      base.CompanyName = company;
      base.GroupName = company;
      base.WebsiteName = company;
      base.ReportTitle = context.templateName?.trim() || `${company} — Lead Tracker`;
      base.ReportBody = `${company} leads only. Users with leads assigned for this website (Open / Closed). Never the full Lead Tracker report.`;
    }
  } else if (kind === 'expense') {
    base.UserTableHtml = samplePmUserTableHtml();
    base.SignedInToday = '1';
    base.TotalUsers = '2';
    base.ReportBody = 'Expense Management covers pending and closed claims from Kissflow.';
  } else if (kind === 'travel') {
    const travelUsers = sampleTravelUserTableHtml();
    const travelDesk =
      /travel\s*desk/i.test(`${context.templateName || ''} ${context.subject || ''} ${reportTitle}`) ||
      /travel-desk/i.test(`${context.templateName || ''}`);
    base.UserTableHtml = travelUsers;
    base.UserTableSectionHtml = sampleTravelUserTableSectionHtml(travelUsers);
    base.PendingDetailsHtml = '';
    base.SlaAnalysisHtml = '';
    base.SignedInToday = '1';
    base.TotalUsers = '2';
    base.UsersWithPending = '2';
    base.SlaBreachedTotal = '1';
    base.SlaBreachedOpen = '1';
    base.SlaBreachedClosed = '0';
    base.RejectedRequests = '0';
    base.EntityScope = 'Venwind travel requests only';
    base.EntityName = 'Venwind';
    base.OverallSummaryHtml = '';
    base.EntitySectionsHtml = '';
    base.ProcessSectionsHtml = sampleTravelProcessSectionsHtml();
    base.StageConversionHtml = '';
    base.ReportBody =
      'Venwind only. Combines Travel Request, Travel Expense, and Travel Advance from stored Kissflow records. Refex and Venwind are never mixed.';
    if (travelDesk) {
      base.ReportTitle = 'Refex Travel Desk Daily Usage Report';
      base.EntityName = 'Refex';
      base.EntityScope = 'Refex travel requests only';
      base.ProcessSectionsHtml = '';
      base.StageConversionHtml = sampleTravelDeskStageConversionHtml();
      base.RejectedRequests = '3';
      base.TotalUsers = '12';
      base.SignedInToday = '4';
      base.UsersWithPending = '3';
      base.ReportBody =
        'Refex only. Travel Desk = Travel Request process. Does not include Travel Advance or Travel Expense. Venwind is never mixed.';
    }
  }

  if (rilRmcRequested(context)) {
    base.EntityCode = '';
    base.EntityName = '';
    base.EntityScope = '';
    base.ReportBody = '';
    base.PendingDetailHtml = '';
    base.UserTableHtml = sampleRmcMisUserTableHtml();
    if (kind === 'travel') {
      base.UserTableSectionHtml = sampleRmcMisSectionHtml(base.UserTableHtml);
    }
  }

  return base;
}

export function normalizeTemplateHtmlForPreview(html: string): string {
  return String(html || '')
    .replace(/refex-logo\.png/gi, 'refexone-logo.png')
    .replace(/alt="Refex"/gi, 'alt="refexOne"')
    .replace(/IT Service Management/g, 'Tech Helpdesk')
    .replace(/IT Helpdesk/g, 'Tech Helpdesk')
    .replace(/IT Help Desk/g, 'Tech Helpdesk');
}

export function applyTemplateVariables(templateBody: string, variables: Record<string, string>): string {
  let body = normalizeTemplateHtmlForPreview(templateBody);
  return body.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, key: string) => {
    const k = key.trim();
    return Object.prototype.hasOwnProperty.call(variables, k) ? variables[k] : `{{${k}}}`;
  });
}

function isPreviewContextArg(arg: PreviewContext | Record<string, string>): arg is PreviewContext {
  if (!arg || typeof arg !== 'object') return false;
  return (
    'templateName' in arg ||
    'subject' in arg ||
    'kissflowAppId' in arg ||
    'applicationId' in arg
  );
}

/** Render HTML or subject with sample / override placeholder values. */
export function renderPreviewHtml(
  html: string,
  contextOrOverrides: PreviewContext | Record<string, string> = {},
): string {
  const base = isPreviewContextArg(contextOrOverrides)
    ? buildPreviewSampleData(contextOrOverrides)
    : buildPreviewSampleData({});

  const merged = isPreviewContextArg(contextOrOverrides)
    ? base
    : { ...base, ...contextOrOverrides };

  const kind = isPreviewContextArg(contextOrOverrides)
    ? detectTemplateAppKind(contextOrOverrides)
    : 'generic';
  const prepared =
    kind === 'itsm' ? ensureItsmSourcePlaceholders(html).html : html;

  return applyTemplateVariables(prepared, merged);
}

export const PLACEHOLDER_HINTS_BY_APP: Record<TemplateAppKind, string[]> = {
  itsm: [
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
    'SlaBreachedOpen',
    'SlaBreachedClosed',
    'OpenedToday',
    'ClosedToday',
    'SourceBreakdownHtml',
    'OpenedTodaySourceHtml',
    'SourceEmailAll',
    'SourceWhatsAppAll',
    'SourceMobileAll',
    'SourceWebAll',
    'SourceEmailOpen',
    'SourceWhatsAppOpen',
    'SourceMobileOpen',
    'SourceWebOpen',
    'UserTableHtml',
    'SapTickets',
    'SapOpenTickets',
    'SapClosedTickets',
    'SapAgentTableHtml',
    'PendingDetailHtml',
    'ReportBody',
  ],
  pm: [
    'ReportTitle',
    'ReportDate',
    'OpenedToday',
    'ClosedToday',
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
    'EntityCode',
    'EntityName',
    'EntityScope',
    'TotalUsers',
    'SignedInToday',
    'UserTableHtml',
    'PendingDetailHtml',
    'ReportBody',
  ],
  solar: [
    'ReportTitle',
    'ReportDate',
    'TotalRequests',
    'OpenRequests',
    'ClosedRequests',
    'SlaBreachedTotal',
    'TotalUsers',
    'SignedInToday',
    'OpenedToday',
    'ClosedToday',
    'CategorySectionsHtml',
    'UserTableHtml',
    'PendingDetailHtml',
    'ReportBody',
  ],
  lead: [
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
    'EntityCode',
    'TotalRequests',
    'PendingRequests',
    'CompletedRequests',
    'RequestTableHtml',
    'ReportBody',
  ],
  expense: [
    'ReportTitle',
    'ReportDate',
    'TotalClaims',
    'PendingClaims',
    'ClosedClaims',
    'EntityCode',
    'EntityName',
    'EntityScope',
    'TotalUsers',
    'SignedInToday',
    'OpenedToday',
    'ClosedToday',
    'UserTableHtml',
    'PendingDetailHtml',
    'ReportBody',
  ],
  travel: [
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
    'StageConversionHtml',
    'UserTableHtml',
    'UserTableSectionHtml',
    'PendingDetailsHtml',
    'PendingDetailHtml',
    'SlaAnalysisHtml',
    'ReportBody',
  ],
  generic: [
    'ReportTitle',
    'ReportDate',
    'TotalTickets',
    'OpenTickets',
    'ClosedTickets',
    'UserTableHtml',
    'PendingDetailHtml',
    'ReportBody',
    'RecipientName',
    'CompanyName',
  ],
};

/** Placeholders the engagement-pipeline render runbooks actually fill at send time. */
export function pipelinePlaceholdersForApp(kind: TemplateAppKind): string[] {
  return PLACEHOLDER_HINTS_BY_APP[kind] || PLACEHOLDER_HINTS_BY_APP.generic;
}

export function unknownPlaceholders(
  usedKeys: string[],
  kind: TemplateAppKind,
): string[] {
  const known = new Set(pipelinePlaceholdersForApp(kind));
  return usedKeys.filter((key) => !known.has(key));
}
