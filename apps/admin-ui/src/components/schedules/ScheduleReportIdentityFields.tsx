import type { KissflowApplication } from '@/mocks/applications';
import type { ReportTemplate } from '@/stores/reportTemplates';
import { LEAD_TRACKER_SALES_GROUPS, resolveLeadCompany } from '@/services/leadReport';
import {
  defaultEntityFilterForProcess,
  isExpenseApp,
  isItsmApp,
  isPmApp,
  isRilRmcLabel,
  isTravelApp,
  processLabel,
  RIL_RMC_ENTITY_CODE,
} from '@/lib/processLabels';

export type ScheduleReportIdentityValue = {
  templateId: string;
  templateName: string;
  processId: string;
  websiteFilter: string;
  userGroupFilter: string;
  entityFilter: string;
  subject: string;
};

interface ScheduleReportIdentityFieldsProps {
  app: KissflowApplication;
  templates: ReportTemplate[];
  value: ScheduleReportIdentityValue;
  onChange: (next: ScheduleReportIdentityValue) => void;
  disabled?: boolean;
}

function isLeadTrackerApp(app: KissflowApplication): boolean {
  const id = (app.appId || app.id || '').toLowerCase();
  const name = (app.displayName || app.name || '').toLowerCase();
  return id.includes('lead') || name.includes('lead tracker');
}

