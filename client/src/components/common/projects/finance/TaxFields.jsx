import { SelectField } from '../projectUi';
import Input from '../../Input';
import { formatINR } from '../projectFormat';
import { previewTax } from './financeFormat';
import { tr, useLanguage } from '../../../../i18n';

/** GST treatment selector (Non-GST, configured rates, custom %) with a read-only preview of the split. */
const TaxFields = ({ choice, custom, onChoice, onCustom, rates, amount, mode = 'inclusive', error }) => {
    useLanguage();
    const options = [{ value: 'non_gst', label: tr('projects:TaxFields.nonGst') }, ...rates.map((r) => ({ value: String(r), label: tr('projects:TaxFields.gst', { r }) })), { value: 'custom', label: tr('projects:TaxFields.custom') }];
    const preview = previewTax(amount, choice, custom, mode);
    return (
        <div className="flex flex-col gap-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectField label={tr('projects:TaxFields.gstTreatment')} value={choice} onChange={onChoice} options={options} />
                {choice === 'custom' && <Input label={tr('projects:TaxFields.gstRate')} type="number" step="0.01" min="0" max="100" value={custom} onChange={(e) => onCustom(e.target.value)} error={error} />}
            </div>
            {choice !== 'non_gst' && (
                <p className="text-[12px] text-(--cms-muted)" aria-live="polite">
                    {preview ? <>{tr('projects:TaxFields.taxableGst', { taxable: formatINR(preview.taxable), gst: formatINR(preview.gst), gross: formatINR(preview.gross) })} <span className="italic">{tr('projects:TaxFields.previewTheServerCalculatesThe')}</span></> : tr('projects:TaxFields.enterTheAmountAndA')}
                </p>
            )}
        </div>
    );
};

export default TaxFields;
