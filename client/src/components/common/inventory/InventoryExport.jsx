import { useState } from 'react';
import Button from '../Button';
import { saveBlob } from '../projects/projectDownload';
import { inventoryApi } from './inventoryApi';
import { messageOf } from '../projects/projectHooks';

/** Downloads the report with the filters that are on screen. */
const InventoryExport = ({ report, params, notify, label = 'Export' }) => {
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
            <Button text={busy === 'xlsx' ? 'Preparing…' : `${label} Excel`} variant="secondary" disabled={Boolean(busy)} onClick={() => run('xlsx')} />
            <Button text={busy === 'pdf' ? 'Preparing…' : `${label} PDF`} variant="secondary" disabled={Boolean(busy)} onClick={() => run('pdf')} />
        </div>
    );
};

export default InventoryExport;
