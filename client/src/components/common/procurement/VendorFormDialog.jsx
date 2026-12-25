import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { useSubmit } from '../projects/projectHooks';
import { Dialog, FormError, SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { vendorApi } from './procurementApi';
import { tr, useLanguage } from '../../../i18n';

const TYPES = [{ value: 'supplier', get label() { return tr('procurement:VendorFormDialog.supplier'); } }, { value: 'subcontractor', get label() { return tr('common:shared.subcontractor'); } }, { value: 'consultant', get label() { return tr('procurement:VendorFormDialog.consultant'); } }];
const blank = { name: '', vendor_type: 'supplier', trade: '', contact_person: '', phone: '', email: '', address: '', tax_id: '', insurance_expiry: '', notes: '' };

// Add / edit a vendor. The server validates everything; its messages are shown here (no client-side guessing of the rules).
const VendorFormDialog = ({ vendor, onClose, onSaved }) => {
    useLanguage();
    const [f, setF] = useState(vendor ? Object.fromEntries(Object.keys(blank).map((k) => [k, vendor[k] ?? ''])) : blank);
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => {
        const body = { ...f, insurance_expiry: f.insurance_expiry || null };
        const res = vendor ? await vendorApi.update(vendor.id, { ...body, version: vendor.version }) : await vendorApi.create(body);
        onSaved(res.vendor);
    });
    return (
        <Dialog id="vendor-form" title={vendor ? tr('procurement:VendorFormDialog.editVendor') : tr('common:shared.addVendor')} wide onClose={onClose} footer={(<><Button text={tr('common:shared.cancel')} variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? tr('common:shared.saving') : tr('procurement:VendorFormDialog.saveVendor')} onClick={save} disabled={busy} /></>)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label={tr('procurement:VendorFormDialog.vendorName')} required value={f.name} onChange={set('name')} maxLength={200} />
                <SelectField label={tr('procurement:VendorFormDialog.vendorType')} required value={f.vendor_type} onChange={set('vendor_type')} options={TYPES} />
                <Input label={tr('procurement:VendorFormDialog.tradeOrSpecialization')} value={f.trade} onChange={set('trade')} maxLength={100} />
                <Input label={tr('procurement:VendorFormDialog.contactPerson')} value={f.contact_person} onChange={set('contact_person')} maxLength={150} />
                <Input label={tr('procurement:VendorFormDialog.mobileNumber')} value={f.phone} onChange={set('phone')} maxLength={30} />
                <Input label={tr('common:shared.email')} type="email" value={f.email} onChange={set('email')} maxLength={150} />
                <Input label={tr('procurement:VendorFormDialog.gstTaxIdentifier')} value={f.tax_id} onChange={set('tax_id')} maxLength={30} />
                <Input label={tr('procurement:VendorFormDialog.insuranceExpiry')} type="date" value={f.insurance_expiry ?? ''} onChange={set('insurance_expiry')} />
            </div>
            <label className="text-xs font-semibold text-(--cms-ink-2)">{tr('common:shared.address')}
                <textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.address} onChange={set('address')} maxLength={1000} />
            </label>
            <label className="text-xs font-semibold text-(--cms-ink-2)">{tr('common:shared.notes')}
                <textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.notes} onChange={set('notes')} maxLength={2000} />
            </label>
            <FormError message={error} />
        </Dialog>
    );
};
export default VendorFormDialog;
