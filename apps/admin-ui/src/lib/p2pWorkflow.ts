import type { AppRecordRow } from '@/services/appRecordsApi';

export type P2pWorkflowState = 'done' | 'current' | 'upcoming';

export type P2pWorkflowStep = {
  name: string;
  assignee: string;
  status: string;
  state: P2pWorkflowState;
};

export type P2pInsightStep = {
  stage?: string;
  user?: string;
  role?: string;
  status?: string;
  owner?: string;
};

export type P2pInsight = {
  data?: {
    po?: { approvalHistory?: P2pInsightStep[]; statusRaw?: string };
    pr?: {
      approvalHistory?: P2pInsightStep[];
      approvalProgress?: {
        current?: { stage?: string; owner?: string; role?: string };
        remaining?: P2pInsightStep[];
      };
    };
  };
};

const PR_STEPS = [
  'PR Submitted',
  'HOD / Manager Approval',
  'Vendor Final Approval',
  'Vendor Final — L2 Manager',
  'SCM Vendor Selection',
  'Create PO',
  'Awaiting invoice',
  'Approved',
];

const PO_STEPS = [
  'PR Submitted',
  'HOD / Manager Approval',
  'Create PO',
  'Buyer verify',
  'Vendor acceptance',
  'Awaiting GRN',
  'Invoice entry',
  'Paid',
];

const STAGE_ALIASES: Array<[string, string]> = [
  ['scm manager po sign', 'scm manager sign'],
  ['buyer final verify', 'scm buyer final verify'],
  ['create po', 'po created'],
  ['scm buyer vendor selection', 'scm vendor selection'],
  ['hod manager approval', 'l1 manager approval'],
];

/** Numeric purchase-request or purchase-order id used by the insights API. */
export function p2pNumericId(row: AppRecordRow): string {
  const fromRow = String(row.id || '').replace(/^(PO|PR)-/i, '');
  if (/^\d+$/.test(fromRow)) return fromRow;
  const fromRequest = String(row.request_id || '').replace(/^(PO|PR)-/i, '');
  return /^\d+$/.test(fromRequest) ? fromRequest : '';
}

export function p2pDocumentId(row: AppRecordRow): string {
  return p2pNumericId(row);
}

export function isP2pPurchaseOrder(row: AppRecordRow): boolean {
  return String(row.process_id || '').toLowerCase().includes('purchase_order');
}

export function p2pStatusLabel(row: AppRecordRow): string {
  const raw = String(row.status_raw || row.current_step || row.status || '').trim();
  const labels: Record<string, string> = {
    PENDING_HOD_APPROVAL: 'HOD approval',
    PENDING_RFQ_MANAGER_APPROVAL: 'Vendor final approval',
    PENDING_RFQ_CFO_APPROVAL: 'L2 manager approval',
    PENDING_SCM_PO: 'Create PO',
    AWAITING_INVOICE: 'Awaiting invoice',
    APPROVED: 'Approved',
    RETURNED: 'Returned',
    REJECTED: 'Rejected',
    sent_to_vendor: 'Pending vendor acceptance',
    awaiting_grn: 'Awaiting GRN',
    grn_completed: 'GRN completed',
    invoice_entry: 'Invoice entry',
    pending_approval: 'Pending approval',
    pending_buyer_verify: 'Buyer verify',
    pending_accounts_approval: 'Accounts approval',
    approved_for_payment: 'Approved for payment',
    paid: 'Paid',
    cancelled: 'Cancelled',
    imported: 'Imported',
  };
  return labels[raw] || labels[raw.toUpperCase()] || labels[raw.toLowerCase()]
    || raw.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
    || '—';
}

function stageKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function sameStage(left: string, right: string): boolean {
  const a = stageKey(left);
  const b = stageKey(right);
  if (!a || !b) return false;
  if (a === b) return true;
  return STAGE_ALIASES.some(([x, y]) => (
    (a.includes(x) && b.includes(y)) || (a.includes(y) && b.includes(x))
  ));
}

function person(step: P2pInsightStep): string {
  const who = String(step.user || step.owner || '').trim();
  const role = String(step.role || '').trim();
  if (who && !who.includes('@')) return who;
  if (role) return role;
  if (who.includes('@')) return who.split('@')[0];
  return '';
}

function outcomeOf(row: AppRecordRow): 'rejected' | 'cancelled' | 'returned' | 'done' | 'open' {
  const raw = String(row.status_raw || row.current_step || '').toLowerCase();
  if (raw.includes('reject')) return 'rejected';
  if (raw.includes('cancel')) return 'cancelled';
  if (raw === 'returned') return 'returned';
  if (raw === 'paid' || raw === 'approved_for_payment') return 'done';
  if (!isP2pPurchaseOrder(row) && raw === 'approved') return 'done';
  return 'open';
}

function fallbackIndex(row: AppRecordRow): number {
  const raw = String(row.status_raw || row.current_step || '').trim();
  const key = raw.toUpperCase();
  if (isP2pPurchaseOrder(row)) {
    const po: Record<string, number> = {
      PENDING_APPROVAL: 1,
      PENDING_BUYER_VERIFY: 3,
      SENT_TO_VENDOR: 4,
      APPROVED: 4,
      AWAITING_GRN: 5,
      GRN_COMPLETED: 5,
      INVOICE_ENTRY: 6,
      PENDING_ACCOUNTS_APPROVAL: 6,
    };
    return po[key] ?? 1;
  }
  const pr: Record<string, number> = {
    PENDING_HOD_APPROVAL: 1,
    PENDING_RFQ_MANAGER_APPROVAL: 2,
    PENDING_RFQ_CFO_APPROVAL: 3,
    PENDING_SCM_PO: 5,
    AWAITING_INVOICE: 6,
  };
  return pr[key] ?? 1;
}

