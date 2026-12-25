import { useState } from 'react';
import Button from '../common/Button';
import Input from '../common/Input';
import { messageOf } from '../common/projects/projectHooks';
import { FormError } from '../common/projects/projectUi';
import { companyApi } from './company/companyApi';
import { useUnsavedWarning } from './company/locationHooks';
import { tr, useLanguage } from '../../i18n';

// The company identity and contact fields live in "Company details"; this panel keeps only the financial and invoice fields,
// so no value is stored or edited twice.
const FIELDS = [['gstin', 'GSTIN (optional)', ''], ['authorized_signatory', 'Authorised signatory', ''], ['payment_instructions', 'Payment instructions (bank details printed on invoices)', 'sm:col-span-2'], ['invoice_notes', 'Invoice footer notes', 'sm:col-span-2']];
const toForm = (company) => Object.fromEntries(FIELDS.map(([key]) => [key, company[key] ?? '']));

/** Financial and invoice profile: GSTIN, signatory, payment instructions and footer notes. Invoices already issued keep the details they were issued with. */
const InvoiceProfilePanel = ({ company, canEdit, onSaved }) => {
    useLanguage();
    const [base, setBase] = useState(company);
    const [values, setValues] = useState(() => toForm(company));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [stale, setStale] = useState(false);
    const baseline = toForm(base);
    const changed = FIELDS.map(([key]) => key).filter((key) => values[key] !== baseline[key]);
    const dirty = changed.length > 0;
    useUnsavedWarning(dirty);

    const save = async (event) => {
        event.preventDefault();
        setBusy(true); setError(''); setSaved(false); setStale(false);
        try {
            const result = await companyApi.save({ ...Object.fromEntries(changed.map((key) => [key, values[key]])), version: company.version });
            setBase(result.company); setValues(toForm(result.company)); setSaved(true); onSaved(result.company);
        } catch (err) {
            if (err.code === 'STALE_VERSION') setStale(true);
            setError(messageOf(err));
        }
        setBusy(false);
    };

    return (
        <form className="cms-panel flex flex-col gap-4 p-4" onSubmit={save} noValidate aria-labelledby="financial-profile-title">
            <div>
                <h2 id="financial-profile-title" className="text-[16px] font-bold text-(--cms-ink)">{tr('common:InvoiceProfilePanel.financialProfile')}</h2>
                <p className="mt-1 text-xs font-medium text-(--cms-muted)">{tr('common:InvoiceProfilePanel.taxAndPaymentDetailsPrinted')}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {FIELDS.map(([key, label, span]) => <div key={key} className={span}><Input label={label} value={values[key]} disabled={!canEdit} onChange={(e) => { setValues({ ...values, [key]: e.target.value }); setSaved(false); }} /></div>)}
            </div>
            <p className="text-xs text-(--cms-muted)">{tr('common:InvoiceProfilePanel.theGstinFormatIsChecked')}</p>
            <FormError message={error} />
            {stale && <div><Button text={tr('common:InvoiceProfilePanel.loadTheLatestValues')} variant="secondary" onClick={() => { setBase(company); setValues(toForm(company)); setError(''); setStale(false); }} /></div>}
            {saved && <p role="status" className="text-[13px] font-medium text-(--cms-success)">{tr('common:InvoiceProfilePanel.financialProfileSaved')}</p>}
            {canEdit && (
                <div className="flex flex-wrap items-center gap-3">
                    <Button text={busy ? tr('common:shared.saving') : tr('common:InvoiceProfilePanel.saveFinancialProfile')} variant="primary" type="submit" disabled={busy || !dirty} />
                    {dirty && <Button text={tr('common:shared.discardChanges')} variant="secondary" onClick={() => { setValues(toForm(base)); setError(''); }} disabled={busy} />}
                    {dirty && <span className="text-xs font-medium text-(--cms-warning)">{tr('common:shared.unsavedChanges')}</span>}
                </div>
            )}
        </form>
    );
};

export default InvoiceProfilePanel;
