import { Badge, EmptyPanel } from '../projects/projectUi';
import Button from '../Button';
import { STATUS_TONE, statusLabel, fieldClass } from './inventoryFormat';

export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{statusLabel(status)}</Badge>;

export const Skeleton = () => <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading">{[0, 1, 2, 3].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-(--cms-hover)" />)}</div>;


export const Field = ({ label, children, error, className = '' }) => (
    <label className={`flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2) ${className}`}>
        {label}
        {children}
        {error && <span className="text-[12.5px] font-normal text-(--cms-danger)">{error}</span>}
    </label>
);

export const Input = ({ label, value, onChange, type = 'text', className = '', ...rest }) => (
    <Field label={label} className={className}><input type={type} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={fieldClass} {...rest} /></Field>
);

export const TextArea = ({ label, value, onChange, className = '', ...rest }) => (
    <Field label={label} className={className}><textarea value={value ?? ''} onChange={(e) => onChange(e.target.value)} rows={2} className="cms-field-control w-full text-[13px]" {...rest} /></Field>
);

export const Select = ({ label, value, onChange, options, placeholder = 'Select', className = '', ...rest }) => (
    <Field label={label} className={className}>
        <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={fieldClass} {...rest}>
            <option value="">{placeholder}</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
    </Field>
);

/** Responsive table: rows become cards on narrow screens through cms-table-cards. `cols` = [{ h, f, right, hide }]. */
export const DataTable = ({ rows, cols, onRow, empty, rowKey = (r) => r.id }) => (rows.length === 0 ? <EmptyPanel title={empty.title}>{empty.text}</EmptyPanel> : (
    <div className="cms-panel overflow-x-auto">
        <table className="cms-table-cards w-full min-w-[720px] text-left text-sm">
            <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">{cols.map((c) => <th key={c.h} className={`px-3 py-3 ${c.right ? 'text-right' : ''}`}>{c.h}</th>)}</tr></thead>
            <tbody>
                {rows.map((r) => (
                    <tr key={rowKey(r)} className={`border-b border-(--cms-line) last:border-0 ${onRow ? 'cursor-pointer hover:bg-(--cms-hover)' : ''}`} onClick={onRow ? () => onRow(r) : undefined}
                        tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(r); } : undefined}>
                        {cols.map((c) => <td key={c.h} data-label={c.h} className={`px-3 py-3 ${c.right ? 'text-right tabular-nums' : ''}`}>{c.f(r)}</td>)}
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
));

export const Pager = ({ total, page, limit, onPage }) => {
    const pages = Math.max(1, Math.ceil(total / limit));
    if (pages <= 1) return null;
    return (
        <div className="flex items-center justify-between gap-3 text-[13px] text-(--cms-muted)">
            <span>Page {page} of {pages} · {total} records</span>
            <div className="flex gap-2"><Button text="Previous" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button text="Next" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div>
        </div>
    );
};

export const Toolbar = ({ children }) => <div className="flex flex-wrap items-end gap-2">{children}</div>;