export default function ScheduleReportIdentityFields({
  app,
  templates,
  value,
  onChange,
  disabled = false,
}: ScheduleReportIdentityFieldsProps) {
  const processOptions = (app.processIds || []).filter(Boolean);
  const showLeadTrackerFilters = isLeadTrackerApp(app);
  const showItsmEntityFilter = isItsmApp(app.appId, app.displayName || app.name);
  const showTravelEntityFilter = isTravelApp(app.appId, app.displayName || app.name);
  const showPmPortfolioHint = isPmApp(app.appId, app.displayName || app.name);
  const showExpenseEntityFilter = isExpenseApp(app.appId, app.displayName || app.name);

  const selectTemplate = (templateId: string) => {
    const tpl = templates.find((t) => t.id === templateId);
    const templateHay = `${tpl?.name || ''} ${tpl?.subject || ''} ${tpl?.description || ''}`;
    const entityFilter = isRilRmcLabel(templateHay)
      ? RIL_RMC_ENTITY_CODE
      : value.entityFilter === RIL_RMC_ENTITY_CODE
        ? defaultEntityFilterForProcess(value.processId) || ''
        : value.entityFilter;
    onChange({
      ...value,
      templateId,
      templateName: tpl?.name || value.templateName,
      subject: tpl?.subject || tpl?.name || value.subject,
      entityFilter,
    });
  };

  const selectProcess = (processId: string) => {
    onChange({
      ...value,
      processId,
      entityFilter:
        showItsmEntityFilter || showTravelEntityFilter
          ? defaultEntityFilterForProcess(processId) || value.entityFilter
          : value.entityFilter,
    });
  };

  return (
    <div className="rounded-lg border border-primary-200/70 bg-primary-50/40 px-4 py-4 space-y-3">
      <div>
        <h4 className="text-xs font-semibold text-foreground-900 uppercase tracking-wide">Report to send</h4>
      </div>

      <div>
        <label className="block text-xs font-semibold text-foreground-700 mb-1.5">HTML template</label>
        <select
          value={value.templateId}
          onChange={(e) => selectTemplate(e.target.value)}
          disabled={disabled}
          className="field-input w-full disabled:opacity-60"
        >
          {templates.length === 0 && <option value="">No templates — create one in Templates tab</option>}
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.status})
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Kissflow process</label>
        {processOptions.length > 0 ? (
          <select
            value={value.processId}
            onChange={(e) => selectProcess(e.target.value)}
            disabled={disabled}
            className="field-input w-full disabled:opacity-60 font-mono text-xs"
          >
            <option value="">— Select process —</option>
            {processOptions.map((pid) => (
              <option key={pid} value={pid}>
                {processLabel(pid)}
              </option>
            ))}
          </select>
        ) : (
          <input
            value={value.processId}
            onChange={(e) => selectProcess(e.target.value)}
            disabled={disabled}
            placeholder="e.g. Live_IT_Service_Request_Extrovis_A00"
            className="field-input w-full font-mono text-xs disabled:opacity-60"
          />
        )}
      </div>

      <div>
        <label className="block text-xs font-semibold text-foreground-700 mb-1.5">Email subject</label>
        <input
          value={value.subject}
          onChange={(e) => onChange({ ...value, subject: e.target.value })}
          disabled={disabled}
          placeholder="Report subject line"
          className="field-input w-full text-sm disabled:opacity-60"
        />
      </div>

      {showItsmEntityFilter && (
        <div>
          <label className="block text-xs font-semibold text-foreground-700 mb-1.5">
            Ticket entity scope
          </label>
          <select
            value={value.entityFilter || 'all'}
            onChange={(e) => onChange({ ...value, entityFilter: e.target.value })}
            disabled={disabled}
            className="field-input w-full disabled:opacity-60"
          >
            <option value="all">All tickets on this process</option>
            <option value="Extrovis">Entity = Extrovis</option>
            <option value="Kavispharma">Entity = Kavis Pharma</option>
            <option value="Modepro">Entity = Modepro</option>
            <option value="Refex">Entity = Refex</option>
          </select>
        </div>
      )}

      {showTravelEntityFilter && (
        <div>
          <label className="block text-xs font-semibold text-foreground-700 mb-1.5">
            Travel entity scope
          </label>
          <select
            value={
              value.entityFilter === RIL_RMC_ENTITY_CODE
                ? RIL_RMC_ENTITY_CODE
                : !value.entityFilter || value.entityFilter === 'both' || value.entityFilter === 'all'
                  ? 'Venwind'
                  : value.entityFilter
            }
            onChange={(e) => onChange({ ...value, entityFilter: e.target.value })}
            disabled={disabled}
            className="field-input w-full disabled:opacity-60"
          >
            <option value="Venwind">Entity = Venwind only</option>
            <option value="Refex">Entity = Refex only</option>
            <option value={RIL_RMC_ENTITY_CODE}>Entity code = RIL_RMC only</option>
          </select>
        </div>
      )}

      {(showExpenseEntityFilter || showPmPortfolioHint) && (
        <div>
          <label className="block text-xs font-semibold text-foreground-700 mb-1.5">
            Entity code scope
          </label>
          <select
            value={value.entityFilter === RIL_RMC_ENTITY_CODE ? RIL_RMC_ENTITY_CODE : ''}
            onChange={(e) => onChange({ ...value, entityFilter: e.target.value })}
            disabled={disabled}
            className="field-input w-full disabled:opacity-60"
          >
            <option value="">All other entities (common report)</option>
            <option value={RIL_RMC_ENTITY_CODE}>Entity code = RIL_RMC only</option>
          </select>
        </div>
      )}

      {showLeadTrackerFilters && (
        <div>
          <label className="block text-xs font-semibold text-foreground-700 mb-1.5">
            Website scope
          </label>
          <select
            value={
              resolveLeadCompany(value.websiteFilter || value.userGroupFilter)?.groupName
              || value.websiteFilter
              || ''
            }
            onChange={(e) => {
              const website = e.target.value;
              const match = resolveLeadCompany(website);
              const websiteFilter = match?.websiteFilter || website;
              const rmcLead = websiteFilter === 'RMC';
              onChange({
                ...value,
                userGroupFilter: match?.groupName || website,
                websiteFilter,
                entityFilter: rmcLead ? 'RIL_RMC' : value.entityFilter === 'RIL_RMC' ? '' : value.entityFilter,
                subject: rmcLead
                  ? 'RMC - Lead Management - Report'
                  : website
                    ? `Lead Tracker — ${match?.groupName || website} website report`
                    : value.subject,
              });
            }}
            disabled={disabled}
            className="field-input w-full disabled:opacity-60"
          >
            <option value="">— Select website —</option>
            {LEAD_TRACKER_SALES_GROUPS.map((g) => (
              <option key={g.slug} value={g.groupName}>
                {g.groupName}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
