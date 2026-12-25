import { useState } from 'react';
import { FiArchive, FiCornerUpLeft, FiEdit2, FiPlus } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { useDebounced } from '../../leads/leadHooks';
import { messageOf, useResource, useSubmit } from '../projectHooks';
import { formatDate, formatINR } from '../projectFormat';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice, FilterSelect, FormError } from '../projectUi';
import { financeApi } from './financeApi';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const SOURCE_FILTERS = [['', 'All sources'], ['direct_expense', 'Direct'], ['labour_payment', 'Labour'], ['subcontract_payment', 'Subcontractor'], ['asset_posting', 'Equipment'], ['manual', 'Manual']];
const PAGE = 20;
const tiny = 'grid h-7 w-7 place-items-center rounded-md text-(--cms-muted) hover:bg-(--cms-hover) hover:text-(--cms-accent-text)';

const ReverseDialog = ({ projectId, expense, onClose, onDone, notify }) => {
    useLanguage();
    const [reason, setReason] = useState('');
    const { busy, error, run } = useSubmit(onClose);
    return (
        <ConfirmDialog id="reverse-title" title={tr('projects:ExpensePanels.reverseExpense')} confirmText={tr('common:more.t40b26e89')} busy={busy} error={error} onCancel={onClose}
            onConfirm={() => (reason.trim().length < 3 ? undefined : run(async () => { await financeApi.reverseExpense(projectId, expense.ledger_id, { reason }); notify(tr('projects:ExpensePanels.expenseReversed')); await onDone(); }))}>
            <p>{tr('projects:ExpensePanels.theOriginalEntry')} <strong>{expense.voucher_no}</strong> {tr('projects:ExpensePanels.staysInTheLedgerAnd', { amount: formatINR(expense.amount) })} <strong>{tr('projects:ExpensePanels.not')}</strong> {tr('projects:ExpensePanels.aCashRefund')}</p>
            <Input label={tr('common:shared.reason')} required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </ConfirmDialog>
    );
};

/** Expense log: each actual payment once, from the central ledger, with direct-expense detail where it exists. */
export const ExpenseLog = ({ projectId, version, canReverse, onChanged, notify }) => {
    useLanguage();
    const [search, setSearch] = useState('');
    const [source, setSource] = useState('');
    const [offset, setOffset] = useState(0);
    const [reversing, setReversing] = useState(null);
    const q = useDebounced(search.trim(), 300);
    const { data, error, loading, reload } = useResource((signal) => financeApi.expenses(projectId, { search: q, source, limit: PAGE, offset }, signal), [projectId, q, source, offset, version]);
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const rows = data?.expenses ?? [];
    return (
        <section className="flex flex-col gap-3" aria-label={tr('projects:ExpensePanels.expenseLog')}>
            <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:ExpensePanels.expenseLog')}</h3>
            <div className="cms-panel flex flex-wrap items-center gap-2 p-3">
                <input type="search" aria-label={tr('projects:ExpensePanels.searchExpenses')} placeholder={tr('common:shared.search')} value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} className="cms-field-control h-9 min-w-28 flex-1 text-[13px]" />
                <FilterSelect ariaLabel={tr('common:more.tb36ab634')} value={source} onChange={(s) => { setSource(s); setOffset(0); }} options={SOURCE_FILTERS.map(([value, label]) => ({ value, label }))} />
            </div>
            {loading && !data ? <p className="text-[13px] text-(--cms-muted)" role="status">{tr('common:shared.loading')}</p> : rows.length === 0 ? <EmptyPanel title={tr('projects:ExpensePanels.noExpensesRecorded')}>{tr('projects:ExpensePanels.paymentsYouRecordHereAnd')}</EmptyPanel> : (
                <ul className="flex flex-col gap-2">
                    {rows.map((e) => (
                        <li key={e.ledger_id} className="cms-panel flex items-start justify-between gap-2 p-3">
                            <div className="min-w-0">
                                <p className={`truncate text-[13px] font-semibold ${e.reversed_at ? 'text-(--cms-muted) line-through' : 'text-(--cms-ink)'}`}>{e.category_name ?? e.source_label}{e.payee ? ` · ${e.payee}` : ''}</p>
                                <p className="truncate text-[12px] text-(--cms-ink-2)">{e.description}</p>
                                <p className="text-[11.5px] text-(--cms-muted)">{formatDate(e.date)} · {e.voucher_no ?? '—'} · {tv(e.payment_mode ?? '—')}{e.reference ? ` · ${e.reference}` : ''}{e.recorded_by_name ? ` · ${e.recorded_by_name}` : ''}</p>
                                <div className="mt-1 flex flex-wrap gap-1"><Badge tone="neutral">{e.source_label}</Badge>{e.gst_amount > 0 && <Badge tone="info">{tr('projects:ExpensePanels.gst', { gst_amount: formatINR(e.gst_amount), gst_rate: e.gst_rate })}</Badge>}{e.reversed_at && <Badge tone="danger">{tr('projects:ExpensePanels.reversed')}</Badge>}</div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                                <p className="text-[14px] font-bold tabular-nums text-(--cms-danger)">{formatINR(e.amount)}</p>
                                {canReverse && e.reversible && <button type="button" className={tiny} aria-label={tr('projects:ExpensePanels.reverse', { voucher_no: e.voucher_no })} onClick={() => setReversing(e)}><FiCornerUpLeft size={14} /></button>}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {data && data.total > PAGE && (
                <div className="flex items-center justify-between text-[12px] text-(--cms-muted)">
                    <span>{tr('projects:ExpensePanels.of', { value: offset + 1, value2: Math.min(offset + PAGE, data.total), total: data.total })}</span>
                    <span className="flex gap-2"><Button text={tr('common:shared.previous')} variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(offset - PAGE, 0))} /><Button text={tr('common:shared.next')} variant="secondary" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)} /></span>
                </div>
            )}
            {reversing && <ReverseDialog projectId={projectId} expense={reversing} onClose={() => setReversing(null)} onDone={async () => { await onChanged(); }} notify={notify} />}
        </section>
    );
};

