import { useEffect, useState } from 'react';
import { FiMapPin } from 'react-icons/fi';
import Button from '../../common/Button';
import Input from '../../common/Input';
import { useDebounced } from '../../common/leads/leadHooks';
import { messageOf } from '../../common/projects/projectHooks';
import { Badge, Dialog, ErrorNotice, FilterSelect, FormError } from '../../common/projects/projectUi';
import { companyApi } from './companyApi';
import LocationFields from './LocationFields';
import { useUnsavedWarning } from './locationHooks';

const STATUS = { not_set: { label: 'Location not set', tone: 'neutral' }, configured: { label: 'Location configured', tone: 'success' }, disabled: { label: 'Location disabled', tone: 'warning' }, archived: { label: 'Project archived', tone: 'neutral' } };
const FILTERS = [{ value: '', label: 'All sites' }, { value: 'not_set', label: 'Location not set' }, { value: 'configured', label: 'Configured' }, { value: 'disabled', label: 'Disabled' }, { value: 'archived', label: 'Archived' }];
const PAGE = 15;

const toForm = (site, limits) => ({ latitude: site.latitude === null ? '' : String(site.latitude), longitude: site.longitude === null ? '' : String(site.longitude), radius_m: site.radius_m === null ? String(limits.radius_default_m) : String(site.radius_m), notes: site.notes ?? '' });

/** Dialog that configures one project's check-in location. */
const SiteDialog = ({ row, limits, onClose, onChanged }) => {
    const [site, setSite] = useState(null);
    const [values, setValues] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        companyApi.site(row.project_id, controller.signal).then((r) => { setSite(r.site); setValues(toForm(r.site, limits)); }, (err) => { if (err.name !== 'AbortError') setLoadError(messageOf(err)); });
        return () => controller.abort();
    }, [row.project_id, limits]);

    const baseline = site ? toForm(site, limits) : null;
    const dirty = Boolean(values && baseline && Object.keys(values).some((k) => values[k] !== baseline[k]));
    useUnsavedWarning(dirty);
    const readOnly = Boolean(site?.archived);

    const run = async (work, message) => {
        setBusy(true); setError(''); setDone('');
        try { const result = await work(); setSite(result.site); setValues(toForm(result.site, limits)); setDone(message); onChanged(); } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    const save = (event) => { event.preventDefault(); run(() => companyApi.saveSite(row.project_id, { latitude: values.latitude, longitude: values.longitude, radius_m: values.radius_m, notes: values.notes, updated_at: site.site_status === 'not_set' ? undefined : site.updated_at }), 'Site location saved.'); };
    const suggestPin = () => setValues((v) => ({ ...v, latitude: String(site.project_pin.latitude), longitude: String(site.project_pin.longitude) }));

    return (
        <Dialog id="site-location" title={`Check-in location: ${row.project_name}`} wide onClose={busy ? () => {} : onClose}
            footer={<Button text="Close" variant="secondary" onClick={onClose} disabled={busy} />}>
            {loadError ? <ErrorNotice message={loadError} /> : !values ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : (
                <form onSubmit={save} noValidate className="flex flex-col gap-4">
                    <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                        <div><dt className="text-xs text-(--cms-muted)">Project address</dt><dd className="m-0 font-medium">{site.address || 'Not recorded'}</dd></div>
                        <div><dt className="text-xs text-(--cms-muted)">Site engineer</dt><dd className="m-0 font-medium">{site.site_engineer || 'Not assigned'}</dd></div>
                        <div><dt className="text-xs text-(--cms-muted)">Project status</dt><dd className="m-0 font-medium">{site.project_status}</dd></div>
                        <div><dt className="text-xs text-(--cms-muted)">Check-in location</dt><dd className="m-0"><Badge tone={STATUS[site.site_status].tone}>{STATUS[site.site_status].label}</Badge></dd></div>
                    </dl>
                    <p className="text-xs text-(--cms-muted)">A text address is not a GPS location. The geofence below is separate from the project's own map pin and never changes it.</p>
                    {readOnly && <p role="status" className="text-[13px] font-medium text-(--cms-warning)">This project is archived. Its saved location is kept for history and cannot be changed.</p>}
                    {!readOnly && site.site_status === 'not_set' && site.project_pin && (
                        <div className="rounded-lg border border-(--cms-line) bg-(--cms-subtle) p-3 text-[13px]">
                            <p>The project has a map pin ({site.project_pin.latitude}, {site.project_pin.longitude}). You can start from it; you still review and save.</p>
                            <div className="mt-2"><button type="button" className="cms-button" data-variant="secondary" onClick={suggestPin}>Use the project's map pin</button></div>
                        </div>
                    )}
                    <LocationFields values={values} limits={limits} disabled={readOnly} onChange={(patch) => setValues((v) => ({ ...v, ...patch }))} />
                    <Input label="Notes (optional)" value={values.notes} disabled={readOnly} maxLength={500} onChange={(e) => setValues({ ...values, notes: e.target.value })} />
                    <FormError message={error} />
                    {done && <p role="status" className="text-[13px] font-medium text-(--cms-success)">{done}</p>}
                    {!readOnly && (
                        <div className="flex flex-wrap items-center gap-3">
                            <Button text={busy ? 'Saving…' : 'Save site location'} variant="primary" type="submit" disabled={busy || !dirty} />
                            {site.site_status === 'configured' && <Button text="Disable location restriction" variant="secondary" disabled={busy || dirty} onClick={() => run(() => companyApi.setSiteStatus(row.project_id, { enabled: false }), 'Location restriction disabled. The saved location is kept.')} />}
                            {site.site_status === 'disabled' && <Button text="Enable location restriction" variant="secondary" disabled={busy || dirty} onClick={() => run(() => companyApi.setSiteStatus(row.project_id, { enabled: true }), 'Location restriction enabled.')} />}
                            {site.site_status !== 'not_set' && <Button text="Clear location" variant="secondary" disabled={busy || dirty} onClick={() => run(() => companyApi.clearSite(row.project_id), 'Location cleared.')} />}
                            {dirty && <span className="text-xs font-medium text-(--cms-warning)">Unsaved changes</span>}
                        </div>
                    )}
                </form>
            )}
        </Dialog>
    );
};

