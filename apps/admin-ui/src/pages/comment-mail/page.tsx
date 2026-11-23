import { useEffect, useMemo, useState } from 'react';
import { Mail, Plus, X } from 'lucide-react';
import Layout from '@/components/feature/Layout';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { useAuth } from '@/hooks/AuthContext';
import { apiV1Fetch, isBackendApiMode } from '@/services/backendApi';
import {
  COMMENT_MAIL_ENTITIES,
  COMMENT_MAIL_MODULES,
  DEFAULT_COMMENT_MAIL_DIRECTORY,
  cleanCommentEmail,
  previewCommentMail,
  type CommentMailDirectory,
  type CommentMailEntity,
} from '@/lib/commentMailDirectory';

type Loaded = { directory: CommentMailDirectory; source?: string };

function EmailRow({
  emails,
  condition,
  disabled,
  onChange,
}: {
  emails: string[];
  condition: string;
  disabled?: boolean;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const add = () => {
    const email = cleanCommentEmail(draft);
    if (!email) {
      setError('Enter a valid email. bs.nttdata.com is saved as nttdata.com.');
      return;
    }
    if (emails.some((item) => item.toLowerCase() === email.toLowerCase())) {
      setError('That address is already on this condition.');
      return;
    }
    onChange([...emails, email]);
    setDraft('');
    setError('');
  };

  return (
    <div className="space-y-2">
      <p className="text-xs leading-5 text-foreground-500">{condition}</p>
      <ul className="flex flex-wrap gap-2">
        {emails.map((email) => (
          <li key={email} className="flex max-w-full items-center gap-1 rounded-full border border-slate-200 bg-white py-1 pl-3 pr-1 text-sm">
            <span className="break-all font-mono text-[13px] leading-5">{email}</span>
            <button
              type="button"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
              aria-label={`Remove ${email}`}
              disabled={disabled}
              onClick={() => onChange(emails.filter((item) => item !== email))}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
          placeholder="name@company.com"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          disabled={disabled}
          className="field-input min-h-11 w-full text-base sm:text-sm"
        />
        <Button type="button" variant="secondary" className="min-h-11 shrink-0" disabled={disabled} onClick={add} leftIcon={<Plus className="h-4 w-4" />}>
          Add
        </Button>
      </div>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}

export default function CommentMailPage() {
  const backendMode = isBackendApiMode();
  const { isAdmin } = useAuth();
  const [directory, setDirectory] = useState<CommentMailDirectory>(DEFAULT_COMMENT_MAIL_DIRECTORY);
  const [source, setSource] = useState('builtin');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [entity, setEntity] = useState<CommentMailEntity>('extrovis');
  const [sap, setSap] = useState(true);
  const [moduleName, setModuleName] = useState('MM');
  const [role, setRole] = useState<'employee' | 'agent'>('employee');

  useEffect(() => {
    void load();
    // Load the saved book once. Refresh stays on the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendMode]);

  const preview = useMemo(
    () => previewCommentMail(directory, { entity, sap, module: moduleName, role, requesterEmail: 'requester@example.com' }),
    [directory, entity, sap, moduleName, role],
  );

  const load = async () => {
    if (!backendMode) return;
    setLoading(true);
    setError('');
    const result = await apiV1Fetch<Loaded>('/comment-mail/directory');
    if (result.ok && result.data?.directory) {
      setDirectory(result.data.directory);
      setSource(result.data.source || 'saved');
    } else if (result.status === 404 || /no route/i.test(result.error || '')) {
      setError('The built-in list is shown. Save becomes available after this API is deployed.');
    } else {
      setError(result.error || 'Showing the built-in list. Save after the API is available.');
    }
    setLoading(false);
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    const result = await apiV1Fetch<Loaded>('/comment-mail/directory', {
      method: 'PUT',
      body: JSON.stringify({ directory }),
    });
    setSaving(false);
    if (!result.ok || !result.data?.directory) {
      setError(result.error || 'Could not save');
      return;
    }
    setDirectory(result.data.directory);
    setSource('saved');
    setMessage('Saved. The next comment mail uses this list. Dashboards do not need a new build for an address change.');
  };

  const patch = (next: CommentMailDirectory) => {
    setDirectory(next);
    setMessage('');
  };

  return (
    <Layout title="Comment mail" breadcrumbs={[{ label: 'Comment mail' }]}>
      <div className="mx-auto w-full max-w-5xl space-y-4 px-0">
        <GlassCard className="p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <Mail className="mt-0.5 h-5 w-5 shrink-0 text-[#0F6CBD]" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-foreground-900 sm:text-lg">Who receives a ticket comment</h2>
              <p className="mt-1 text-sm leading-6 text-foreground-600">
                Add an address on the condition that should get it. SAP module mail uses @nttdata.com.
                The same SAP Cc list is used for every entity. A comment from the agent goes To the requester.
                A comment from the employee goes To the list below.
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => void load()} loading={loading}>
              Refresh
            </Button>
            <Button type="button" className="min-h-11" onClick={() => void save()} loading={saving} disabled={!isAdmin || !backendMode}>
              Save addresses
            </Button>
            <p className="self-center text-xs text-foreground-500">Source: {source}</p>
          </div>
          {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}
          {message ? <p className="mt-3 text-sm text-emerald-800">{message}</p> : null}
          {!isAdmin ? <p className="mt-3 text-sm text-foreground-600">Only an Admin can save. You can still check a condition below.</p> : null}
        </GlassCard>

        <GlassCard className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-foreground-900">Check one ticket</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs font-semibold text-foreground-700">
              Entity
              <select className="field-input mt-1 min-h-11 w-full text-base sm:text-sm" value={entity} onChange={(event) => setEntity(event.target.value as CommentMailEntity)}>
                {COMMENT_MAIL_ENTITIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-foreground-700">
              SAP
              <select className="field-input mt-1 min-h-11 w-full text-base sm:text-sm" value={sap ? 'yes' : 'no'} onChange={(event) => setSap(event.target.value === 'yes')}>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-foreground-700">
              Module
              <select className="field-input mt-1 min-h-11 w-full text-base sm:text-sm" value={moduleName} onChange={(event) => setModuleName(event.target.value)}>
                {COMMENT_MAIL_MODULES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-foreground-700">
              Comment from
              <select className="field-input mt-1 min-h-11 w-full text-base sm:text-sm" value={role} onChange={(event) => setRole(event.target.value as 'employee' | 'agent')}>
                <option value="employee">Employee</option>
                <option value="agent">IT agent</option>
              </select>
            </label>
          </div>
          <p className="mt-3 text-xs text-foreground-500">{preview.condition}</p>
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            {(['From', 'To', 'Cc'] as const).map((label) => (
              <div key={label} className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{label}</dt>
                <dd className="mt-1 space-y-1 font-mono text-[13px] leading-5 text-foreground-900">
                  {(() => {
                    const items = (label === 'From' ? [preview.from] : label === 'To' ? preview.to : preview.cc).filter(Boolean);
                    if (!items.length) return '—';
                    return items.map((item) => (
                      <div key={`${label}-${item}`} className="break-words">{item}</div>
                    ));
                  })()}
                </dd>
              </div>
            ))}
          </dl>
        </GlassCard>

        <GlassCard className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-foreground-900">SAP Cc for every SAP ticket</h3>
          <div className="mt-3">
            <EmailRow
              emails={directory.sapCc}
              condition="Used when SAP is Yes, on Extrovis, Kavis, ModePro, and Pharma Pack. An address already in To is not copied again."
              disabled={!isAdmin}
              onChange={(sapCc) => patch({ ...directory, sapCc })}
            />
          </div>
        </GlassCard>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {COMMENT_MAIL_MODULES.map((moduleKey) => (
            <GlassCard key={moduleKey} className="p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-foreground-900">SAP module {moduleKey}</h3>
              <div className="mt-3">
                <EmailRow
                  emails={directory.sapModules[moduleKey] || []}
                  condition={`Employee To when SAP is Yes and the module is ${moduleKey}, and the assignee name does not match someone else.`}
                  disabled={!isAdmin}
                  onChange={(emails) => patch({
                    ...directory,
                    sapModules: { ...directory.sapModules, [moduleKey]: emails },
                  })}
                />
              </div>
            </GlassCard>
          ))}
        </div>

        {COMMENT_MAIL_ENTITIES.map((item) => (
          <GlassCard key={item.id} className="p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-foreground-900">{item.label}</h3>
            <p className="mt-1 text-xs text-foreground-500">{item.when}</p>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">From</p>
                <EmailRow
                  emails={directory.from[item.id]}
                  condition="Sender address for this entity. The first address is used."
                  disabled={!isAdmin}
                  onChange={(emails) => patch({ ...directory, from: { ...directory.from, [item.id]: emails.slice(0, 1) } })}
                />
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">To and Cc when SAP is No</p>
                <EmailRow
                  emails={directory.employeeTo[item.id]}
                  condition="Employee comments use this as To and Cc. Agent comments use it as Cc and send To the requester."
                  disabled={!isAdmin}
                  onChange={(emails) => patch({ ...directory, employeeTo: { ...directory.employeeTo, [item.id]: emails } })}
                />
              </div>
            </div>
          </GlassCard>
        ))}
      </div>
    </Layout>
  );
}
