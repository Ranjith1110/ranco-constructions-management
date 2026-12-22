import { useState } from 'react';
import { FiMapPin } from 'react-icons/fi';
import Button from '../../common/Button';
import Input from '../../common/Input';
import { messageOf, useResource } from '../../common/projects/projectHooks';
import { ConfirmDialog, ErrorNotice, FormError } from '../../common/projects/projectUi';
import { formatDateTime } from '../../common/projects/projectFormat';
import { companyApi } from './companyApi';
import LocationFields from './LocationFields';
import { useUnsavedWarning } from './locationHooks';

const toForm = (office) => ({ name: office.name ?? '', latitude: office.latitude === null ? '' : String(office.latitude), longitude: office.longitude === null ? '' : String(office.longitude), radius_m: office.radius_m === null ? '' : String(office.radius_m) });

const Form = ({ initial, limits, onSaved }) => {
    const [office, setOffice] = useState(initial);
    const [values, setValues] = useState(() => ({ ...toForm(initial), radius_m: initial.radius_m === null ? String(limits.radius_default_m) : String(initial.radius_m) }));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState('');
    const [confirm, setConfirm] = useState(null);
    const baseline = { ...toForm(office), radius_m: office.radius_m === null ? String(limits.radius_default_m) : String(office.radius_m) };
    const dirty = Object.keys(values).some((key) => values[key] !== baseline[key]);
    useUnsavedWarning(dirty);

    const apply = (result) => { setOffice(result.office); onSaved(result.office); };
    const save = async (event) => {
        event.preventDefault();
        setBusy(true); setError(''); setDone('');
        try {
            const result = await companyApi.saveOffice({ name: values.name, latitude: values.latitude, longitude: values.longitude, radius_m: values.radius_m, updated_at: office.updated_at });
            apply(result); setValues({ ...toForm(result.office) }); setDone('Office location saved.');
        } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    const toggle = async (enabled) => {
        setBusy(true); setError(''); setDone('');
        try { apply(await companyApi.setOfficeStatus({ enabled, updated_at: office.updated_at })); setConfirm(null); setDone(enabled ? 'Location restriction is on.' : 'Location restriction is off. The saved location is kept.'); } catch (err) { setError(messageOf(err)); setConfirm(null); }
        setBusy(false);
    };

    return (
        <form onSubmit={save} noValidate className="flex flex-col gap-4" aria-labelledby="office-title">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <h2 id="office-title" className="flex items-center gap-2 text-[16px] font-bold text-(--cms-ink)"><FiMapPin aria-hidden="true" className="text-(--cms-muted)" />Office location for check-in</h2>
                    <p className="mt-1 max-w-2xl text-xs font-medium leading-relaxed text-(--cms-muted)">When restriction is on, staff attendance accepts a check-in only within the allowed radius of this point (or of an assigned project site). Staff check-in itself is not part of the application yet, so this setting is saved but does not restrict anyone today. Construction labour attendance is separate and is never affected.</p>
                </div>
                <span className="cms-badge shrink-0" data-tone={office.restriction_enabled ? 'success' : 'neutral'} role="status">{office.restriction_enabled ? 'Location restriction ON' : 'Location restriction OFF'}</span>
            </div>
            <Input label="Office name" value={values.name} maxLength={150} onChange={(e) => setValues({ ...values, name: e.target.value })} />
            <LocationFields values={values} limits={limits} onChange={(patch) => setValues((v) => ({ ...v, ...patch }))} />
            <FormError message={error} />
            {done && <p role="status" className="text-[13px] font-medium text-(--cms-success)">{done}</p>}
            <div className="flex flex-wrap items-center gap-3">
                <Button text={busy ? 'Saving…' : 'Save location'} variant="primary" type="submit" disabled={busy || !dirty} />
                {office.configured && !office.restriction_enabled && <Button text="Turn location restriction on" variant="secondary" onClick={() => setConfirm(true)} disabled={busy || dirty} />}
                {office.restriction_enabled && <Button text="Turn off location restriction" variant="secondary" onClick={() => setConfirm(false)} disabled={busy || dirty} />}
                {dirty && <span className="text-xs font-medium text-(--cms-warning)">Unsaved changes{office.configured ? ' - save before changing the restriction' : ''}</span>}
            </div>
            {office.updated_at && <p className="text-xs text-(--cms-muted)">Last updated {formatDateTime(office.updated_at)}{office.updated_by ? ` by ${office.updated_by}` : ''}.</p>}
            {confirm !== null && (
                <ConfirmDialog id="office-restriction" title={confirm ? 'Turn location restriction on?' : 'Turn off location restriction?'} confirmText={confirm ? 'Turn on' : 'Turn off'} busy={busy} onConfirm={() => toggle(confirm)} onCancel={() => setConfirm(null)}>
                    {confirm ? 'Once staff check-in is available, staff must be within the allowed radius of the office or an assigned site.' : 'Staff will no longer be checked against the office location. The saved coordinates and radius are kept, and no attendance record is deleted.'}
                </ConfirmDialog>
            )}
        </form>
    );
};

const OfficeLocationPanel = () => {
    const { data, error, reload } = useResource((signal) => companyApi.office(signal), []);
    return (
        <div className="cms-panel p-4">
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">Loading…</p> : <Form initial={data.office} limits={data.limits} onSaved={() => {}} />}
        </div>
    );
};

export default OfficeLocationPanel;
