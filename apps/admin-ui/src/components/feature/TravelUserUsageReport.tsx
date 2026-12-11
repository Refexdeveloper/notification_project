import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { displayWhen } from '@/lib/dashboardEmpty';
import {
  buildUsagePeople,
  filterUsagePeople,
  summarizeUsage,
  todayIstYmd,
  usageExcelCsv,
  type UsageFilter,
  type UsagePersonInput,
  type UsagePersonRow,
  type UsageTaskRow,
} from '@/lib/travelUserUsage';
import type { AppRecordRow } from '@/services/appRecordsApi';

export const TRAVEL_USAGE_REPORT_ID = 'ne-travel-usage-report';

const FILTERS: Array<{ id: UsageFilter; label: string; count: (rows: UsagePersonRow[]) => number }> = [
  { id: 'everyone', label: 'Everyone', count: (rows) => rows.length },
  { id: 'used', label: 'Used the app', count: (rows) => rows.filter((row) => row.usedOnDay).length },
  { id: 'not_used', label: 'Not used', count: (rows) => rows.filter((row) => !row.usedOnDay).length },
  { id: 'open', label: 'Has open tasks', count: (rows) => rows.filter((row) => row.open > 0).length },
  { id: 'overdue', label: 'Has overdue tasks', count: (rows) => rows.filter((row) => row.overdue > 0).length },
];

const AVATAR = [
  'bg-orange-500',
  'bg-slate-900',
  'bg-indigo-600',
  'bg-teal-600',
  'bg-rose-500',
  'bg-amber-500',
];

function formatDayLabel(ymd: string): string {
  const [year, month, day] = ymd.split('-');
  if (!year || !month || !day) return ymd;
  return `${day}-${month}-${year}`;
}

