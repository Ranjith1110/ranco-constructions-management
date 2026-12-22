import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { useSubmit } from '../projects/projectHooks';
import { Dialog, FormError, SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { vendorApi } from './procurementApi';

const TYPES = [{ value: 'supplier', label: 'Supplier' }, { value: 'subcontractor', label: 'Subcontractor' }, { value: 'consultant', label: 'Consultant' }];
const blank = { name: '', vendor_type: 'supplier', trade: '', contact_person: '', phone: '', email: '', address: '', tax_id: '', insurance_expiry: '', notes: '' };

// Add / edit a vendor. The server validates everything; its messages are shown here (no client-side guessing of the rules).
const VendorFormDialog = ({ vendor, onClose, onSaved }) => {
    const [f, setF] = useState(vendor ? Object.fromEntries(Object.keys(blank).map((k) => [k, vendor[k] ?? ''])) : blank);
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => {
        const body = { ...f, insurance_expiry: f.insurance_expiry || null };
        const res = vendor ? await vendorApi.update(vendor.id, { ...body, version: vendor.version }) : await vendorApi.create(body);
        onSaved(res.vendor);
    });
    return (
        <Dialog id="vendor-form" title={vendor ? 'Edit vendor' : 'Add vendor'} wide onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : 'Save vendor'} onClick={save} disabled={busy} /></>)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Vendor name" required value={f.name} onChange={set('name')} maxLength={200} />
                <SelectField label="Vendor type" required value={f.vendor_type} onChange={set('vendor_type')} options={TYPES} />
                <Input label="Trade or specialization" value={f.trade} onChange={set('trade')} maxLength={100} />
                <Input label="Contact person" value={f.contact_person} onChange={set('contact_person')} maxLength={150} />
                <Input label="Mobile number" value={f.phone} onChange={set('phone')} maxLength={30} />
                <Input label="Email" type="email" value={f.email} onChange={set('email')} maxLength={150} />
                <Input label="GST / tax identifier" value={f.tax_id} onChange={set('tax_id')} maxLength={30} />
                <Input label="Insurance expiry" type="date" value={f.insurance_expiry ?? ''} onChange={set('insurance_expiry')} />
            </div>
            <label className="text-xs font-semibold text-(--cms-ink-2)">Address
                <textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.address} onChange={set('address')} maxLength={1000} />
            </label>
            <label className="text-xs font-semibold text-(--cms-ink-2)">Notes
                <textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.notes} onChange={set('notes')} maxLength={2000} />
            </label>
            <FormError message={error} />
        </Dialog>
    );
};
export default VendorFormDialog;
