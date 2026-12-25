import { useState } from 'react';
import { formatDate, formatINR } from '../projectFormat';
import { projectApi } from '../projectApi';
import { useResource } from '../projectHooks';
import { tr, useLanguage } from '../../../../i18n';
import { tv } from '../../../../i18n/values';

const TYPE = { advance: 'Advance', partial: 'Partial', full: 'Full' };

/** Collapsible payment history for one worker; loaded only when opened. */
export const LabourPaymentHistory = ({ projectId, worker, version }) => {
    useLanguage();
    const [open, setOpen] = useState(false);
    const { data, error, loading } = useResource((signal) => (open ? projectApi.labourPayments(projectId, worker.id, signal) : Promise.resolve(null)), [open, projectId, worker.id, version, worker.paid_total]);
    return (
        <div>
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="text-xs font-semibold text-primary hover:underline dark:text-(--cms-accent-text)">{open ? tr('projects:LabourPaymentHistory.hidePaymentHistory') : tr('common:shared.paymentHistory')}</button>
            {open && (error ? <p className="mt-2 text-xs text-(--cms-danger)">{error}</p> : loading || !data ? <p className="mt-2 text-xs text-(--cms-muted)">{tr('common:shared.loading')}</p> : data.payments.length === 0 ? <p className="mt-2 text-xs text-(--cms-muted)">{tr('projects:LabourPaymentHistory.noPaymentsYet')}</p> : (
                <ul className="mt-2 flex flex-col gap-1.5">
                    {data.payments.map((p) => (
                        <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-(--cms-subtle) px-3 py-1.5 text-xs text-(--cms-ink-2)">
                            <span className="flex flex-wrap gap-x-3"><span className="font-semibold tabular-nums">{formatINR(p.amount)}</span><span>{TYPE[p.payment_type]}</span><span>{tv(p.payment_mode)}</span>{p.voucher_no && <span className="text-(--cms-muted)">{p.voucher_no}</span>}</span>
                            <span className="text-(--cms-muted)">{formatDate(p.paid_on)}{p.recorded_by_name ? ` · ${p.recorded_by_name}` : ''}</span>
                        </li>
                    ))}
                </ul>
            ))}
        </div>
    );
};
