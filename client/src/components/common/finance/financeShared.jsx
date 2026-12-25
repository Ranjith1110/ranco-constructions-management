import { businessDate } from '../leads/leadFormat';
import { formatINR } from '../projects/projectFormat';
import { FilterSelect } from '../projects/projectUi';
import { pill, RANGES, th } from './financeConstants';
import { tr, useLanguage } from '../../../i18n';


/** A money value, right-aligned and tabular. Negative amounts use the danger token and a minus sign. */
export const Money = ({ value, tone }) => {
    useLanguage();
    const n = Number(value) || 0;
    return <span className={`tabular-nums ${tone ?? (n < 0 ? 'text-(--cms-danger)' : '')}`}>{n < 0 ? `−${formatINR(Math.abs(n))}` : formatINR(n)}</span>;
};

export const Th = ({ children, right }) => {
    useLanguage();
    return <th scope="col" className={`${th} ${right ? 'text-end' : ''}`}>{children}</th>;
};

/** Date-range filter: preset select plus From/To inputs for a custom range. */
export const RangeFilter = ({ range, setRange, from, setFrom, to, setTo }) => {
    useLanguage();
    return (
    <div className="flex flex-wrap items-end gap-2">
        <FilterSelect ariaLabel={tr('common:more.tc65ea4ae')} value={range} onChange={setRange} options={RANGES.map(([value, label]) => ({ value, label }))} />
        {range === 'custom' && (
            <>
                <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('common:shared.from')}<input type="date" aria-label={tr('common:shared.fromDate')} value={from} max={to || businessDate()} onChange={(e) => setFrom(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
                <label className="flex flex-col gap-1 text-[11px] font-semibold text-(--cms-muted)">{tr('common:shared.to')}<input type="date" aria-label={tr('common:shared.toDate')} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="cms-field-control h-9 text-[13px]" /></label>
            </>
        )}
    </div>
);
};

export const Pager = ({ page, pages, total, onPage }) => {
    useLanguage();
    return (total > 0 ? (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-(--cms-line) px-3 py-2 text-xs text-(--cms-muted)">
        <span>{tr('finance:msg.entries', { count: total })} · {tr('common:msg.pageOf', { page, pages })}</span>
        <span className="flex gap-2">
            <button type="button" className={pill} disabled={page <= 1} onClick={() => onPage(page - 1)}>{tr('common:shared.previous')}</button>
            <button type="button" className={pill} disabled={page >= pages} onClick={() => onPage(page + 1)}>{tr('common:shared.next')}</button>
        </span>
    </div>
) : null);
};

