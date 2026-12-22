import { Link } from 'react-router-dom';
import { FiChevronDown, FiChevronUp } from 'react-icons/fi';
import Button from '../Button';
import { useRolePath } from '../roleContext';
import { STAGES } from './leadConstants';
import { followUpInfo, formatDate, formatINR } from './leadFormat';
import { usePermissions } from '../permissions/permissionContext';

const COLUMNS = [
    { key: 'name', label: 'Lead', sort: 'name' },
    { key: 'phone', label: 'Phone' },
    { key: 'location', label: 'Location' },
    { key: 'project_type', label: 'Project type' },
    { key: 'budget', label: 'Budget', sort: 'budget', align: 'text-right' },
    { key: 'stage', label: 'Stage', sort: 'stage' },
    { key: 'priority', label: 'Priority', sort: 'priority' },
    { key: 'source', label: 'Source' },
    { key: 'owner', label: 'Owner' },
    { key: 'follow_up', label: 'Next follow-up', sort: 'next_follow_up_at' },
    { key: 'created', label: 'Created', sort: 'created_at' },
    { key: 'actions', label: 'Actions', align: 'text-right' },
];

const FOLLOW_UP_TONE = { overdue: 'text-(--cms-danger)', due_today: 'text-(--cms-warning)' };

const LeadList = ({ leads, pagination, sort, order, onSort, onPage, busyId, onMove, onEdit, onDelete, loading }) => {
    const { can } = usePermissions();
    const rolePath = useRolePath();
    return (
        <div className="cms-panel overflow-hidden" aria-busy={loading || undefined}>
            <div className="overflow-auto custom-scrollbar">
                <table className="cms-table-cards w-full text-left text-sm">
                    <thead className="cms-surface sticky top-0 z-10">
                        <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                            {COLUMNS.map((column) => {
                                const sorted = column.sort && sort === column.sort;
                                return (
                                    <th key={column.key} className={`whitespace-nowrap px-3 py-3 ${column.align ?? ''}`} aria-sort={sorted ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
                                        {column.sort ? (
                                            <button type="button" onClick={() => onSort(column.sort)} className="inline-flex items-center gap-1 font-semibold hover:text-(--cms-ink)">
                                                {column.label}{sorted && (order === 'asc' ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />)}
                                            </button>
                                        ) : column.label}
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-(--cms-line)">
                        {leads.length === 0 && (
                            <tr><td colSpan={COLUMNS.length} className="px-4 py-12 text-center text-(--cms-muted)">No leads found.</td></tr>
                        )}
                        {leads.map((lead) => {
                            const info = followUpInfo(lead);
                            return (
                                <tr key={lead.id} className="transition-colors hover:bg-(--cms-subtle)">
                                    <td data-label="Lead" className="px-3 py-3">
                                        <Link to={rolePath(`/leads/${lead.id}`)} className="font-bold text-(--cms-ink) hover:text-(--cms-accent-text)">{lead.name}</Link>
                                        {lead.company && <p className="text-xs font-medium text-(--cms-muted)">{lead.company}</p>}
                                    </td>
                                    <td data-label="Phone" className="whitespace-nowrap px-3 py-3 text-[12px]">{lead.phone ?? '—'}</td>
                                    <td data-label="Location" className="px-3 py-3 text-[12px]">{lead.location ?? '—'}</td>
                                    <td data-label="Project type" className="px-3 py-3 text-[12px]">{lead.project_type ?? '—'}</td>
                                    <td data-label="Budget" className="whitespace-nowrap px-3 py-3 text-right font-bold text-(--cms-ink)">{formatINR(lead.budget)}</td>
                                    <td data-label="Stage" className="px-3 py-3">
                                        <select
                                            aria-label={`Stage of ${lead.name}`}
                                            value={lead.stage}
                                            disabled={busyId === lead.id || !can('leads.edit')}
                                            onChange={(e) => onMove(lead, e.target.value)}
                                            className="cursor-pointer rounded-md border border-(--cms-line) bg-(--cms-subtle) px-2 py-1 text-xs font-semibold text-(--cms-ink-2) outline-none focus:border-primary"
                                        >
                                            {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
                                        </select>
                                    </td>
                                    <td data-label="Priority" className="px-3 py-3 text-[12px]">{lead.priority}</td>
                                    <td data-label="Source" className="px-3 py-3 text-[12px]">{lead.source}</td>
                                    <td data-label="Owner" className="px-3 py-3 text-[12px]">{lead.owner_name ? `${lead.owner_name}${lead.owner_deleted ? ' (deleted)' : ''}` : 'Unassigned'}</td>
                                    <td data-label="Next follow-up" className={`whitespace-nowrap px-3 py-3 text-[12px] ${FOLLOW_UP_TONE[info.status] ?? ''}`}>
                                        {lead.next_follow_up_at ? `${formatDate(lead.next_follow_up_at)}${info.status === 'inactive' ? '' : ` (${info.label})`}` : '—'}
                                    </td>
                                    <td data-label="Created" className="whitespace-nowrap px-3 py-3 text-[12px] text-(--cms-muted)">{formatDate(lead.created_at)}</td>
                                    <td data-label="Actions" className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold">
                                        <Link to={rolePath(`/leads/${lead.id}`)} className="text-(--cms-accent-text) hover:underline">View</Link>
                                        {can('leads.edit') && <button type="button" onClick={() => onEdit(lead)} className="ml-3 text-(--cms-accent-text) hover:underline">Edit</button>}
                                        {can('leads.delete') && <button type="button" onClick={() => onDelete(lead)} className="ml-3 text-(--cms-danger) hover:underline">Delete</button>}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-xs font-medium text-(--cms-muted)">
                <span>{pagination.total} lead{pagination.total === 1 ? '' : 's'} · page {pagination.page} of {pagination.pages}</span>
                <div className="flex gap-2">
                    <Button text="Previous" variant="secondary" disabled={pagination.page <= 1} onClick={() => onPage(pagination.page - 1)} />
                    <Button text="Next" variant="secondary" disabled={pagination.page >= pagination.pages} onClick={() => onPage(pagination.page + 1)} />
                </div>
            </div>
        </div>
    );
};

export default LeadList;
