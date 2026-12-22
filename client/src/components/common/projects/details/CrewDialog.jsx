import { useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import Input from '../../Input';
import Button from '../../Button';
import { projectApi } from '../projectApi';
import { messageOf, useResource, useSubmit } from '../projectHooks';
import { Dialog, FormError } from '../projectUi';

/** Crew of one phase, built only from this project's real labour records. */
export const CrewDialog = ({ projectId, phase, canEdit, onClose, onChanged, notify }) => {
    const [tick, setTick] = useState(0);
    const [picked, setPicked] = useState(() => new Set());
    const [removeError, setRemoveError] = useState('');
    const [find, setFind] = useState('');
    const { data, error, loading } = useResource((signal) => projectApi.phaseCrew(projectId, phase.id, signal), [projectId, phase.id, tick]);
    const { busy, error: saveError, run } = useSubmit(() => {});
    const toggle = (id) => setPicked((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    const assign = () => run(async () => { await projectApi.assignCrew(projectId, phase.id, [...picked]); notify('Crew updated'); onChanged(); onClose(); });
    const remove = async (workerId) => {
        setRemoveError('');
        try { await projectApi.removeCrew(projectId, phase.id, workerId); notify('Crew member removed'); setPicked(new Set()); setTick((t) => t + 1); onChanged(); } catch (e) { setRemoveError(messageOf(e)); }
    };
    return (
        <Dialog id="crew-title" title={`Crew · ${phase.name}`} onClose={onClose} footer={canEdit && data?.available.length ? (
            <>
                <Button text="Close" variant="secondary" onClick={onClose} />
                <Button text={busy ? 'Assigning…' : `Assign ${picked.size || ''}`.trim()} variant="primary" onClick={assign} disabled={busy || picked.size === 0} />
            </>
        ) : <Button text="Close" variant="secondary" onClick={onClose} />}>
            {error ? <p className="text-(--cms-danger)">{error}</p> : loading || !data ? <p role="status" className="text-(--cms-muted)">Loading…</p> : (
                <>
                    <h3 className="text-xs font-semibold text-(--cms-muted)">Assigned · {data.crew.length}</h3>
                    {data.crew.length === 0 ? <p className="text-(--cms-muted)">No crew assigned to this phase.</p> : (
                        <ul className="flex flex-col gap-1.5">
                            {data.crew.map((c) => (
                                <li key={c.assignment_id} className="flex items-center justify-between gap-2 rounded-lg border border-(--cms-line) px-3 py-2">
                                    <span className="min-w-0"><span className="block truncate font-medium text-(--cms-ink)" title={c.name}>{c.name}</span><span className="text-xs text-(--cms-muted)">{c.category_name ?? 'No category'}</span></span>
                                    {canEdit && <button type="button" onClick={() => remove(c.worker_id)} aria-label={`Remove ${c.name}`} className="text-xs font-semibold text-(--cms-danger) hover:underline">Remove</button>}
                                </li>
                            ))}
                        </ul>
                    )}
                    <FormError message={removeError} />
                    {canEdit && (
                        <>
                            <h3 className="mt-2 text-xs font-semibold text-(--cms-muted)">Add from project labour</h3>
                            {data.available.length === 0 ? <p className="text-(--cms-muted)">No other active labour in this project. Add labour from the Employees tab.</p> : (
                                <>
                                <Input aria-label="Search workers" placeholder="Search workers..." icon={FiSearch} value={find} onChange={(e) => setFind(e.target.value)} maxLength={60} />
                                <ul className="flex flex-col gap-1.5">
                                    {data.available.filter((a) => !find.trim() || `${a.name} ${a.category_name ?? ''}`.toLowerCase().includes(find.trim().toLowerCase())).map((a) => (
                                        <li key={a.assignment_id}>
                                            <label className="flex items-center gap-2 rounded-lg border border-(--cms-line) px-3 py-2"><input type="checkbox" checked={picked.has(a.worker_id)} onChange={() => toggle(a.worker_id)} /><span className="font-medium text-(--cms-ink)">{a.name}</span><span className="text-xs text-(--cms-muted)">{a.category_name ?? ''}</span></label>
                                        </li>
                                    ))}
                                </ul>
                                </>
                            )}
                            <FormError message={saveError} />
                        </>
                    )}
                </>
            )}
        </Dialog>
    );
};
