import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowRight, FiSearch } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { useRolePath } from '../roleContext';
import { useDebounced } from '../leads/leadHooks';
import { messageOf } from '../projects/projectHooks';
import { formatINR } from '../projects/projectFormat';
import { ErrorNotice } from '../projects/projectUi';
import { clientApi } from './clientApi';
import { PIPELINE_STAGES, pipelineStage } from './clientConstants';

const PAGE_SIZE = 20;
const dateText = (value) => (value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** Customer Pipeline: every lead at its current stage, read live from Lead Management's records (never copied into clients). */
const ClientPipelineCom = () => {
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const [searchText, setSearchText] = useState('');
    const search = useDebounced(searchText.trim(), 300);
    const [stage, setStage] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [tick, setTick] = useState(0);
    const reload = useCallback(() => setTick((t) => t + 1), []);

    useEffect(() => {
        const controller = new AbortController();
        clientApi.lifecycle({ search, stage, page, limit: PAGE_SIZE }, controller.signal).then(
            (result) => { setData(result); setError(''); setLoading(false); },
            (err) => { if (err.name === 'AbortError') return; setError(messageOf(err)); setLoading(false); },
        );
        return () => controller.abort();
    }, [search, stage, page, tick]);

    // Stages are changed in Lead Management; coming back to this browser tab refetches the saved stages.
    useEffect(() => {
        const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [reload]);

    const records = data?.records ?? [];
    const pagination = data?.pagination;
    const counts = data?.stage_counts;
    const filtered = Boolean(search || stage);

    return (
        <div className="flex flex-col gap-4">
            <div className="cms-panel flex flex-col gap-3 p-3">
                <Input className="min-w-0" icon={FiSearch} type="search" aria-label="Search customer pipeline" placeholder="Search name, company, phone, email or location" value={searchText} onChange={(e) => { setSearchText(e.target.value); setPage(1); }} />
                <div role="group" aria-label="Filter by lead stage" className="custom-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                    {[{ id: '', label: 'All stages', count: counts ? data.total_leads : null }, ...PIPELINE_STAGES.map((s) => ({ ...s, count: counts?.[s.id] ?? null }))].map((s) => (
                        <button key={s.id || 'all'} type="button" aria-pressed={stage === s.id} onClick={() => { setStage(s.id); setPage(1); }}
                            className={`flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${stage === s.id ? 'border-primary bg-primary text-(--cms-on-primary)' : 'border-(--cms-line) bg-(--cms-surface) text-(--cms-ink-2) hover:bg-(--cms-hover)'}`}>
                            {s.label}<span className={`tabular-nums ${stage === s.id ? 'text-(--cms-on-primary)/80' : 'text-(--cms-muted)'}`}>{s.count ?? '—'}</span>
                        </button>
                    ))}
                </div>
            </div>

            {error && <ErrorNotice message={error} onRetry={() => { setLoading(true); reload(); }} />}

            {!error && (
                <div className="cms-panel overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="cms-table-cards w-full min-w-[1080px] text-left text-sm">
                            <thead>
                                <tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)">
                                    <th className="px-4 py-3">Customer</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Location</th><th className="px-4 py-3 text-right">Est. Budget</th>
                                    <th className="px-4 py-3">Stage</th><th className="px-4 py-3">Source</th><th className="px-4 py-3">Classification</th><th className="px-4 py-3">Created</th>
                                    <th className="relative px-4 py-3 text-right"><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--cms-line)">
                                {records.map((r) => {
                                    const st = pipelineStage(r.stage);
                                    return (
                                        <tr key={r.lead_id} className="transition-colors duration-200 hover:bg-(--cms-subtle)">
                                            <td data-label="Customer" className="px-4 py-3">
                                                <button type="button" onClick={() => navigate(rolePath(`/leads/${r.lead_id}`))} className="block max-w-56 truncate text-left font-bold text-(--cms-ink) hover:text-(--cms-accent-text)" title={r.name}>{r.name}</button>
                                                <span className="block max-w-56 truncate text-xs font-medium text-(--cms-muted)">{r.company || '—'}</span>
                                            </td>
                                            <td data-label="Contact" className="px-4 py-3">
                                                <span className="block max-w-56 truncate text-[13px] font-medium text-(--cms-ink-2)">{r.email || '—'}</span>
                                                <span className="block text-xs font-medium text-(--cms-muted)">{r.phone || '—'}</span>
                                            </td>
                                            <td data-label="Location" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{r.location || '—'}{r.project_type && <span className="block text-xs text-(--cms-muted)">{r.project_type}</span>}</td>
                                            <td data-label="Est. Budget" className="px-4 py-3 text-right text-[13px] font-medium tabular-nums text-(--cms-ink-2)">{r.budget ? formatINR(r.budget) : '—'}</td>
                                            <td data-label="Stage" className="px-4 py-3">
                                                <span className="cms-badge" data-tone={st.tone}>{st.label}</span>
                                                {r.stage === 'lost' && r.lost_reason && <span className="mt-1 block max-w-40 truncate text-xs text-(--cms-muted)" title={r.lost_reason}>{r.lost_reason}</span>}
                                            </td>
                                            <td data-label="Source" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{r.source || '—'}{r.owner_name && <span className="block text-xs text-(--cms-muted)">Owner: {r.owner_name}</span>}</td>
                                            <td data-label="Classification" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">
                                                {r.is_converted ? <>Converted client<span className="block max-w-40 truncate text-xs text-(--cms-muted)">{r.client_name}{r.client_deleted ? ' (deleted)' : ''} · {dateText(r.converted_at)}</span></> : 'Prospect'}
                                            </td>
                                            <td data-label="Created" className="px-4 py-3 text-[13px] font-medium text-(--cms-ink-2)">{dateText(r.created_at)}</td>
                                            <td data-label="" className="px-4 py-3 text-right">
                                                <div className="flex justify-end gap-3">
                                                    <button type="button" onClick={() => navigate(rolePath(`/leads/${r.lead_id}`))} className="inline-flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">View lead <FiArrowRight size={12} /></button>
                                                    {r.client_id && !r.client_deleted && <button type="button" onClick={() => navigate(rolePath(`/clients/${r.client_id}`))} className="text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">View client</button>}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {loading && <p className="p-6 text-center text-[13px] font-medium text-(--cms-muted)" role="status">Loading pipeline…</p>}
                    {!loading && records.length === 0 && (
                        <p className="p-8 text-center text-[13px] font-medium text-(--cms-muted)">{filtered ? 'No customers match your search or stage filter.' : 'No leads yet. Add a lead or wait for a web enquiry to see it here.'}</p>
                    )}
                    {pagination && pagination.total > 0 && (
                        <div className="flex items-center justify-between gap-3 border-t border-(--cms-line) px-4 py-3 text-xs font-medium text-(--cms-muted)">
                            <span>{pagination.total} record{pagination.total === 1 ? '' : 's'} · page {pagination.page} of {pagination.pages}</span>
                            <div className="flex gap-2">
                                <Button text="Previous" variant="secondary" disabled={pagination.page <= 1} onClick={() => setPage(pagination.page - 1)} />
                                <Button text="Next" variant="secondary" disabled={pagination.page >= pagination.pages} onClick={() => setPage(pagination.page + 1)} />
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default ClientPipelineCom;
