import { useState } from 'react';
import { FiChevronDown, FiChevronRight } from 'react-icons/fi';
import { Badge } from '../projects/projectUi';
import { INR, unitLabel, workTypeLabel } from './estimateFormat';

export const PricingBadge = ({ status }) => <Badge tone={status === 'Priced' ? 'success' : status === 'Empty' ? 'neutral' : 'warning'}>{status}</Badge>;
export const TypeBadge = ({ builtin }) => <Badge tone={builtin ? 'info' : 'neutral'}>{builtin ? 'Built-in' : 'Custom'}</Badge>;

const needs = (i) => ({ q: !(i.quantity > 0), s: !(i.selling_rate > 0), c: i.cost_rate !== undefined && !(i.cost_rate > 0) });

/** Read-only, expandable preview of a template tree: groups > scopes > items, with codes, units and pricing completeness per item. */
export const TemplateTree = ({ data, canCost }) => {
    const [open, setOpen] = useState({});
    const toggle = (k) => setOpen((o) => ({ ...o, [k]: !(o[k] ?? false) }));
    const setAll = (v) => setOpen(Object.fromEntries(data.groups.flatMap((g, gi) => [[`g${gi}`, v], ...g.scopes.map((_, si) => [`s${gi}.${si}`, v])])));
    const items = data.groups.flatMap((g) => g.scopes.flatMap((s) => s.items));
    const incomplete = items.filter((i) => { const n = needs(i); return n.q || n.s || (canCost && n.c); }).length;
    return (
        <div className="flex flex-col gap-2 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-(--cms-muted)">{items.length} items · {items.length - incomplete} priced · {incomplete} need pricing ({items.length ? Math.floor(((items.length - incomplete) / items.length) * 100) : 0}% complete)</p>
                <div className="flex gap-3 text-xs"><button type="button" className="text-primary hover:underline" onClick={() => setAll(true)}>Expand all</button><button type="button" className="text-primary hover:underline" onClick={() => setAll(false)}>Collapse all</button></div>
            </div>
            {data.groups.length === 0 && <p className="text-(--cms-muted)">This template has no groups yet.</p>}
            {data.groups.map((g, gi) => (
                <section key={gi} className="cms-panel overflow-hidden">
                    <button type="button" aria-expanded={open[`g${gi}`] ?? false} onClick={() => toggle(`g${gi}`)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left font-bold text-(--cms-ink)">
                        {open[`g${gi}`] ? <FiChevronDown size={15} /> : <FiChevronRight size={15} />}{g.name}<span className="font-normal text-(--cms-muted)">· {g.scopes.length} scopes · {g.scopes.reduce((n, s) => n + s.items.length, 0)} items</span>
                    </button>
                    {(open[`g${gi}`] ?? false) && g.scopes.map((s, si) => (
                        <div key={si} className="border-t border-(--cms-line)">
                            <button type="button" aria-expanded={open[`s${gi}.${si}`] ?? false} onClick={() => toggle(`s${gi}.${si}`)} className="flex w-full items-center gap-2 bg-(--cms-hover) px-4 py-2 text-left font-semibold text-(--cms-ink)">
                                {open[`s${gi}.${si}`] ? <FiChevronDown size={14} /> : <FiChevronRight size={14} />}{s.title}<span className="font-normal text-(--cms-muted)">· {s.items.length} items</span>
                            </button>
                            {(open[`s${gi}.${si}`] ?? false) && (
                                <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left"><thead><tr className="text-xs text-(--cms-muted)"><th className="px-4 py-1.5">Code</th><th className="px-2 py-1.5">Description</th><th className="px-2 py-1.5">Unit</th><th className="px-2 py-1.5 text-right">Qty</th><th className="px-2 py-1.5 text-right">Selling rate</th>{canCost && <th className="px-2 py-1.5 text-right">Cost rate</th>}<th className="px-4 py-1.5">Pricing</th></tr></thead>
                                    <tbody>{s.items.map((i, n) => { const x = needs(i); const miss = x.q || x.s || (canCost && x.c); return (
                                        <tr key={n} className="border-t border-(--cms-line) align-top"><td className="px-4 py-1.5 font-mono text-xs">{i.item_code ?? '—'}</td>
                                            <td className="px-2 py-1.5"><span className="text-(--cms-ink)">{i.description}</span>{i.work_type && <span className="ms-2 text-xs text-(--cms-muted)">{workTypeLabel(i.work_type)}</span>}{i.specification && <p className="text-xs text-(--cms-muted)">{i.specification}</p>}</td>
                                            <td className="px-2 py-1.5">{unitLabel(i.unit)}</td><td className="px-2 py-1.5 text-right tabular-nums">{x.q ? '—' : i.quantity}</td><td className="px-2 py-1.5 text-right tabular-nums">{x.s ? '—' : INR(i.selling_rate)}</td>{canCost && <td className="px-2 py-1.5 text-right tabular-nums">{x.c ? '—' : INR(i.cost_rate)}</td>}
                                            <td className="px-4 py-1.5"><Badge tone={miss ? 'warning' : 'success'}>{miss ? 'Needs pricing' : 'Priced'}</Badge></td></tr>); })}</tbody></table></div>
                            )}
                        </div>
                    ))}
                </section>
            ))}
        </div>
    );
};