/** Expense categories: add, rename (custom ones), archive (unused ones). Built-in names are protected. */
export const ExpenseCategories = ({ canManage, version, onChanged, notify }) => {
    useLanguage();
    const [name, setName] = useState('');
    const [problem, setProblem] = useState('');
    const [editing, setEditing] = useState(null);
    const { data, error, reload } = useResource((signal) => financeApi.categories({}, signal), [version]);
    const act = async (work, okMessage) => {
        setProblem('');
        try { await work(); notify(okMessage); await onChanged(); reload(); } catch (e) { setProblem(messageOf(e)); }
    };
    return (
        <section className="cms-panel flex flex-col gap-3 p-3" aria-label={tr('projects:ExpensePanels.expenseCategories')}>
            <h3 className="text-sm font-semibold text-(--cms-ink)">{tr('projects:ExpensePanels.expenseCategories')}</h3>
            {canManage && (
                <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) act(async () => { await financeApi.createCategory({ name }); setName(''); }, tr('common:more.t73900ed4')); }}>
                    <input aria-label={tr('projects:ExpensePanels.newCategoryName')} placeholder={tr('projects:ExpensePanels.newCategoryName')} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="cms-field-control h-9 min-w-0 flex-1 text-[13px]" />
                    <button type="submit" aria-label={tr('common:shared.addCategory')} className="cms-button" data-variant="secondary" disabled={!name.trim()}><FiPlus size={14} /></button>
                </form>
            )}
            <FormError message={problem} />
            {error && <ErrorNotice message={error} onRetry={reload} />}
            {data && (data.categories.length === 0 ? <p className="text-[12px] text-(--cms-muted)">{tr('projects:ExpensePanels.noCategoriesYet')}</p> : (
                <ul className="flex flex-col divide-y divide-(--cms-line)">
                    {data.categories.map((c) => (
                        <li key={c.id} className="flex items-center justify-between gap-2 py-1.5 text-[13px]">
                            {editing?.id === c.id ? (
                                <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); act(async () => { await financeApi.updateCategory(c.id, { name: editing.name }); setEditing(null); }, tr('common:more.t96e0436e')); }}>
                                    <input aria-label={tr('common:shared.categoryName')} autoFocus value={editing.name} onChange={(e) => setEditing({ id: c.id, name: e.target.value })} maxLength={80} className="cms-field-control h-8 min-w-0 flex-1 text-[13px]" />
                                    <Button text={tr('common:shared.save')} variant="secondary" type="submit" /><Button text={tr('common:shared.cancel')} variant="secondary" onClick={() => setEditing(null)} />
                                </form>
                            ) : (
                                <>
                                    <span className="min-w-0 truncate text-(--cms-ink-2)">{c.name}{c.is_system && <span className="ms-1 text-[11px] text-(--cms-muted)">{tr('projects:ExpensePanels.builtIn')}</span>}</span>
                                    {canManage && (
                                        <span className="flex shrink-0 items-center">
                                            {!c.is_system && <button type="button" className={tiny} aria-label={tr('projects:ExpensePanels.rename', { name: c.name })} onClick={() => setEditing({ id: c.id, name: c.name })}><FiEdit2 size={13} /></button>}
                                            <button type="button" className={tiny} aria-label={tr('projects:ExpensePanels.archive', { name: c.name })} title={c.usage_count ? tr('projects:ExpensePanels.inUseCannotBeArchived') : tr('common:shared.archive')} disabled={c.usage_count > 0} onClick={() => act(() => financeApi.updateCategory(c.id, { archived: true }), tr('common:more.tccea5b8a'))}><FiArchive size={13} /></button>
                                        </span>
                                    )}
                                </>
                            )}
                        </li>
                    ))}
                </ul>
            ))}
        </section>
    );
};
