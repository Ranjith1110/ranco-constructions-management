import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiCrosshair, FiX } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { useRole, useRolePath } from '../roleContext';
import { PROJECT_STATUSES } from './projectConstants';
import { toFormValues, validateProject } from './projectFormModel';
import { textareaClasses } from './projectStyles';
import { SelectField } from './projectUi';
import { tr, useLanguage } from '../../../i18n';

const ProjectForm = ({ initial, options, submitText, busy, error, onSubmit, onCancel }) => {
    useLanguage();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { capabilities } = useRole();
    const [values, setValues] = useState(() => toFormValues(initial));
    const [errors, setErrors] = useState({});
    const [geoMessage, setGeoMessage] = useState('');
    const set = (patch) => setValues((current) => ({ ...current, ...patch }));

    const detect = () => {
        setGeoMessage('');
        if (!navigator.geolocation) {
            setGeoMessage(tr('projects:ProjectForm.thisBrowserCannotDetectYour'));
            return;
        }
        setGeoMessage('Detecting…');
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                set({ latitude: Math.round(coords.latitude * 1e6) / 1e6, longitude: Math.round(coords.longitude * 1e6) / 1e6 });
                setGeoMessage(tr('projects:ProjectForm.locationDetected'));
            },
            () => setGeoMessage(tr('projects:ProjectForm.couldNotDetectYourLocation')),
            { enableHighAccuracy: false, timeout: 10000 },
        );
    };

    const submit = (event) => {
        event.preventDefault();
        const result = validateProject(values);
        setErrors(result.errors);
        if (Object.keys(result.errors).length === 0) onSubmit(result.body);
    };

    const clients = options.clients.map((c) => ({ value: String(c.id), label: c.company ? `${c.name} · ${c.company}` : c.name }));
    const engineers = options.engineers.map((e) => ({ value: String(e.id), label: e.name }));
    // An engineer who is no longer active stays visible on an existing project so editing does not silently unassign them.
    if (initial?.site_engineer_id && !engineers.some((e) => e.value === String(initial.site_engineer_id))) engineers.unshift({ value: String(initial.site_engineer_id), label: `${initial.site_engineer_name ?? 'Engineer'} (inactive)` });
    const hasCoords = values.latitude !== '' && values.longitude !== '';

    return (
        <form onSubmit={submit} noValidate className="cms-form-panel cms-panel flex flex-col gap-4 p-4 sm:p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label={tr('common:shared.projectName')} required name="name" placeholder={tr('projects:ProjectForm.eGVillaConstruction')} value={values.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
                <div className="flex flex-col gap-1.5">
                    <SelectField label={tr('common:shared.client')} required name="client_id" value={values.client_id} onChange={(client_id) => set({ client_id })} options={clients} placeholder={tr('projects:ProjectForm.selectClient')} error={errors.client_id} />
                    {clients.length === 0 && (
                        <p className="text-[12.5px] font-medium text-(--cms-muted)" role="status">
                            {tr('projects:ProjectForm.noClientsAvailableAddA')}
                            {capabilities.addClient && <button type="button" onClick={() => navigate(rolePath('/clients/add'))} className="ms-2 font-semibold text-(--cms-accent-text) underline">{tr('projects:ProjectForm.addClient')}</button>}
                        </p>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SelectField label={tr('common:shared.siteEngineer')} name="site_engineer_id" value={values.site_engineer_id} onChange={(site_engineer_id) => set({ site_engineer_id })} options={engineers} placeholder={tr('common:shared.unassigned')} />
                <div className="flex flex-col gap-1.5">
                    <div className="flex items-end gap-2">
                        <Input className="min-w-0 flex-1" label={tr('common:shared.location')} name="location" placeholder={tr('projects:ProjectForm.siteAddressOrArea')} value={values.location} maxLength={255} onChange={(e) => set({ location: e.target.value })} />
                        <Button text={tr('projects:ProjectForm.detect')} variant="secondary" icon={FiCrosshair} onClick={detect} />
                    </div>
                    {(hasCoords || geoMessage) && (
                        <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-(--cms-muted)" role="status">
                            {hasCoords && <span>{tr('projects:ProjectForm.coordinates', { latitude: values.latitude, longitude: values.longitude })}</span>}
                            {hasCoords && <button type="button" onClick={() => set({ latitude: '', longitude: '' })} className="inline-flex items-center gap-1 font-semibold text-(--cms-accent-text)"><FiX size={12} /> {tr('projects:ProjectForm.clear')}</button>}
                            {geoMessage && <span>{geoMessage}</span>}
                        </p>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Input label={tr('projects:ProjectForm.budget')} name="budget" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" value={values.budget} onChange={(e) => set({ budget: e.target.value })} error={errors.budget} />
                <Input label={tr('common:shared.plannedStart')} name="planned_start" type="date" value={values.planned_start} onChange={(e) => set({ planned_start: e.target.value })} />
                <Input label={tr('common:shared.plannedEnd')} name="planned_end" type="date" value={values.planned_end} min={values.planned_start || undefined} onChange={(e) => set({ planned_end: e.target.value })} error={errors.planned_end} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SelectField label={tr('common:shared.status')} name="status" value={values.status} onChange={(status) => set({ status })} options={PROJECT_STATUSES.map((s) => ({ value: s, label: s }))} />
            </div>

            <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                {tr('common:shared.description')}
                <textarea name="description" rows="3" maxLength={5000} value={values.description} onChange={(e) => set({ description: e.target.value })} className={`${textareaClasses} font-normal`} />
            </label>

            {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}

            <div className="flex flex-col-reverse justify-end gap-3 border-t border-(--cms-line) pt-4 sm:flex-row">
                <Button text={tr('common:shared.cancel')} variant="secondary" onClick={onCancel} disabled={busy} />
                <Button text={busy ? tr('common:shared.saving') : submitText} variant="primary" type="submit" disabled={busy} />
            </div>
        </form>
    );
};

export default ProjectForm;
