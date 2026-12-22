import { FiSearch } from 'react-icons/fi';
import { roleLabel } from './auditFormat';

const field = 'cms-panel appearance-none px-3 py-2 text-[13px] font-medium text-(--cms-ink-2) outline-none focus:border-primary';

const Select = ({ label, value, onChange, children }) => (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-(--cms-muted)">{label}
        <select aria-label={label} className={field} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
);

const AuditFilters = ({ filters, options, onChange, onClear }) => {
    const set = (key) => (value) => onChange({ ...filters, [key]: value });
    return (
        <form className="flex flex-col gap-3" onSubmit={(e) => e.preventDefault()} aria-label="Audit filters">
            <label className="cms-surface group relative flex items-center rounded-lg border border-(--cms-line) px-3 py-2 shadow-sm focus-within:border-primary">
                <FiSearch size={16} className="shrink-0 text-(--cms-muted)" aria-hidden="true" />
                <input type="search" aria-label="Search the audit trail" placeholder="Search summaries, records and users…" value={filters.search} onChange={(e) => set('search')(e.target.value)} className="ml-2 w-full bg-transparent text-[13px] font-medium text-(--cms-ink-2) outline-none" />
            </label>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
                <Select label="User" value={filters.user_id} onChange={set('user_id')}><option value="">All users</option>{options.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
                <Select label="Role" value={filters.role} onChange={set('role')}><option value="">All roles</option>{options.roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</Select>
                <Select label="Action" value={filters.action} onChange={set('action')}><option value="">All actions</option>{options.actions.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</Select>
                <Select label="Record type" value={filters.entity_type} onChange={set('entity_type')}><option value="">All record types</option>{options.entity_types.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</Select>
                <Select label="Module" value={filters.module} onChange={set('module')}><option value="">All modules</option>{options.modules.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</Select>
                <Select label="Project" value={filters.project_id} onChange={set('project_id')}><option value="">All projects</option>{options.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">From<input type="date" aria-label="From" className={field} value={filters.from} max={filters.to || undefined} onChange={(e) => set('from')(e.target.value)} /></label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-(--cms-muted)">To<input type="date" aria-label="To" className={field} value={filters.to} min={filters.from || undefined} onChange={(e) => set('to')(e.target.value)} /></label>
                <div className="flex items-end"><button type="button" className="cms-button" data-variant="secondary" onClick={onClear}>Clear filters</button></div>
            </div>
        </form>
    );
};

export default AuditFilters;
