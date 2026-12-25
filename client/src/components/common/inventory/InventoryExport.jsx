import { useState } from 'react';
import Button from '../Button';
import { saveBlob } from '../projects/projectDownload';
import { inventoryApi } from './inventoryApi';
import { messageOf } from '../projects/projectHooks';
import { tr, useLanguage } from '../../../i18n';

/** Downloads the report with the filters that are on screen. */
const InventoryExport = ({ report, params, notify, label = tr('common:shared.export') }) => {
    useLanguage();
    const [busy, setBusy] = useState('');
    const run = async (format) => {
        setBusy(format);
        try {
            const blob = await inventoryApi.exportReport(report, format, params);
            saveBlob(blob, `inventory-${report}.${format === 'xlsx' ? 'xlsx' : 'pdf'}`);
        } catch (e) { notify?.(messageOf(e), 'error'); }
        setBusy('');
    };
    return (
        <div className="flex gap-2" role="group" aria-label={`${label} ${report}`}>
            <Button text={busy === 'xlsx' ? tr('inventory:InventoryExport.preparing') : tr('common:more.t4f8c6f61', { label })} variant="secondary" disabled={Boolean(busy)} onClick={() => run('xlsx')} />
            <Button text={busy === 'pdf' ? tr('inventory:InventoryExport.preparing') : tr('common:more.tf79cfe0f', { label })} variant="secondary" disabled={Boolean(busy)} onClick={() => run('pdf')} />
        </div>
    );
};

export default InventoryExport;
