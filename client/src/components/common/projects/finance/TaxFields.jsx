import { SelectField } from '../projectUi';
import Input from '../../Input';
import { formatINR } from '../projectFormat';
import { previewTax } from './financeFormat';

/** GST treatment selector (Non-GST, configured rates, custom %) with a read-only preview of the split. */
const TaxFields = ({ choice, custom, onChoice, onCustom, rates, amount, mode = 'inclusive', error }) => {
    const options = [{ value: 'non_gst', label: 'Non-GST' }, ...rates.map((r) => ({ value: String(r), label: `GST ${r}%` })), { value: 'custom', label: 'Custom %' }];
    const preview = previewTax(amount, choice, custom, mode);
    return (
        <div className="flex flex-col gap-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectField label="GST treatment" value={choice} onChange={onChoice} options={options} />
                {choice === 'custom' && <Input label="GST rate (%)" type="number" step="0.01" min="0" max="100" value={custom} onChange={(e) => onCustom(e.target.value)} error={error} />}
            </div>
            {choice !== 'non_gst' && (
                <p className="text-[12px] text-(--cms-muted)" aria-live="polite">
                    {preview ? <>Taxable {formatINR(preview.taxable)} + GST {formatINR(preview.gst)} = {formatINR(preview.gross)} <span className="italic">(preview; the server calculates the final values)</span></> : 'Enter the amount and a valid rate to see the GST split.'}
                </p>
            )}
        </div>
    );
};

export default TaxFields;
