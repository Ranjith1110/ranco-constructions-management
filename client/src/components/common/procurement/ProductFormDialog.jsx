import { useState } from 'react';
import Button from '../Button';
import Input from '../Input';
import { useSubmit } from '../projects/projectHooks';
import { Dialog, FormError, SelectField } from '../projects/projectUi';
import { textareaClasses } from '../projects/projectStyles';
import { productApi } from './procurementApi';

// Add / edit a catalog product. The default price only prefills new quotation lines; saved quotations and purchase orders keep their own prices.
const ProductFormDialog = ({ product, onClose, onSaved }) => {
    const [f, setF] = useState({ name: product?.name ?? '', unit: product?.unit ?? '', category: product?.category ?? '', default_price: product?.default_price ?? '', description: product?.description ?? '', status: product?.status ?? 'active' });
    const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target ? e.target.value : e }));
    const { busy, error, run } = useSubmit(onClose);
    const save = () => run(async () => {
        const body = { ...f, default_price: f.default_price === '' ? 0 : Number(f.default_price) };
        const res = product ? await productApi.update(product.id, body) : await productApi.create(body);
        onSaved(res.product);
    });
    return (
        <Dialog id="product-form" title={product ? 'Edit product' : 'Add product'} onClose={onClose} footer={(<><Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} /><Button text={busy ? 'Saving…' : 'Save product'} onClick={save} disabled={busy} /></>)}>
            <Input label="Product name" required value={f.name} onChange={set('name')} maxLength={200} />
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Unit" required value={f.unit} onChange={set('unit')} maxLength={30} placeholder="kg, bag, nos" />
                <Input label="Category" value={f.category} onChange={set('category')} maxLength={100} />
                <Input label="Default price (₹)" type="number" min="0" step="0.01" value={f.default_price} onChange={set('default_price')} />
                <SelectField label="Status" value={f.status} onChange={set('status')} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
            </div>
            <label className="text-xs font-semibold text-(--cms-ink-2)">Description
                <textarea rows={2} className={`${textareaClasses} mt-1.5 font-normal`} value={f.description} onChange={set('description')} maxLength={2000} />
            </label>
            <FormError message={error} />
        </Dialog>
    );
};
export default ProductFormDialog;
