import { useEffect, useState } from 'react';
import { FiX } from 'react-icons/fi';
import { useDialogDismiss } from '../useDialogDismiss';
import { auditApi } from './auditApi';
import { AuditFeed, Pager } from './AuditFeed';
import { tr, useLanguage } from '../../../i18n';

const RecordHistoryDialog = ({ target, onClose }) => {
    useLanguage();
    const [page, setPage] = useState(1);
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    useDialogDismiss(true, onClose);

    useEffect(() => {
        const controller = new AbortController();
        auditApi.history(target.entity_type, target.entity_id, { page, limit: 25 }, controller.signal)
            .then((result) => { setData(result); setError(''); })
            .catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
        return () => controller.abort();
    }, [target, page]);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 dark:bg-black/65" role="dialog" aria-modal="true" aria-label={tr('auditTrail:RecordHistoryDialog.recordHistory')}>
            <div className="cms-surface flex max-h-[90vh] w-full max-w-3xl flex-col gap-3 overflow-hidden rounded-xl border border-(--cms-line) p-4 shadow-xl">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-(--cms-ink)">{tr('auditTrail:RecordHistoryDialog.recordHistory')}</h2>
                        <p className="break-words text-xs text-(--cms-muted)">{target.entity_label_type}{target.entity_label ? `: ${target.entity_label}` : ''} {tr('auditTrail:RecordHistoryDialog.everyRecordedChangeNewestFirst')}</p>
                    </div>
                    <button type="button" className="rounded p-1.5 hover:bg-(--cms-subtle)" aria-label={tr('common:shared.close')} onClick={onClose}><FiX size={16} /></button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                    {error && <p role="alert" className="text-sm text-(--cms-danger)">{error}</p>}
                    {!data && !error && <p className="text-sm text-(--cms-muted)">{tr('auditTrail:RecordHistoryDialog.loadingHistory')}</p>}
                    {data && data.events.length === 0 && <p className="text-sm text-(--cms-muted)">{tr('auditTrail:RecordHistoryDialog.noHistoryHasBeenRecorded')}</p>}
                    {data && data.events.length > 0 && <AuditFeed events={data.events} onHistory={() => {}} />}
                </div>
                {data && <Pager pagination={data.pagination} onPage={setPage} />}
            </div>
        </div>
    );
};

export default RecordHistoryDialog;
