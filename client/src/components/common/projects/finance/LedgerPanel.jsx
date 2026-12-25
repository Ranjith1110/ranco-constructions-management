import { useState } from 'react';
import { businessDate } from '../../leads/leadFormat';
import { useDebounced } from '../../leads/leadHooks';
import { useResource } from '../projectHooks';
import { formatDate, formatINR } from '../projectFormat';
import { EmptyPanel, ErrorNotice, FilterSelect } from '../projectUi';
import { financeApi } from './financeApi';
import { SOURCE_TABS } from './financeFormat';
import { tr, useLanguage } from '../../../../i18n';

const RANGES = [['all', 'All time'], ['this_month', 'This month'], ['last_7_days', 'Last 7 days'], ['today', 'Today'], ['custom', 'Custom range']];
const SOURCE_LABEL = { get labour_payment() { return tr('projects:LedgerPanel.labour'); }, get subcontract_payment() { return tr('common:shared.subcontractor'); }, get asset_posting() { return tr('common:shared.equipment'); }, get change_order_receipt() { return tr('projects:LedgerPanel.changeOrder'); }, get client_receipt() { return tr('projects:LedgerPanel.clientReceipt'); }, get direct_expense() { return tr('projects:LedgerPanel.directExpense'); }, get expense_reversal() { return tr('projects:LedgerPanel.reversal'); }, get manual() { return tr('projects:LedgerPanel.manual'); } };

/** Project ledger: the same rows, opening balance and running balance as the Balance Sheet, plus search / source filters. */
const LedgerPanel = ({ projectId, version, onOpenSource }) => {
    useLanguage();
    const [range, setRange] = useState('all');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [source, setSource] = useState('');
    const [search, setSearch] = useState('');
    const q = useDebounced(search.trim(), 300);
    const custom = range === 'custom';
    const ready = !custom || Boolean(from || to);
    const { data, error, loading, reload } = useResource((signal) => (ready ? financeApi.transactions(projectId, { range, ...(custom ? { from, to } : {}), source, search: q }, signal) : Promise.resolve(null)), [projectId, range, from, to, source, q, version]);
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const net = data?.net_cash ?? 0;
    return (
        <section className="flex flex-col gap-3" aria-label={tr('projects:LedgerPanel.projectLedger')}>
            <div className="flex flex-wrap items-end justify-between gap-2">
                <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:LedgerPanel.projectLedgerCreditsDebits')}</h3>
                {data && <p className="text-[12px] font-semibold tabular-nums"><span className="text-(--cms-success)">{tr('projects:LedgerPanel.credit', { total_credits: formatINR(data.total_credits) })}</span> <span className="ms-3 text-(--cms-danger)">{tr('projects:LedgerPanel.debit', { total_debits: formatINR(data.total_debits) })}</span> <span className={`ms-3 ${net < 0 ? 'text-(--cms-danger)' : 'text-(--cms-ink-2)'}`}>{tr('projects:LedgerPanel.net')} {net < 0 ? '-' : ''}{formatINR(Math.abs(net))}</span></p>}
            </div>
            <div className="cms-panel flex flex-wrap items-center gap-2 p-3">
                <input type="search" aria-label={tr('projects:LedgerPanel.searchLedger')} placeholder={tr('projects:LedgerPanel.searchVoucherDescriptionOrParty')} value={search} onChange={(e) => setSearch(e.target.value)} className="cms-field-control h-9 min-w-40 flex-1 text-[13px]" />
                <FilterSelect ariaLabel={tr('common:more.tbbe1fbe4')} value={range} onChange={setRange} options={RANGES.map(([value, label]) => ({ value, label }))} />
                {custom && <><input type="date" aria-label={tr('projects:LedgerPanel.ledgerFrom')} value={from} max={to || businessDate()} onChange={(e) => setFrom(e.target.value)} className="cms-field-control h-9 text-[13px]" /><input type="date" aria-label={tr('projects:LedgerPanel.ledgerTo')} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="cms-field-control h-9 text-[13px]" /></>}
                <FilterSelect ariaLabel={tr('common:more.t743d09da')} value={source} onChange={setSource} options={[{ value: '', label: tr('common:shared.allSources') }, ...(data?.sources ?? []).map((s) => ({ value: s, label: SOURCE_LABEL[s] ?? s }))]} />
            </div>
            {loading && !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p> : !data || data.rows.length === 0 ? <EmptyPanel title={tr('common:shared.noTransactions')}>{data?.filtered ? tr('projects:LedgerPanel.noLedgerEntriesMatchThese') : tr('projects:LedgerPanel.receiptsAndPaymentsAppearHere')}</EmptyPanel> : (
                <div className="cms-panel overflow-x-auto">
                    <table className="w-full min-w-[760px] text-start text-[12.5px]">
                        <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-3 py-2.5">{tr('common:shared.date')}</th><th className="px-3">{tr('common:shared.voucher')}</th><th className="px-3">{tr('common:shared.description')}</th><th className="px-3">{tr('common:shared.source')}</th><th className="px-3 text-end">{tr('projects:LedgerPanel.creditIn')}</th><th className="px-3 text-end">{tr('projects:LedgerPanel.debitOut')}</th><th className="px-3 text-end">{tr('projects:LedgerPanel.balance')}</th></tr></thead>
                        <tbody className="divide-y divide-(--cms-line)">
                            {data.opening_balance !== 0 && <tr className="bg-(--cms-subtle)"><td className="px-3 py-2" colSpan={6}>{tr('common:shared.openingBalance')}</td><td className="px-3 text-end tabular-nums">{formatINR(data.opening_balance)}</td></tr>}
                            {data.rows.map((r) => (
                                <tr key={r.id}>
                                    <td className="px-3 py-2 whitespace-nowrap text-(--cms-muted)">{formatDate(r.date)}</td>
                                    <td className="px-3 whitespace-nowrap font-semibold">{r.voucher_no}</td>
                                    <td className="px-3 text-(--cms-ink-2)">{r.particulars}</td>
                                    <td className="px-3 whitespace-nowrap">{SOURCE_TABS[r.source_module] ? <button type="button" className="font-semibold text-(--cms-accent-text) hover:underline" onClick={() => onOpenSource(SOURCE_TABS[r.source_module])}>{SOURCE_LABEL[r.source_module]}</button> : (SOURCE_LABEL[r.source_module ?? 'manual'] ?? r.source_module)}</td>
                                    <td className="px-3 text-end tabular-nums text-(--cms-success)">{r.credit ? formatINR(r.credit) : ''}</td>
                                    <td className="px-3 text-end tabular-nums text-(--cms-danger)">{r.debit ? formatINR(r.debit) : ''}</td>
                                    <td className={`px-3 text-end tabular-nums ${r.running_balance < 0 ? 'text-(--cms-danger)' : ''}`}>{formatINR(r.running_balance)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
};

export default LedgerPanel;
