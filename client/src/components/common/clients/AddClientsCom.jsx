import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import Input from '../Input';
import Button from '../Button';
import { useExit, useRole, useRolePath } from '../roleContext';
import { newRequestKey, useLeadToast } from '../leads/leadHooks';
import LeadToast from '../leads/LeadToast';
import { ErrorNotice, SelectField } from '../projects/projectUi';
import { messageOf } from '../projects/projectHooks';
import { textareaClasses } from '../projects/projectStyles';
import { clientApi } from './clientApi';
import { CLIENT_STATUSES, CLIENT_TYPES } from './clientConstants';
import { tr, useLanguage } from '../../../i18n';

const EMPTY = { name: '', company: '', email: '', phone: '', alternate_phone: '', address: '', city: '', state: '', postal_code: '', client_type: '', status: 'Active', notes: '' };
const PHONE = /^\+?[0-9\s\-().]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same rules the server applies; the server stays the authority.
function validate(form) {
    const errors = {};
    if (!form.name.trim()) errors.name = tr('clients:AddClientsCom.clientNameIsRequired');
    if (form.name.length > 150) errors.name = tr('clients:AddClientsCom.useAtMost150Characters');
    for (const field of ['phone', 'alternate_phone']) {
        const value = form[field].trim();
        const digits = value.replace(/\D/g, '');
        if (value && (!PHONE.test(value) || digits.length < 7 || digits.length > 15)) errors[field] = tr('common:shared.enter7To15Digits');
    }
    if (form.email.trim() && !EMAIL.test(form.email.trim())) errors.email = tr('common:shared.enterAValidEmailAddress');
    if (form.postal_code.trim() && !/^[A-Za-z0-9][A-Za-z0-9 -]{2,11}$/.test(form.postal_code.trim())) errors.postal_code = tr('clients:AddClientsCom.enterAValidPostalCode');
    return errors;
}

const toForm = (client) => Object.fromEntries(Object.keys(EMPTY).map((key) => [key, client[key] ?? EMPTY[key]]));
const toBody = (form) => Object.fromEntries(Object.entries(form).map(([key, value]) => [key, typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value]));

