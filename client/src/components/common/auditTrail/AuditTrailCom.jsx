import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiDownload } from 'react-icons/fi';
import Button from '../Button';
import { saveBlob } from '../leads/downloadBlob';
import { useDebounced } from '../leads/leadHooks';
import { auditApi } from './auditApi';
import AuditFilters from './AuditFilters';
import { AuditFeed, Pager } from './AuditFeed';
import RecordHistoryDialog from './RecordHistoryDialog';
import { EMPTY_FILTERS, toQuery } from './auditFormat';
import { tr, useLanguage } from '../../../i18n';

const NO_OPTIONS = { users: [], roles: [], actions: [], entity_types: [], modules: [], projects: [] };
const PAGE_SIZE = 25;

// Admin-only, read-only view of the business activity recorded by the server.
const AuditTrailCom = () => {
    useLanguage();
    const [filters, setFilters] = useState(EMPTY_FILTERS);
    const [page, setPage] = useState(1);
    const [options, setOptions] = useState(NO_OPTIONS);
    const [data, setData] = useState(null);
    const [loadedKey, setLoadedKey] = useState(null);
    const [error, setError] = useState('');
    const [history, setHistory] = useState(null);
    const [exporting, setExporting] = useState(false);
    const [notice, setNotice] = useState('');
    const debouncedSearch = useDebounced(filters.search.trim(), 300);
    const active = useMemo(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);
    const requestKey = JSON.stringify([active, page]);
    const loading = loadedKey !== requestKey && !error;
    const dateError = filters.from && filters.to && filters.from > filters.to ? tr('common:more.tb7df4ee5') : '';

    useEffect(() => {
        const controller = new AbortController();
        auditApi.filters(controller.signal).then(setOptions).catch(() => {});
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (dateError) return undefined;
        const controller = new AbortController();
        auditApi.list(toQuery(active, { page, limit: PAGE_SIZE }), controller.signal)
            .then((result) => { setData(result); setError(''); setLoadedKey(requestKey); })
            .catch((e) => { if (e.name !== 'AbortError') { setError(e.message); setLoadedKey(requestKey); } });
        return () => controller.abort();
    }, [active, page, dateError, requestKey]);

    const changeFilters = useCallback((next) => { setFilters(next); setPage(1); }, []);

    const exportFile = async () => {
        setExporting(true);
        setNotice('');
        try {
            const { blob, fileName, truncated } = await auditApi.exportFile(toQuery(active));
            saveBlob(blob, fileName);
            setNotice(truncated ? tr('auditTrail:AuditTrailCom.exportedTheFirst5000') : tr('auditTrail:AuditTrailCom.exportDownloadedThisExportHas'));
        } catch (e) {
            setNotice(e.message);
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="cms-page flex w-full flex-col gap-4">
            <div className="cms-feature-header flex shrink-0 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="mt-1 text-(--cms-ink)">{tr('auditTrail:AuditTrailCom.auditTrail')}</h1>
                    <p className="mt-1 text-[13px] text-(--cms-ink-2)">{tr('auditTrail:AuditTrailCom.aReadOnlyRecordOf')}</p>
                </div>
                <Button text={exporting ? tr('auditTrail:AuditTrailCom.exporting') : tr('auditTrail:AuditTrailCom.exportForAuditor')} icon={FiDownload} disabled={exporting || Boolean(dateError)} onClick={exportFile} />
            </div>

            <AuditFilters filters={filters} options={options} onChange={changeFilters} onClear={() => changeFilters(EMPTY_FILTERS)} />
            {dateError && <p role="alert" className="text-sm text-(--cms-danger)">{dateError}</p>}
            {notice && <p role="status" className="text-sm text-(--cms-ink-2)">{notice}</p>}
            {error && <p role="alert" className="text-sm text-(--cms-danger)">{error}</p>}

            <div aria-busy={loading}>
                {loading && !data && <p className="text-sm text-(--cms-muted)">{tr('auditTrail:AuditTrailCom.loadingAuditEvents')}</p>}
                {data && data.events.length === 0 && !loading && <p className="cms-surface rounded-lg border border-(--cms-line) p-6 text-center text-sm text-(--cms-muted)">{tr('auditTrail:AuditTrailCom.noAuditEventsMatchThese')}</p>}
                {data && data.events.length > 0 && <div className={loading ? 'opacity-60 transition-opacity' : ''}><AuditFeed events={data.events} onHistory={setHistory} /></div>}
            </div>
            {data && data.events.length > 0 && <Pager pagination={data.pagination} onPage={setPage} disabled={loading} />}
            {history && <RecordHistoryDialog target={history} onClose={() => setHistory(null)} />}
        </div>
    );
};

export default AuditTrailCom;
