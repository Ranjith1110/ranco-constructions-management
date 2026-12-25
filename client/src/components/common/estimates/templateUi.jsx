import { useState } from 'react';
import { FiChevronDown, FiChevronRight } from 'react-icons/fi';
import { Badge } from '../projects/projectUi';
import { INR, unitLabel, workTypeLabel } from './estimateFormat';
import { tr, useLanguage } from '../../../i18n';

export const PricingBadge = ({ status }) => {
    useLanguage();
    return <Badge tone={status === 'Priced' ? 'success' : status === 'Empty' ? 'neutral' : 'warning'}>{status}</Badge>;
};
export const TypeBadge = ({ builtin }) => {
    useLanguage();
    return <Badge tone={builtin ? 'info' : 'neutral'}>{builtin ? tr('estimates:templateUi.builtIn') : tr('estimates:templateUi.custom')}</Badge>;
};

const needs = (i) => ({ q: !(i.quantity > 0), s: !(i.selling_rate > 0), c: i.cost_rate !== undefined && !(i.cost_rate > 0) });

/** Read-only, expandable preview of a template tree: groups > scopes > items, with codes, units and pricing completeness per item. */
export const TemplateTree = ({ data, canCost }) => {
    useLanguage();
    const [open, setOpen] = useState({});
    const toggle = (k) => setOpen((o) => ({ ...o, [k]: !(o[k] ?? false) }));
    const setAll = (v) => setOpen(Object.fromEntries(data.groups.flatMap((g, gi) => [[`g${gi}`, v], ...g.scopes.map((_, si) => [`s${gi}.${si}`, v])])));
    const items = data.groups.flatMap((g) => g.scopes.flatMap((s) => s.items));
    const incomplete = items.filter((i) => { const n = needs(i); return n.q || n.s || (canCost && n.c); }).length;
    return (
        <div className="flex flex-col gap-2 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-(--cms-muted)">{tr('estimates:msg.pricingProgress', { items: items.length, priced: items.length - incomplete, incomplete, percent: items.length ? Math.floor(((items.length - incomplete) / items.length) * 100) : 0 })}</p>
                <div className="flex gap-3 text-xs"><button type="button" className="text-primary hover:underline" onClick={() => setAll(true)}>{tr('estimates:templateUi.expandAll')}</button><button type="button" className="text-primary hover:underline" onClick={() => setAll(false)}>{tr('estimates:templateUi.collapseAll')}</button></div>
            </div>
            {data.groups.length === 0 && <p className="text-(--cms-muted)">{tr('estimates:templateUi.thisTemplateHasNoGroups')}</p>}
            {data.groups.map((g, gi) => (
                <section key={gi} className="cms-panel overflow-hidden">
                    <button type="button" aria-expanded={open[`g${gi}`] ?? false} onClick={() => toggle(`g${gi}`)} className="flex w-full items-center gap-2 px-3 py-2.5 text-start font-bold text-(--cms-ink)">
                        {open[`g${gi}`] ? <FiChevronDown size={15} /> : <FiChevronRight size={15} className="rtl:-scale-x-100" />}{g.name}<span className="font-normal text-(--cms-muted)">{tr('estimates:templateUi.scopesItems', { count: g.scopes.length, value: g.scopes.reduce((n, s) => n + s.items.length, 0) })}</span>
                    </button>
                    {(open[`g${gi}`] ?? false) && g.scopes.map((s, si) => (
                        <div key={si} className="border-t border-(--cms-line)">
                            <button type="button" aria-expanded={open[`s${gi}.${si}`] ?? false} onClick={() => toggle(`s${gi}.${si}`)} className="flex w-full items-center gap-2 bg-(--cms-hover) px-4 py-2 text-start font-semibold text-(--cms-ink)">
                                {open[`s${gi}.${si}`] ? <FiChevronDown size={14} /> : <FiChevronRight size={14} className="rtl:-scale-x-100" />}{s.title}<span className="font-normal text-(--cms-muted)">{tr('estimates:templateUi.items2', { count: s.items.length })}</span>
                            </button>
                            {(open[`s${gi}.${si}`] ?? false) && (
                                <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-start"><thead><tr className="text-xs text-(--cms-muted)"><th className="px-4 py-1.5">{tr('common:shared.code')}</th><th className="px-2 py-1.5">{tr('common:shared.description')}</th><th className="px-2 py-1.5">{tr('common:shared.unit')}</th><th className="px-2 py-1.5 text-end">{tr('common:shared.qty')}</th><th className="px-2 py-1.5 text-end">{tr('common:shared.sellingRate')}</th>{canCost && <th className="px-2 py-1.5 text-end">{tr('common:shared.costRate')}</th>}<th className="px-4 py-1.5">{tr('estimates:templateUi.pricing')}</th></tr></thead>
                                    <tbody>{s.items.map((i, n) => { const x = needs(i); const miss = x.q || x.s || (canCost && x.c); return (
                                        <tr key={n} className="border-t border-(--cms-line) align-top"><td className="px-4 py-1.5 font-mono text-xs">{i.item_code ?? '—'}</td>
                                            <td className="px-2 py-1.5"><span className="text-(--cms-ink)">{i.description}</span>{i.work_type && <span className="ms-2 text-xs text-(--cms-muted)">{workTypeLabel(i.work_type)}</span>}{i.specification && <p className="text-xs text-(--cms-muted)">{i.specification}</p>}</td>
                                            <td className="px-2 py-1.5">{unitLabel(i.unit)}</td><td className="px-2 py-1.5 text-end tabular-nums">{x.q ? '—' : i.quantity}</td><td className="px-2 py-1.5 text-end tabular-nums">{x.s ? '—' : INR(i.selling_rate)}</td>{canCost && <td className="px-2 py-1.5 text-end tabular-nums">{x.c ? '—' : INR(i.cost_rate)}</td>}
                                            <td className="px-4 py-1.5"><Badge tone={miss ? 'warning' : 'success'}>{miss ? tr('estimates:templateUi.needsPricing') : tr('estimates:templateUi.priced2')}</Badge></td></tr>); })}</tbody></table></div>
                            )}
                        </div>
                    ))}
                </section>
            ))}
        </div>
    );
};
