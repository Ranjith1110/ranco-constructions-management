import { Link } from 'react-router-dom';
import { FiChevronDown, FiChevronUp } from 'react-icons/fi';
import Button from '../Button';
import { useRolePath } from '../roleContext';
import { STAGES } from './leadConstants';
import { followUpInfo, formatDate, formatINR } from './leadFormat';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const COLUMNS = [
    { key: 'name', get label() { return tr('leads:LeadList.lead'); }, sort: 'name' },
    { key: 'phone', get label() { return tr('common:shared.phone'); } },
    { key: 'location', get label() { return tr('common:shared.location'); } },
    { key: 'project_type', get label() { return tr('common:shared.projectType'); } },
    { key: 'budget', get label() { return tr('common:shared.budget'); }, sort: 'budget', align: 'text-end' },
    { key: 'stage', get label() { return tr('leads:LeadList.stage'); }, sort: 'stage' },
    { key: 'priority', get label() { return tr('leads:LeadList.priority'); }, sort: 'priority' },
    { key: 'source', get label() { return tr('common:shared.source'); } },
    { key: 'owner', get label() { return tr('leads:LeadList.owner'); } },
    { key: 'follow_up', get label() { return tr('leads:LeadList.nextFollowUp'); }, sort: 'next_follow_up_at' },
    { key: 'created', get label() { return tr('common:shared.created'); }, sort: 'created_at' },
    { key: 'actions', get label() { return tr('common:shared.actions'); }, align: 'text-end' },
];

const FOLLOW_UP_TONE = { overdue: 'text-(--cms-danger)', due_today: 'text-(--cms-warning)' };

const LeadList = ({ leads, pagination, sort, order, onSort, onPage, busyId, onMove, onEdit, onDelete, loading }) => {
    useLanguage();
    const { can } = usePermissions();
    const rolePath = useRolePath();
    return (
        <div className="cms-panel overflow-hidden" aria-busy={loading || undefined}>
            <div className="overflow-auto custom-scrollbar">
                <table className="cms-table-cards w-full text-start text-sm">
                    <thead className="cms-surface sticky top-0 z-10">
                        <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                            {COLUMNS.map((column) => {
                                const sorted = column.sort && sort === column.sort;
                                return (
                                    <th key={column.key} className={`whitespace-nowrap px-3 py-3 ${column.align ?? ''}`} aria-sort={sorted ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
                                        {column.sort ? (
                                            <button type="button" onClick={() => onSort(column.sort)} className="inline-flex items-center gap-1 font-semibold hover:text-(--cms-ink)">
                                                {tv(column.label)}{sorted && (order === 'asc' ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />)}
                                            </button>
                                        ) : column.label}
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-(--cms-line)">
                        {leads.length === 0 && (
                            <tr><td colSpan={COLUMNS.length} className="px-4 py-12 text-center text-(--cms-muted)">{tr('leads:LeadList.noLeadsFound')}</td></tr>
                        )}
                        {leads.map((lead) => {
                            const info = followUpInfo(lead);
                            return (
                                <tr key={lead.id} className="transition-colors hover:bg-(--cms-subtle)">
                                    <td data-label={tr('common:more.tc6f71d85')} className="px-3 py-3">
                                        <Link to={rolePath(`/leads/${lead.id}`)} className="font-bold text-(--cms-ink) hover:text-(--cms-accent-text)">{lead.name}</Link>
                                        {lead.company && <p className="text-xs font-medium text-(--cms-muted)">{lead.company}</p>}
                                    </td>
                                    <td data-label={tr('common:more.t77064d52')} className="whitespace-nowrap px-3 py-3 text-[12px]">{lead.phone ?? '—'}</td>
                                    <td data-label={tr('common:more.td219c681')} className="px-3 py-3 text-[12px]">{lead.location ?? '—'}</td>
                                    <td data-label={tr('common:more.tfc532d86')} className="px-3 py-3 text-[12px]">{lead.project_type ?? '—'}</td>
                                    <td data-label={tr('common:more.t7aeba4cd')} className="whitespace-nowrap px-3 py-3 text-end font-bold text-(--cms-ink)">{formatINR(lead.budget)}</td>
                                    <td data-label={tr('common:more.tca6d0e3a')} className="px-3 py-3">
                                        <select
                                            aria-label={tr('leads:LeadList.stageOf', { name: lead.name })}
                                            value={lead.stage}
                                            disabled={busyId === lead.id || !can('leads.edit')}
                                            onChange={(e) => onMove(lead, e.target.value)}
                                            className="cursor-pointer rounded-md border border-(--cms-line) bg-(--cms-subtle) px-2 py-1 text-xs font-semibold text-(--cms-ink-2) outline-none focus:border-primary"
                                        >
                                            {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{tv(stage.label)}</option>)}
                                        </select>
                                    </td>
                                    <td data-label={tr('common:more.t886cbff9')} className="px-3 py-3 text-[12px]">{tv(lead.priority)}</td>
                                    <td data-label={tr('common:more.t6da13add')} className="px-3 py-3 text-[12px]">{tv(lead.source)}</td>
                                    <td data-label={tr('common:more.t89ff3122')} className="px-3 py-3 text-[12px]">{lead.owner_name ? `${lead.owner_name}${lead.owner_deleted ? ' (deleted)' : ''}` : tr('common:shared.unassigned')}</td>
                                    <td data-label={tr('common:more.t41a18b5f')} className={`whitespace-nowrap px-3 py-3 text-[12px] ${FOLLOW_UP_TONE[info.status] ?? ''}`}>
                                        {lead.next_follow_up_at ? `${formatDate(lead.next_follow_up_at)}${info.status === 'inactive' ? '' : ` (${info.label})`}` : '—'}
                                    </td>
                                    <td data-label={tr('common:more.taccf40c8')} className="whitespace-nowrap px-3 py-3 text-[12px] text-(--cms-muted)">{formatDate(lead.created_at)}</td>
                                    <td data-label={tr('common:more.tc3cd636a')} className="whitespace-nowrap px-3 py-3 text-end text-xs font-semibold">
                                        <Link to={rolePath(`/leads/${lead.id}`)} className="text-(--cms-accent-text) hover:underline">{tr('common:shared.view')}</Link>
                                        {can('leads.edit') && <button type="button" onClick={() => onEdit(lead)} className="ms-3 text-(--cms-accent-text) hover:underline">{tr('common:shared.edit')}</button>}
                                        {can('leads.delete') && <button type="button" onClick={() => onDelete(lead)} className="ms-3 text-(--cms-danger) hover:underline">{tr('common:shared.delete')}</button>}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-xs font-medium text-(--cms-muted)">
                <span>{tr('leads:msg.leads', { count: pagination.total })} · {tr('common:msg.pageOf', { page: pagination.page, pages: pagination.pages })}</span>
                <div className="flex gap-2">
                    <Button text={tr('common:shared.previous')} variant="secondary" disabled={pagination.page <= 1} onClick={() => onPage(pagination.page - 1)} />
                    <Button text={tr('common:shared.next')} variant="secondary" disabled={pagination.page >= pagination.pages} onClick={() => onPage(pagination.page + 1)} />
                </div>
            </div>
        </div>
    );
};

export default LeadList;
