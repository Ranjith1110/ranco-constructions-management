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
import { tr, useLanguage } from '../../../i18n';

const toForm = (office) => ({ name: office.name ?? '', latitude: office.latitude === null ? '' : String(office.latitude), longitude: office.longitude === null ? '' : String(office.longitude), radius_m: office.radius_m === null ? '' : String(office.radius_m) });

const Form = ({ initial, limits, onSaved }) => {
    useLanguage();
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
            apply(result); setValues({ ...toForm(result.office) }); setDone(tr('settings:OfficeLocationPanel.officeLocationSaved'));
        } catch (err) { setError(messageOf(err)); }
        setBusy(false);
    };
    const toggle = async (enabled) => {
        setBusy(true); setError(''); setDone('');
        try { apply(await companyApi.setOfficeStatus({ enabled, updated_at: office.updated_at })); setConfirm(null); setDone(enabled ? tr('settings:OfficeLocationPanel.locationRestrictionIsOn') : tr('settings:OfficeLocationPanel.locationRestrictionIsOffThe')); } catch (err) { setError(messageOf(err)); setConfirm(null); }
        setBusy(false);
    };

    return (
        <form onSubmit={save} noValidate className="flex flex-col gap-4" aria-labelledby="office-title">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <h2 id="office-title" className="flex items-center gap-2 text-[16px] font-bold text-(--cms-ink)"><FiMapPin aria-hidden="true" className="text-(--cms-muted)" />{tr('settings:OfficeLocationPanel.officeLocationForCheckIn')}</h2>
                    <p className="mt-1 max-w-2xl text-xs font-medium leading-relaxed text-(--cms-muted)">{tr('settings:OfficeLocationPanel.whenRestrictionIsOnStaff')}</p>
                </div>
                <span className="cms-badge shrink-0" data-tone={office.restriction_enabled ? 'success' : 'neutral'} role="status">{office.restriction_enabled ? tr('settings:OfficeLocationPanel.locationRestrictionOn') : tr('settings:OfficeLocationPanel.locationRestrictionOff')}</span>
            </div>
            <Input label={tr('settings:OfficeLocationPanel.officeName')} value={values.name} maxLength={150} onChange={(e) => setValues({ ...values, name: e.target.value })} />
            <LocationFields values={values} limits={limits} onChange={(patch) => setValues((v) => ({ ...v, ...patch }))} />
            <FormError message={error} />
            {done && <p role="status" className="text-[13px] font-medium text-(--cms-success)">{done}</p>}
            <div className="flex flex-wrap items-center gap-3">
                <Button text={busy ? tr('common:shared.saving') : tr('settings:OfficeLocationPanel.saveLocation')} variant="primary" type="submit" disabled={busy || !dirty} />
                {office.configured && !office.restriction_enabled && <Button text={tr('settings:OfficeLocationPanel.turnLocationRestrictionOn')} variant="secondary" onClick={() => setConfirm(true)} disabled={busy || dirty} />}
                {office.restriction_enabled && <Button text={tr('settings:OfficeLocationPanel.turnOffLocationRestriction')} variant="secondary" onClick={() => setConfirm(false)} disabled={busy || dirty} />}
                {dirty && <span className="text-xs font-medium text-(--cms-warning)">{tr('common:shared.unsavedChanges')}{office.configured ? ` - ${tr('settings:msg.saveBeforeRestriction')}` : ''}</span>}
            </div>
            {office.updated_at && <p className="text-xs text-(--cms-muted)">{office.updated_by ? tr('settings:msg.lastUpdatedBy', { when: formatDateTime(office.updated_at), name: office.updated_by }) : tr('settings:msg.lastUpdated', { when: formatDateTime(office.updated_at) })}</p>}
            {confirm !== null && (
                <ConfirmDialog id="office-restriction" title={confirm ? tr('settings:OfficeLocationPanel.turnLocationRestrictionOn2') : tr('settings:OfficeLocationPanel.turnOffLocationRestriction2')} confirmText={confirm ? tr('common:more.t26563efc') : tr('common:more.t8807c2b3')} busy={busy} onConfirm={() => toggle(confirm)} onCancel={() => setConfirm(null)}>
                    {confirm ? tr('settings:OfficeLocationPanel.onceStaffCheckInIs') : tr('settings:OfficeLocationPanel.staffWillNoLongerBe')}
                </ConfirmDialog>
            )}
        </form>
    );
};

const OfficeLocationPanel = () => {
    useLanguage();
    const { data, error, reload } = useResource((signal) => companyApi.office(signal), []);
    return (
        <div className="cms-panel p-4">
            {error && !data ? <ErrorNotice message={error} onRetry={reload} /> : !data ? <p role="status" className="text-[13px] text-(--cms-muted)">{tr('common:shared.loading')}</p> : <Form initial={data.office} limits={data.limits} onSaved={() => {}} />}
        </div>
    );
};

export default OfficeLocationPanel;
