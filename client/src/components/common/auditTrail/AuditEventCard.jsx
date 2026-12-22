import { useState } from 'react';
import { FiChevronDown, FiChevronUp, FiClock, FiInfo } from 'react-icons/fi';
import { actorLabel, formatFull, formatTime, roleLabel, showValue } from './auditFormat';

const TONE = { created: 'bg-emerald-500/15 text-emerald-600', deleted: 'bg-rose-500/15 text-rose-600', archived: 'bg-rose-500/15 text-rose-600', access_denied: 'bg-rose-500/15 text-rose-600', login_failed: 'bg-amber-500/15 text-amber-600' };

const AuditEventCard = ({ event, onHistory }) => {
    const [open, setOpen] = useState(false);
    const [info, setInfo] = useState(false);
    const changes = event.changes ?? [];
    const tone = TONE[event.action_type] ?? 'bg-primary/10 text-primary';
    const panelId = `audit-event-${event.id}`;

    return (
        <li className="cms-surface rounded-lg border border-(--cms-line) p-3 shadow-sm" data-testid="audit-event">
            <div className="flex items-start gap-3">
                <span className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold uppercase ${tone}`} aria-hidden="true">{event.action_label?.[0] ?? '?'}</span>
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-(--cms-ink)">
                        {actorLabel(event)}
                        {event.actor_role && <span className="ml-2 rounded-full bg-(--cms-subtle) px-2 py-0.5 text-[11px] font-medium text-(--cms-ink-2)">{roleLabel(event.actor_role)}</span>}
                    </p>
                    <p className="mt-0.5 break-words text-[13px] text-(--cms-ink-2)">{event.summary}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--cms-muted)">
                        <span>{event.module_label}</span>
                        <span>{event.entity_label_type}{event.entity_label ? `: ${event.entity_label}` : ''}</span>
                        {event.project_name && <span>Project: {event.project_name}</span>}
                        <span className="inline-flex items-center gap-1" title={formatFull(event.created_at)}><FiClock size={12} aria-hidden="true" />{formatTime(event.created_at)}</span>
                    </p>
                    {changes.length > 0 && <p className="mt-1 text-xs font-medium text-(--cms-ink-2)">{changes.length} field{changes.length === 1 ? '' : 's'} changed: {changes.slice(0, 3).map((c) => c.label).join(', ')}{changes.length > 3 ? '…' : ''}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <button type="button" className="rounded p-1.5 text-(--cms-muted) hover:bg-(--cms-subtle)" aria-label="Where this event came from" aria-expanded={info} onClick={() => setInfo((v) => !v)}><FiInfo size={15} /></button>
                    <button type="button" className="rounded p-1.5 text-(--cms-muted) hover:bg-(--cms-subtle)" aria-label={open ? 'Hide details' : 'Show details'} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}>{open ? <FiChevronUp size={16} /> : <FiChevronDown size={16} />}</button>
                </div>
            </div>
            {info && (
                <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 rounded-md bg-(--cms-subtle) p-3 text-xs text-(--cms-ink-2) sm:grid-cols-2" data-testid="audit-origin">
                    <div><dt className="inline font-semibold">Event ID: </dt><dd className="inline">{event.id}</dd></div>
                    <div><dt className="inline font-semibold">Source: </dt><dd className="inline">{event.source}</dd></div>
                    <div><dt className="inline font-semibold">Recorded: </dt><dd className="inline">{formatFull(event.created_at)}</dd></div>
                    <div><dt className="inline font-semibold">Request: </dt><dd className="inline break-all">{showValue(event.request_id)}</dd></div>
                    <div><dt className="inline font-semibold">Network address: </dt><dd className="inline">{showValue(event.ip)}</dd></div>
                </dl>
            )}
            {open && (
                <div id={panelId} className="mt-3" data-testid="audit-details">
                    {changes.length === 0 ? (
                        <p className="text-xs text-(--cms-muted)">No field-level changes were recorded for this event.</p>
                    ) : (
                        <div className="overflow-x-auto rounded-md border border-(--cms-line)">
                            <table className="w-full min-w-[420px] text-left text-xs">
                                <thead className="bg-(--cms-subtle) text-(--cms-ink-2)"><tr><th scope="col" className="px-3 py-2 font-semibold">What changed</th><th scope="col" className="px-3 py-2 font-semibold">Before</th><th scope="col" className="px-3 py-2 font-semibold">After</th></tr></thead>
                                <tbody>
                                    {changes.map((c) => (
                                        <tr key={c.field} className="border-t border-(--cms-line) align-top">
                                            <th scope="row" className="px-3 py-2 font-medium text-(--cms-ink)">{c.label}</th>
                                            <td className="break-words px-3 py-2 text-rose-600">{showValue(c.previous)}</td>
                                            <td className="break-words px-3 py-2 text-emerald-600">{showValue(c.updated)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {event.entity_id && event.entity_type && event.entity_type !== 'audit_export' && (
                        <button type="button" className="mt-3 text-xs font-semibold text-primary hover:underline" onClick={() => onHistory(event)}>See every change to this record</button>
                    )}
                </div>
            )}
        </li>
    );
};

export default AuditEventCard;