const ProjectSitesPanel = () => {
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const [tick, setTick] = useState(0);
    const [state, setState] = useState({ data: null, error: '', loading: true });
    const [open, setOpen] = useState(null);
    const q = useDebounced(search.trim(), 300);

    useEffect(() => {
        const controller = new AbortController();
        companyApi.sites({ search: q, status, page, limit: PAGE }, controller.signal).then((data) => setState({ data, error: '', loading: false }), (err) => { if (err.name !== 'AbortError') setState((s) => ({ ...s, error: messageOf(err), loading: false })); });
        return () => controller.abort();
    }, [q, status, page, tick]);

    const data = state.data;
    const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
    return (
        <div className="cms-panel p-4">
            <div className="mb-3">
                <h2 className="flex items-center gap-2 text-[16px] font-bold text-(--cms-ink)"><FiMapPin aria-hidden="true" className="text-(--cms-muted)" />Project sites for check-in</h2>
                <p className="mt-1 max-w-2xl text-xs font-medium text-(--cms-muted)">An assigned site engineer can be checked in at their project's site once staff check-in exists. Only configured sites with the restriction on are used. A site that is not configured is never treated as verified.</p>
            </div>
            {data && <p className="mb-3 text-xs text-(--cms-muted)">{data.counts.projects} projects · {data.counts.configured} configured · {data.counts.disabled} disabled · {data.counts.not_set} not set</p>}
            <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_14rem]">
                <Input label="Search projects" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Project name or address" />
                <div className="flex flex-col gap-1.5"><span className="text-xs font-semibold text-(--cms-ink-2)">Status</span><FilterSelect ariaLabel="Filter by location status" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={FILTERS} /></div>
            </div>
            {state.error && !data ? <ErrorNotice message={state.error} onRetry={() => setTick((t) => t + 1)} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : data.sites.length === 0 ? (
                <p className="rounded-lg border border-dashed border-(--cms-line) px-4 py-8 text-center text-sm text-(--cms-muted)">{search || status ? 'No project matches these filters.' : 'There are no projects yet. Projects appear here as soon as they are created.'}</p>
            ) : (
                <ul className="m-0 grid grid-cols-[minmax(0,1fr)] list-none gap-2 p-0">
                    {data.sites.map((s) => (
                        <li key={s.project_id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-(--cms-line) p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <p className="truncate font-semibold text-(--cms-ink)">{s.project_name}</p>
                                <p className="truncate text-xs text-(--cms-muted)">{s.address || 'No address recorded'} · {s.site_engineer ? `Engineer: ${s.site_engineer}` : 'No engineer assigned'} · {s.project_status}</p>
                                <p className="mt-1 text-xs text-(--cms-muted)">{s.latitude !== null ? <span className="tabular-nums">{s.latitude}, {s.longitude} · radius {s.radius_m} m</span> : 'No GPS location saved'}</p>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Badge tone={STATUS[s.site_status].tone}>{STATUS[s.site_status].label}</Badge>
                                <Button text={s.archived ? 'View location' : s.site_status === 'not_set' ? 'Configure location' : 'Edit location'} variant="secondary" onClick={() => setOpen(s)} />
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {data && data.total > data.limit && (
                <div className="mt-3 flex items-center justify-between text-sm">
                    <span className="text-(--cms-muted)">Page {data.page} of {pages}</span>
                    <div className="flex gap-2"><Button text="Previous" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} /><Button text="Next" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)} /></div>
                </div>
            )}
            {open && data && <SiteDialog row={open} limits={data.limits} onClose={() => setOpen(null)} onChanged={() => setTick((t) => t + 1)} />}
        </div>
    );
};

export default ProjectSitesPanel;
