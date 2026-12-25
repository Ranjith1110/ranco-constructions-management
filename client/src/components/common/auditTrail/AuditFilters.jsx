import { FiSearch } from 'react-icons/fi';
import { roleLabel } from './auditFormat';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const field = 'cms-panel appearance-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) outline-none focus:border-primary';

const Select = ({ label, value, onChange, children }) => {
    useLanguage();
    return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tv(label)}
        <select aria-label={label} className={field} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
);
};

const AuditFilters = ({ filters, options, onChange, onClear }) => {
    useLanguage();
    const set = (key) => (value) => onChange({ ...filters, [key]: value });
    return (
        <form className="flex flex-col gap-3" onSubmit={(e) => e.preventDefault()} aria-label={tr('auditTrail:AuditFilters.auditFilters')}>
            <label className="cms-surface group relative flex items-center rounded-lg border border-(--cms-line) px-3 py-2 shadow-sm focus-within:border-primary">
                <FiSearch size={16} className="shrink-0 text-(--cms-muted)" aria-hidden="true" />
                <input type="search" aria-label={tr('auditTrail:AuditFilters.searchTheAuditTrail')} placeholder={tr('auditTrail:AuditFilters.searchSummariesRecordsAndUsers')} value={filters.search} onChange={(e) => set('search')(e.target.value)} className="ms-2 w-full bg-transparent text-[13px] font-medium text-(--cms-ink-2) outline-none" />
            </label>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
                <Select label={tr('auditTrail:AuditFilters.user')} value={filters.user_id} onChange={set('user_id')}><option value="">{tr('auditTrail:AuditFilters.allUsers')}</option>{options.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
                <Select label={tr('common:shared.role')} value={filters.role} onChange={set('role')}><option value="">{tr('common:shared.allRoles')}</option>{options.roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</Select>
                <Select label={tr('common:shared.action')} value={filters.action} onChange={set('action')}><option value="">{tr('auditTrail:AuditFilters.allActions')}</option>{options.actions.map((a) => <option key={a.key} value={a.key}>{tv(a.label)}</option>)}</Select>
                <Select label={tr('auditTrail:AuditFilters.recordType')} value={filters.entity_type} onChange={set('entity_type')}><option value="">{tr('auditTrail:AuditFilters.allRecordTypes')}</option>{options.entity_types.map((a) => <option key={a.key} value={a.key}>{tv(a.label)}</option>)}</Select>
                <Select label={tr('auditTrail:AuditFilters.module')} value={filters.module} onChange={set('module')}><option value="">{tr('common:shared.allModules')}</option>{options.modules.map((a) => <option key={a.key} value={a.key}>{tv(a.label)}</option>)}</Select>
                <Select label={tr('common:shared.project')} value={filters.project_id} onChange={set('project_id')}><option value="">{tr('common:shared.allProjects')}</option>{options.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.from')}<input type="date" aria-label={tr('common:shared.from')} className={field} value={filters.from} max={filters.to || undefined} onChange={(e) => set('from')(e.target.value)} /></label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{tr('common:shared.to')}<input type="date" aria-label={tr('common:shared.to')} className={field} value={filters.to} min={filters.from || undefined} onChange={(e) => set('to')(e.target.value)} /></label>
                <div className="flex items-end"><button type="button" className="cms-button" data-variant="secondary" onClick={onClear}>{tr('auditTrail:AuditFilters.clearFilters')}</button></div>
            </div>
        </form>
    );
};

export default AuditFilters;
