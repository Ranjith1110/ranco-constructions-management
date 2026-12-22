import { useState } from 'react';
import Button from '../../common/Button';
import Input from '../../common/Input';
import { messageOf } from '../../common/projects/projectHooks';
import { FormError, SelectField } from '../../common/projects/projectUi';
import { companyApi } from './companyApi';
import { useUnsavedWarning } from './locationHooks';

const TEXT = ['company_name', 'legal_name', 'address', 'city', 'state', 'postal_code', 'country', 'phone_country_code', 'phone', 'email', 'website'];
const toForm = (company) => Object.fromEntries(TEXT.map((key) => [key, company[key] ?? '']));

/** Company identity and contact details. Only the fields that changed are sent, so saving this section never touches the financial profile. */
const CompanyDetailsPanel = ({ company, callingCodes, canEdit, onSaved }) => {
    const [base, setBase] = useState(company);
    const [values, setValues] = useState(() => toForm(company));
    const [fieldErrors, setFieldErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [stale, setStale] = useState(false);

    const baseline = toForm(base);
    const changed = TEXT.filter((key) => values[key] !== baseline[key]);
    const dirty = changed.length > 0;
    useUnsavedWarning(dirty);
    const set = (key) => (event) => { setValues((v) => ({ ...v, [key]: event.target.value })); setSaved(false); setFieldErrors((e) => ({ ...e, [key]: '' })); };

    const save = async (event) => {
        event.preventDefault();
        if (!values.company_name.trim()) { setFieldErrors({ company_name: 'Company name is required' }); return; }
        setBusy(true); setError(''); setSaved(false); setStale(false);
        try {
            const body = Object.fromEntries(changed.map((key) => [key, values[key]]));
            const result = await companyApi.save({ ...body, version: company.version });
            setBase(result.company); setValues(toForm(result.company)); setSaved(true); onSaved(result.company);
        } catch (err) {
            if (err.code === 'STALE_VERSION') setStale(true);
            setError(messageOf(err));
        }
        setBusy(false);
    };
    const reset = () => { setValues(toForm(base)); setError(''); setFieldErrors({}); setSaved(false); };
    const rebase = () => { setBase(company); setValues(toForm(company)); setError(''); setStale(false); };

    return (
        <form className="cms-panel flex flex-col gap-4 p-4" onSubmit={save} noValidate aria-labelledby="company-details-title">
            <div>
                <h2 id="company-details-title" className="text-[16px] font-bold text-(--cms-ink)">Company details</h2>
                <p className="mt-1 text-xs font-medium text-(--cms-muted)">Shown on documents and reports. Leave optional fields empty if they do not apply; nothing is filled in for you.</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input label="Company name" required value={values.company_name} disabled={!canEdit} maxLength={200} onChange={set('company_name')} error={fieldErrors.company_name} />
                <Input label="Legal company name" value={values.legal_name} disabled={!canEdit} maxLength={200} onChange={set('legal_name')} helperText="Printed on invoices. Falls back to the company name when empty." />
                <Input className="sm:col-span-2" label="Address" value={values.address} disabled={!canEdit} maxLength={1000} onChange={set('address')} />
                <Input label="City" value={values.city} disabled={!canEdit} maxLength={100} onChange={set('city')} />
                <Input label="State" value={values.state} disabled={!canEdit} maxLength={100} onChange={set('state')} />
                <Input label="Postal code" value={values.postal_code} disabled={!canEdit} maxLength={12} onChange={set('postal_code')} />
                <Input label="Country" value={values.country} disabled={!canEdit} maxLength={100} onChange={set('country')} />
                <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2 sm:col-span-2 sm:max-w-xl">
                    <SelectField label="Country code" value={values.phone_country_code} disabled={!canEdit} placeholder="Code" onChange={(value) => { setValues((v) => ({ ...v, phone_country_code: value })); setSaved(false); }} options={callingCodes.map((code) => ({ value: code, label: code }))} />
                    <Input label="Phone number" type="tel" inputMode="tel" autoComplete="off" value={values.phone} disabled={!canEdit} maxLength={30} onChange={set('phone')} helperText="Digits only, 7 to 15 digits." />
                </div>
                <Input label="Email" type="email" value={values.email} disabled={!canEdit} maxLength={150} onChange={set('email')} />
                <Input label="Website" value={values.website} disabled={!canEdit} maxLength={150} onChange={set('website')} placeholder="https://example.com" />
            </div>
            <FormError message={error} />
            {stale && <div><Button text="Load the latest values" variant="secondary" onClick={rebase} /></div>}
            {saved && <p role="status" className="text-[13px] font-medium text-(--cms-success)">Company details saved.</p>}
            {canEdit && (
                <div className="flex flex-wrap items-center gap-3">
                    <Button text={busy ? 'Saving…' : 'Save company details'} variant="primary" type="submit" disabled={busy || !dirty} />
                    {dirty && <Button text="Discard changes" variant="secondary" onClick={reset} disabled={busy} />}
                    {dirty && <span className="text-xs font-medium text-(--cms-warning)">Unsaved changes</span>}
                </div>
            )}
        </form>
    );
};

export default CompanyDetailsPanel;
