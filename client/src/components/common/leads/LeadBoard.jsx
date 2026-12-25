import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiClock } from 'react-icons/fi';
import { useRolePath } from '../roleContext';
import { STAGES } from './leadConstants';
import { followUpInfo, formatINRCompact } from './leadFormat';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const FOLLOW_UP_TONE = { overdue: 'text-(--cms-danger)', due_today: 'text-(--cms-warning)' };

const LeadCard = ({ lead, busy, onMove, onDragStart }) => {
    useLanguage();
    const { can } = usePermissions();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const info = followUpInfo(lead);
    const open = () => navigate(rolePath(`/leads/${lead.id}`));
    const detail = [lead.project_type, lead.company || lead.location].filter(Boolean).join(' • ');

    return (
        <div
            draggable={!busy && can('leads.edit')}
            onDragStart={(e) => onDragStart(e, lead)}
            onDragEnd={(e) => { e.currentTarget.style.opacity = '1'; }}
            onClick={open}
            className={`cms-panel group cursor-pointer p-3 transition-all hover:border-primary/40 ${busy ? 'opacity-60' : 'cursor-grab active:cursor-grabbing'}`}
            aria-busy={busy || undefined}
        >
            <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-(--cms-ink)">
                        <Link to={rolePath(`/leads/${lead.id}`)} onClick={(e) => e.stopPropagation()} className="hover:text-(--cms-accent-text)">{lead.name}</Link>
                    </h3>
                    {detail && <p className="mt-0.5 truncate text-xs font-medium text-(--cms-muted)">{detail}</p>}
                </div>
                {lead.priority === 'High' && <span className="shrink-0 rounded bg-(--cms-danger-bg) px-1.5 py-0.5 text-[11px] font-semibold text-(--cms-danger)">{tr('leads:LeadBoard.high')}</span>}
            </div>
            <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold tracking-tight text-(--cms-ink-2)">{formatINRCompact(lead.budget)}</span>
                {info.status !== 'none' && info.status !== 'inactive' && (
                    <span className={`flex items-center gap-1 text-xs font-bold ${FOLLOW_UP_TONE[info.status] ?? 'text-(--cms-muted)'}`}><FiClock size={10} /> {tv(info.label)}</span>
                )}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-(--cms-line) pt-2">
                <span className="truncate text-xs font-medium text-(--cms-muted)">{tv(lead.source)}</span>
                <span className="truncate text-xs font-medium text-(--cms-muted)">{lead.owner_name ? `${lead.owner_name}${lead.owner_deleted ? ' (deleted)' : ''}` : tr('common:shared.unassigned')}</span>
            </div>
            <label className="mt-2 block" onClick={(e) => e.stopPropagation()}>
                <span className="sr-only">{tr('leads:LeadBoard.moveToStage', { name: lead.name })}</span>
                <select
                    value={lead.stage}
                    disabled={busy || !can('leads.edit')}
                    onChange={(e) => onMove(lead, e.target.value)}
                    className="w-full cursor-pointer rounded-md border border-(--cms-line) bg-(--cms-subtle) px-2 py-1 text-[11px] font-semibold text-(--cms-ink-2) outline-none focus:border-primary"
                >
                    {STAGES.map((stage) => <option key={stage.id} value={stage.id}>{tv(stage.label)}</option>)}
                </select>
            </label>
        </div>
    );
};

// Kanban board over the same records as the list and overview. Drag and drop, or the "Move to" select on each card
// (touch screens), both end up in onMove(), which saves through the shared stage flow.
const LeadBoard = ({ leads, stageTotals, busyId, onMove, loading }) => {
    useLanguage();
    const [dragOver, setDragOver] = useState(null);

    const handleDragStart = (e, lead) => {
        e.dataTransfer.setData('text/plain', String(lead.id));
        e.dataTransfer.effectAllowed = 'move';
        const node = e.currentTarget;
        setTimeout(() => { node.style.opacity = '0.5'; }, 0);
    };

    const handleDrop = (e, stage) => {
        e.preventDefault();
        setDragOver(null);
        const lead = leads.find((item) => String(item.id) === e.dataTransfer.getData('text/plain'));
        if (lead && lead.stage !== stage) onMove(lead, stage);
    };

    return (
        <div className="relative w-full overflow-x-auto pb-3" aria-busy={loading || undefined}>
            <div className="flex min-w-max items-start gap-3">
                {STAGES.map((stage) => {
                    const cards = leads.filter((lead) => lead.stage === stage.id);
                    const totals = stageTotals[stage.id] ?? { count: cards.length, budget: 0 };
                    return (
                        <section
                            key={stage.id}
                            aria-label={tr('leads:LeadBoard.column', { label: stage.label })}
                            onDragOver={(e) => { e.preventDefault(); setDragOver(stage.id); }}
                            onDragLeave={() => setDragOver((current) => (current === stage.id ? null : current))}
                            onDrop={(e) => handleDrop(e, stage.id)}
                            className={`cms-board-column flex w-[252px] shrink-0 flex-col gap-2 rounded-lg ${dragOver === stage.id ? 'ring-2 ring-primary/40' : ''}`}
                        >
                            <div className="flex items-center justify-between pb-1">
                                <h3 className="flex items-center gap-2 text-(--cms-ink-2)">
                                    <span className={`h-2 w-2 rounded-full ${stage.dot}`} />
                                    {tv(stage.label)} <span className="cms-board-count ms-1 text-(--cms-muted)">{totals.count}</span>
                                </h3>
                                {totals.budget > 0 && <span className="text-[11px] font-semibold text-(--cms-muted)">{formatINRCompact(totals.budget)}</span>}
                            </div>
                            <div className="flex flex-col gap-2">
                                {cards.length > 0 ? cards.map((lead) => (
                                    <LeadCard key={lead.id} lead={lead} busy={busyId === lead.id} onMove={onMove} onDragStart={handleDragStart} />
                                )) : (
                                    <div className="flex h-24 items-center justify-center rounded-lg border-2 border-dashed border-(--cms-line) bg-(--cms-subtle) text-xs font-semibold text-(--cms-muted)">{tr('leads:LeadBoard.dropHere')}</div>
                                )}
                            </div>
                        </section>
                    );
                })}
            </div>
        </div>
    );
};

export default LeadBoard;