function stepsFromNames(names: string[], currentIdx: number, finished: boolean, requestor: string): P2pWorkflowStep[] {
  return names.map((name, index) => {
    let state: P2pWorkflowState = 'upcoming';
    let status = 'Not started';
    const lower = name.toLowerCase();
    if (finished || index < currentIdx) {
      state = 'done';
      status = /rejected/.test(lower) ? 'Rejected' : /cancel/.test(lower) ? 'Cancelled' : /returned/.test(lower) ? 'Returned' : 'Completed';
    } else if (index === currentIdx) {
      state = 'current';
      status = /returned/.test(lower) ? 'Returned' : 'In progress';
    }
    return { name, assignee: index === 0 ? requestor : '', status, state };
  });
}

function liveSteps(row: AppRecordRow, insight: P2pInsight): P2pWorkflowStep[] | null {
  const history = insight.data?.po?.approvalHistory?.length
    ? insight.data.po.approvalHistory
    : insight.data?.pr?.approvalHistory || [];
  const named = history.filter((step) => String(step.stage || '').trim());
  if (named.length < 2) return null;
  const progress = insight.data?.pr?.approvalProgress;
  const remaining = (progress?.remaining || []).filter((step) => String(step.stage || '').trim());
  const current = progress?.current;
  const names: Array<{ name: string; assignee: string; status: string; fromHistory: boolean }> = [];
  named.forEach((step) => {
    const name = String(step.stage).trim();
    if (names.some((item) => sameStage(item.name, name))) return;
    const rawStatus = String(step.status || '').trim();
    names.push({
      name,
      assignee: person(step),
      status: rawStatus && /reject|return|cancel/i.test(rawStatus) ? rawStatus : 'Completed',
      fromHistory: true,
    });
  });
  const extra = [...remaining];
  if (current?.stage && !names.some((item) => sameStage(item.name, current.stage || '')) && !extra.some((step) => sameStage(String(step.stage || ''), current.stage || ''))) {
    extra.unshift(current);
  }
  extra.forEach((step) => {
    const name = String(step.stage || '').trim();
    if (!name || names.some((item) => sameStage(item.name, name))) return;
    names.push({ name, assignee: person(step), status: 'Not started', fromHistory: false });
  });
  if (names.length < 2) return null;

  const outcome = outcomeOf(row);
  if (outcome === 'rejected' || outcome === 'cancelled' || outcome === 'returned') {
    const label = outcome === 'cancelled' ? 'Cancelled' : outcome === 'returned' ? 'Returned' : 'Rejected';
    if (!names.some((item) => sameStage(item.name, label))) {
      names.push({ name: label, assignee: '', status: label, fromHistory: false });
    }
  }
  const firstOpen = names.findIndex((item) => !item.fromHistory);
  const finished = outcome === 'done' || outcome === 'rejected' || outcome === 'cancelled' || firstOpen < 0;
  return names.map((item, index) => {
    let state: P2pWorkflowState = 'upcoming';
    let status = item.status;
    if (finished || item.fromHistory) {
      state = 'done';
      if (!/reject|return|cancel/i.test(status)) status = 'Completed';
    } else if (index === firstOpen && outcome === 'open') {
      state = 'current';
      status = 'In progress';
    } else if (outcome !== 'open' && sameStage(item.name, outcome)) {
      state = 'done';
      status = item.name;
    }
    return { name: item.name, assignee: item.assignee, status, state };
  });
}

export function p2pWorkflowPercent(steps: P2pWorkflowStep[]): number {
  if (!steps.length) return 0;
  const done = steps.filter((step) => step.state === 'done').length;
  return Math.round((done / steps.length) * 100);
}

export function p2pWorkflowHeadline(row: AppRecordRow, steps: P2pWorkflowStep[]): string {
  const outcome = outcomeOf(row);
  if (outcome === 'rejected') return 'Rejected';
  if (outcome === 'cancelled') return 'Cancelled';
  if (outcome === 'returned') return 'Returned';
  return `${p2pWorkflowPercent(steps)}% complete`;
}

/**
 * Horizontal workflow for one PR or PO.
 * A purchase order uses the public approval history when it is available.
 * A requisition uses the standard path and its current status.
 */
export function buildP2pWorkflow(row: AppRecordRow, insight?: P2pInsight | null): P2pWorkflowStep[] {
  const live = insight ? liveSteps(row, insight) : null;
  if (live) return live;

  const outcome = outcomeOf(row);
  const requestor = String(row.requested_by || '').trim();
  if (outcome === 'rejected' || outcome === 'cancelled' || outcome === 'returned') {
    const label = outcome === 'cancelled' ? 'Cancelled' : outcome === 'returned' ? 'Returned' : 'Rejected';
    const currentIdx = outcome === 'returned' ? 1 : 2;
    return stepsFromNames(['PR Submitted', label], currentIdx, outcome !== 'returned', requestor);
  }
  const names = [...(isP2pPurchaseOrder(row) ? PO_STEPS : PR_STEPS)];
  const currentIdx = outcome === 'done' ? names.length : fallbackIndex(row);
  return stepsFromNames(names, currentIdx, outcome === 'done', requestor);
}
