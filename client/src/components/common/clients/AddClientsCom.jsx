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

const EMPTY = { name: '', company: '', email: '', phone: '', alternate_phone: '', address: '', city: '', state: '', postal_code: '', client_type: '', status: 'Active', notes: '' };
const PHONE = /^\+?[0-9\s\-().]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same rules the server applies; the server stays the authority.
function validate(form) {
    const errors = {};
    if (!form.name.trim()) errors.name = 'Client name is required';
    if (form.name.length > 150) errors.name = 'Use at most 150 characters';
    for (const field of ['phone', 'alternate_phone']) {
        const value = form[field].trim();
        const digits = value.replace(/\D/g, '');
        if (value && (!PHONE.test(value) || digits.length < 7 || digits.length > 15)) errors[field] = 'Enter 7 to 15 digits';
    }
    if (form.email.trim() && !EMAIL.test(form.email.trim())) errors.email = 'Enter a valid email address';
    if (form.postal_code.trim() && !/^[A-Za-z0-9][A-Za-z0-9 -]{2,11}$/.test(form.postal_code.trim())) errors.postal_code = 'Enter a valid postal code';
    return errors;
}

const toForm = (client) => Object.fromEntries(Object.keys(EMPTY).map((key) => [key, client[key] ?? EMPTY[key]]));
const toBody = (form) => Object.fromEntries(Object.entries(form).map(([key, value]) => [key, typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value]));

// One form for both Add Client and Edit Client (/clients/:id/edit).
const AddClientsCom = () => {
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
            if (error.code === 'STALE_CLIENT') notify('This client was changed by someone else. Reload it and try again.', 'error');
            setBusy(false);
        }
    };

    if (!capabilities.addClient) {
        return (
            <div className="cms-page flex w-full flex-col"><div className="cms-panel p-4 text-[13px] font-medium text-(--cms-ink-2)" role="alert">Your role can view clients but not add or edit them.</div></div>
        );
    }

    return (
        <div className="cms-page flex w-full flex-col">
            <LeadToast toast={toast} />
            <div className="cms-feature-header flex flex-col gap-2">
                <button type="button" onClick={() => exit(editing ? `/clients/${id}` : '/clients')} className="mb-2 flex w-max items-center gap-2 text-xs font-semibold text-(--cms-muted) transition-colors hover:text-(--cms-accent-text)">
                    <FiArrowLeft size={12} /> {editing ? 'Back to client' : 'Back to Clients'}
                </button>
                <h1 className="text-(--cms-ink)">{editing ? 'Edit Client' : 'Add Client'}</h1>
                <p className="mt-1 text-[12px] font-medium text-(--cms-muted)">{editing ? 'Update this client record. Linked projects and the original lead are not affected.' : 'Register a new client. Direct clients are available in New Project straight away.'}</p>
            </div>

            {loading && <p className="text-[13px] font-medium text-(--cms-muted)" role="status">Loading client…</p>}
            {loadError && <ErrorNotice message={loadError} onRetry={() => { setLoading(true); setReloadTick((t) => t + 1); }} />}

            {!loading && !loadError && (
                <form onSubmit={submit} noValidate className="cms-form-panel cms-panel flex flex-col gap-4 p-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label="Client name" required placeholder="Enter full name" value={form.name} onChange={set('name')} error={errors.name} autoComplete="off" maxLength={150} />
                        <Input label="Company (Optional)" placeholder="Enter company name" value={form.company} onChange={set('company')} maxLength={150} />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label="Email" type="email" placeholder="client@example.com" value={form.email} onChange={set('email')} error={errors.email} inputMode="email" />
                        <Input label="Phone" type="tel" placeholder="Enter phone number" value={form.phone} onChange={set('phone')} error={errors.phone} inputMode="tel" />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Input label="Alternative phone" type="tel" placeholder="Optional" value={form.alternate_phone} onChange={set('alternate_phone')} error={errors.alternate_phone} inputMode="tel" />
                        <SelectField label="Client type" value={form.client_type} onChange={(v) => setForm((c) => ({ ...c, client_type: v }))} placeholder="Not specified" options={CLIENT_TYPES.map((v) => ({ value: v, label: v }))} />
                    </div>
                    <Input label="Address" placeholder="Enter full address" value={form.address} onChange={set('address')} maxLength={255} />
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <Input label="City" placeholder="City" value={form.city} onChange={set('city')} maxLength={100} />
                        <Input label="State" placeholder="State" value={form.state} onChange={set('state')} maxLength={100} />
                        <Input label="Postal code" placeholder="e.g. 600001" value={form.postal_code} onChange={set('postal_code')} error={errors.postal_code} maxLength={12} inputMode="text" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2">
                        <SelectField label="Status" value={form.status} onChange={(v) => setForm((c) => ({ ...c, status: v }))} options={CLIENT_STATUSES.map((v) => ({ value: v, label: v }))} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <label htmlFor="client-notes" className="text-xs font-semibold text-(--cms-ink-2)">Notes (Optional)</label>
                        <textarea id="client-notes" rows={3} className={textareaClasses} placeholder="Anything worth remembering about this client" value={form.notes} onChange={set('notes')} maxLength={5000} />
                    </div>

                    {submitError && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{submitError}</p>}

                    <div className="mt-2 flex justify-end gap-3 border-t border-(--cms-line) pt-6">
                        <Button text="Cancel" variant="secondary" onClick={() => exit(editing ? `/clients/${id}` : '/clients')} />
                        <Button text={busy ? 'Saving…' : editing ? 'Save changes' : 'Create client'} variant="primary" type="submit" disabled={busy} />
                    </div>
                </form>
            )}
        </div>
    );
};

export default AddClientsCom;