function downloadExcel(csv: string, ymd: string, filePrefix: string) {
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filePrefix}-${ymd}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function StatCard({
  label,
  value,
  hint,
  action,
  selected,
  tone,
  onClick,
}: {
  label: string;
  value: number;
  hint: string;
  action: string;
  selected: boolean;
  tone: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-w-0 rounded-2xl border px-4 py-4 text-left shadow-sm transition ${tone} ${
        selected ? 'border-slate-900 ring-2 ring-slate-900' : 'border-transparent hover:border-slate-200'
      }`}
    >
      <p className="text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</p>
      <p className="mt-1 text-sm font-semibold text-slate-800">{label}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
      <p className="mt-3 text-xs font-semibold text-slate-600">{action}</p>
    </button>
  );
}

function formatOverdueSince(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).replace(/\b(am|pm)\b/g, (part) => part.toLowerCase());
}

function tasksOldestOverdueFirst(tasks: UsageTaskRow[]): UsageTaskRow[] {
  return [...tasks].sort((a, b) => {
    const at = a.overdueSince ? Date.parse(a.overdueSince) : Number.POSITIVE_INFINITY;
    const bt = b.overdueSince ? Date.parse(b.overdueSince) : Number.POSITIVE_INFINITY;
    if (at !== bt) return at - bt;
    return a.title.localeCompare(b.title);
  });
}

function OpenTaskCards({ tasks }: { tasks: UsageTaskRow[] }) {
  if (tasks.length === 0) {
    return <p className="mt-3 text-sm text-slate-400">No open tasks.</p>;
  }
  return (
    <ul className="mt-3 space-y-2">
      {tasksOldestOverdueFirst(tasks).map((task) => {
        const overdue = Boolean(task.overdueSince);
        return (
          <li
            key={task.id}
            className={`rounded-xl border px-3 py-3 ${
              overdue ? 'border-rose-100 bg-rose-50' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <p className="text-sm font-semibold text-sky-700">{task.title}</p>
            {task.detail ? <p className="mt-1 text-sm leading-snug text-slate-600">{task.detail}</p> : null}
            {task.overdueSince ? (
              <p className="mt-1 text-sm text-rose-600">Overdue since {formatOverdueSince(task.overdueSince)}</p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function PersonCard({
  person,
  usedLabel,
  unusedLabel,
  taskCards,
}: {
  person: UsagePersonRow;
  usedLabel: string;
  unusedLabel: string;
  taskCards: boolean;
}) {
  const [open, setOpen] = useState(false);
  const color = AVATAR[person.name.length % AVATAR.length];
  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white ${color}`}>
          {person.initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900">{person.name}</p>
          <p className="truncate text-xs text-slate-500">{person.role}</p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
          person.usedOnDay ? 'bg-emerald-50 text-emerald-700' : 'bg-orange-50 text-orange-700'
        }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${person.usedOnDay ? 'bg-emerald-500' : 'bg-orange-500'}`} />
          {person.usedOnDay ? usedLabel : unusedLabel}
        </span>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Last seen: {person.lastSeen ? displayWhen(person.lastSeen) : '—'}
      </p>
      <div className="mt-3 flex gap-1">
        {person.days.map((day) => (
          <span
            key={day.ymd}
            title={day.ymd}
            className={`flex h-7 flex-1 items-center justify-center rounded-md text-[10px] font-bold ${
              day.used ? 'bg-emerald-500 text-white' : 'bg-orange-100 text-orange-700'
            }`}
          >
            {day.label}
          </span>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1.5 text-center">
        <CountPill label="Open" value={person.open} className="bg-emerald-50 text-emerald-700" />
        <CountPill label="Overdue" value={person.overdue} className="bg-red-50 text-red-600" />
        <CountPill label="Due today" value={person.dueToday} className="bg-amber-50 text-amber-700" />
        <CountPill label="Done" value={person.doneToday} className="bg-slate-100 text-slate-600" />
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {person.assigned} assigned in all · {person.completed} completed
      </p>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={taskCards
          ? 'mt-3 inline-flex h-9 items-center self-start rounded-lg bg-[#1e3a8a] px-4 text-sm font-semibold text-white hover:bg-[#1d4ed8]'
          : 'mt-2 text-left text-xs font-semibold text-sky-700 hover:underline'}
      >
        {open ? (taskCards ? 'Hide tasks' : 'Hide open tasks') : `Show ${person.open} open tasks`}
      </button>
      {open ? (
        taskCards ? (
          <OpenTaskCards tasks={person.openTasks} />
        ) : (
          <ul className="mt-2 space-y-1">
            {person.openTasks.length === 0 ? (
              <li className="text-xs text-slate-400">No open tasks.</li>
            ) : person.openTasks.map((task) => (
              <li key={task.id} className="truncate text-xs text-slate-700">{task.title}</li>
            ))}
          </ul>
        )
      ) : null}
    </article>
  );
}

function CountPill({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div className={`rounded-lg px-1 py-1.5 ${className}`}>
      <p className="text-sm font-bold tabular-nums leading-none">{value}</p>
      <p className="mt-1 text-[9px] font-semibold uppercase tracking-wide">{label}</p>
    </div>
  );
}

export default function TravelUserUsageReport({
  people,
  records,
  description = 'Who used the app on the day and each person\'s travel requests. A sign-in lasts a week, so used the app means they opened it that day. Usage is recorded from Sat, 21 Nov; days before that show as not used.',
  roleFallback = 'Travel user',
  filePrefix = 'travel-user-usage',
  usedLabel = 'Used',
  unusedLabel = 'Not used',
  initialFilter = 'not_used',
  isOverdue,
  taskCards = false,
  describeOpenTask,
}: {
  people: UsagePersonInput[];
  records: AppRecordRow[];
  description?: string;
  roleFallback?: string;
  filePrefix?: string;
  usedLabel?: string;
  unusedLabel?: string;
  initialFilter?: UsageFilter;
  isOverdue?: (row: AppRecordRow, cutoffMs: number) => boolean;
  taskCards?: boolean;
  describeOpenTask?: (row: AppRecordRow, overdue: boolean) => {
    title?: string;
    detail?: string;
    overdueSince?: string | null;
  };
}) {
  const [day, setDay] = useState(() => todayIstYmd());
  const [filter, setFilter] = useState<UsageFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const rows = useMemo(
    () => buildUsagePeople(people, records, day, { roleFallback, isOverdue, describeOpenTask }),
    [day, describeOpenTask, isOverdue, people, records, roleFallback],
  );
  const summary = useMemo(() => summarizeUsage(rows), [rows]);
  const visible = useMemo(() => filterUsagePeople(rows, filter, query), [filter, query, rows]);
  const usedShare = summary.activeUsers
    ? Math.round((summary.usedToday / summary.activeUsers) * 100)
    : 0;

  return (
    <section id={TRAVEL_USAGE_REPORT_ID} className="rounded-3xl border border-slate-200 bg-[#f6f7f4] p-4 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">User usage report</h2>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-500">{description}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-500">Day</span>
            <input
              type="date"
              value={day}
              onChange={(event) => setDay(event.target.value || todayIstYmd())}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800"
              aria-label={`Usage day ${formatDayLabel(day)}`}
            />
          </label>
          <button
            type="button"
            onClick={() => downloadExcel(usageExcelCsv(summary, rows, day), day, filePrefix)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            <Download className="h-4 w-4" />
            <span className="text-left leading-tight">
              Download Excel
              <span className="block text-[10px] font-medium text-emerald-50">Summary + users</span>
            </span>
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard label="Active users" value={summary.activeUsers} hint={`${summary.withOpenTasks} have open tasks`} action="Show people →" selected={filter === 'everyone'} tone="bg-white" onClick={() => setFilter('everyone')} />
        <StatCard label="Used the app today" value={summary.usedToday} hint={`${usedShare}% of users`} action="Show people →" selected={filter === 'used'} tone="bg-emerald-50" onClick={() => setFilter('used')} />
        <StatCard label="Not used today" value={summary.notUsedToday} hint="no sign-in or activity" action="Show people →" selected={filter === 'not_used'} tone="bg-white" onClick={() => setFilter('not_used')} />
        <StatCard label="Open tasks" value={summary.openTasks} hint={`${summary.dueTodayTasks} due today`} action="Show people →" selected={filter === 'open'} tone="bg-violet-50" onClick={() => setFilter('open')} />
        <StatCard label="Overdue tasks" value={summary.overdueTasks} hint={`${summary.peopleBehind} people behind`} action="Show people →" selected={filter === 'overdue'} tone="bg-rose-50" onClick={() => setFilter('overdue')} />
        <StatCard label="Done today" value={summary.doneToday} hint="tasks completed" action="Show people →" selected={filter === 'done_today'} tone="bg-lime-50" onClick={() => setFilter('done_today')} />
      </div>

      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Usage filters">
          {FILTERS.map((item) => {
            const selected = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(item.id)}
                className={`inline-flex h-9 items-center gap-2 rounded-full px-3 text-sm font-semibold ${
                  selected ? 'bg-orange-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'
                }`}
              >
                {item.label}
                <span className={`tabular-nums ${selected ? 'text-white/90' : 'text-slate-400'}`}>{item.count(rows)}</span>
              </button>
            );
          })}
        </div>
        <label className="relative block w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, email or role..."
            className="h-10 w-full rounded-full border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-slate-400"
          />
        </label>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {visible.map((person) => (
          <PersonCard key={person.id} person={person} usedLabel={usedLabel} unusedLabel={unusedLabel} taskCards={taskCards} />
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">No people for this filter.</p>
      ) : null}
    </section>
  );
}