// One form for both Add Client and Edit Client (/clients/:id/edit).
const AddClientsCom = () => {
    useLanguage();
    const { id } = useParams();
    const editing = Boolean(id);
    const exit = useExit();
    const navigate = useNavigate();
    const rolePath = useRolePath();
    const { capabilities } = useRole();
    const { toast, notify } = useLeadToast();

    const [form, setForm] = useState(EMPTY);
    const [version, setVersion] = useState(null);
    const [errors, setErrors] = useState({});
    const [submitError, setSubmitError] = useState('');
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(editing);
    const [loadError, setLoadError] = useState('');
    const [requestKey] = useState(newRequestKey);
    const [reloadTick, setReloadTick] = useState(0);

    useEffect(() => {
        if (!editing) return undefined;
        const controller = new AbortController();
        clientApi.get(id, controller.signal).then(
            (result) => { setForm(toForm(result.client)); setVersion(result.client.version); setLoading(false); setLoadError(''); },
            (err) => { if (err.name === 'AbortError') return; setLoadError(messageOf(err)); setLoading(false); },
        );
        return () => controller.abort();
    }, [editing, id, reloadTick]);

    const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

    const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        const found = validate(form);
        setErrors(found);
        if (Object.keys(found).length) return;
        setBusy(true);
        setSubmitError('');
        try {
            if (editing) {
                const result = await clientApi.update(id, { ...toBody(form), version });
                navigate(rolePath(`/clients/${id}`), { replace: true, state: { notice: 'Client updated', duplicates: result.possible_duplicates } });
            } else {
                const result = await clientApi.create(toBody(form), requestKey);
                navigate(rolePath(`/clients/${result.client.id}`), { replace: true, state: { notice: 'Client created', duplicates: result.possible_duplicates } });
            }
        } catch (error) {
            setSubmitError(messageOf(error));
            if (error.code === 'STALE_CLIENT') notify(tr('clients:AddClientsCom.thisClientWasChangedBy'), 'error');
            setBusy(false);
        }
    };

    if (!capabilities.addClient) {
        return (
            <div className="cms-page flex w-full flex-col"><div className="cms-panel p-4 text-[13px] font-medium text-(--cms-ink-2)" role="alert">{tr('clients:AddClientsCom.yourRoleCanViewClients')}</div></div>
        );
    }

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-2">
                <button type="button" onClick={() => exit(editing ? `/clients/${id}` : '/clients')} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">
                    <FiArrowLeft size={12} className="rtl:-scale-x-100" /> {editing ? tr('clients:AddClientsCom.backToClient') : tr('clients:AddClientsCom.backToClients')}
                </button>
                <h1 className="text-(--cms-ink)">{editing ? tr('clients:AddClientsCom.editClient') : tr('clients:AddClientsCom.addClient')}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">{editing ? tr('clients:AddClientsCom.updateThisClientRecordLinked') : tr('clients:AddClientsCom.registerANewClientDirect')}</p>
            </div>

            {loading && <p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('clients:AddClientsCom.loadingClient')}</p>}
            {loadError && <ErrorNotice message={loadError} onRetry={() => { setLoading(true); setReloadTick((t) => t + 1); }} />}

            {!loading && !loadError && (
                <form onSubmit={submit} noValidate className="cms-form-panel cms-panel flex flex-col gap-4 p-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('clients:AddClientsCom.clientName')} required placeholder={tr('clients:AddClientsCom.enterFullName')} value={form.name} onChange={set('name')} error={errors.name} autoComplete="off" maxLength={150} />
                        <Input label={tr('clients:AddClientsCom.companyOptional')} placeholder={tr('clients:AddClientsCom.enterCompanyName')} value={form.company} onChange={set('company')} maxLength={150} />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('common:shared.email')} type="email" placeholder="client@example.com" value={form.email} onChange={set('email')} error={errors.email} inputMode="email" />
                        <Input label={tr('common:shared.phone')} type="tel" placeholder={tr('clients:AddClientsCom.enterPhoneNumber')} value={form.phone} onChange={set('phone')} error={errors.phone} inputMode="tel" />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label={tr('clients:AddClientsCom.alternativePhone')} type="tel" placeholder={tr('clients:AddClientsCom.optional')} value={form.alternate_phone} onChange={set('alternate_phone')} error={errors.alternate_phone} inputMode="tel" />
                        <SelectField label={tr('clients:AddClientsCom.clientType')} value={form.client_type} onChange={(v) => setForm((c) => ({ ...c, client_type: v }))} placeholder={tr('common:shared.notSpecified')} options={CLIENT_TYPES.map((v) => ({ value: v, label: v }))} />
                    </div>
                    <Input label={tr('common:shared.address')} placeholder={tr('clients:AddClientsCom.enterFullAddress')} value={form.address} onChange={set('address')} maxLength={255} />
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <Input label={tr('common:shared.city')} placeholder={tr('common:shared.city')} value={form.city} onChange={set('city')} maxLength={100} />
                        <Input label={tr('common:shared.state')} placeholder={tr('common:shared.state')} value={form.state} onChange={set('state')} maxLength={100} />
                        <Input label={tr('common:shared.postalCode')} placeholder="e.g. 600001" value={form.postal_code} onChange={set('postal_code')} error={errors.postal_code} maxLength={12} inputMode="text" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2">
                        <SelectField label={tr('common:shared.status')} value={form.status} onChange={(v) => setForm((c) => ({ ...c, status: v }))} options={CLIENT_STATUSES.map((v) => ({ value: v, label: v }))} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <label htmlFor="client-notes" className="text-xs font-semibold text-(--cms-ink-2)">{tr('clients:AddClientsCom.notesOptional')}</label>
                        <textarea id="client-notes" rows={3} className={textareaClasses} placeholder={tr('clients:AddClientsCom.anythingWorthRememberingAboutThis')} value={form.notes} onChange={set('notes')} maxLength={5000} />
                    </div>

                    {submitError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{submitError}</p>}

                    <div className="mt-2 flex justify-end gap-3 border-t border-(--cms-line) pt-6">
                        <Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => exit(editing ? `/clients/${id}` : '/clients')} />
                        <Button text={busy ? tr('common:shared.saving') : editing ? tr('common:shared.saveChanges') : tr('clients:AddClientsCom.createClient')} variant="primary" type="submit" disabled={busy} />
                    </div>
                </form>
            )}
        </div>
    );
};

export default AddClientsCom;
