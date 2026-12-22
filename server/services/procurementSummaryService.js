import pool from '../config/db.js';
import { canViewFinance, canProcure, loadProject } from './projectAccess.js';
import { paise } from './financeLedger.js';

// Project procurement KPIs. Every figure is defined here and computed from stored records, never from the browser.
//   total_committed       issued purchase orders (not cancelled) + legacy manual commitments recorded on the Procurement page.
//                         Subcontract contract values are shown separately (subcontract_committed) and are NOT added in, so a
//                         subcontract entered in both places is never double counted without the user seeing it.
//   open_purchase_orders  number of ISSUED purchase orders that still have an outstanding balance.
//   pending_approvals     quotations waiting for a decision (submitted or under review) + bid packages with no award yet that have quotations.
//   vendor_payments_due   outstanding balance of issued purchase orders (grand total - payments recorded). A liability, not cash paid.
//   vendor_payments_made  sum of recorded purchase order payments (the cash that really left; each has exactly one ledger entry).
//   budget_variance       project budget - (total committed + subcontract committed). Positive = headroom, negative = over budget; null when no budget is set.
export async function summary(user, projectId) {
    const project = await loadProject(pool, user, projectId, 'read');
    const one = async (sql) => (await pool.query(sql, [projectId])).rows[0];
    const po = await one(`SELECT COALESCE(SUM(grand_total) FILTER (WHERE status = 'issued'), 0) AS committed,
                                 COUNT(*) FILTER (WHERE status = 'issued' AND grand_total > COALESCE(paid.p, 0))::int AS open_count,
                                 COALESCE(SUM(grand_total - COALESCE(paid.p, 0)) FILTER (WHERE status = 'issued'), 0) AS due,
                                 COALESCE(SUM(COALESCE(paid.p, 0)) FILTER (WHERE status = 'issued'), 0) AS made
                            FROM purchase_orders o LEFT JOIN LATERAL (SELECT SUM(amount) AS p FROM purchase_order_payments WHERE purchase_order_id = o.id) paid ON true
                           WHERE o.project_id = $1`);
    const legacy = await one("SELECT COALESCE(SUM(committed_amount), 0) AS total FROM project_procurement WHERE project_id = $1 AND status NOT ILIKE 'cancel%'");
    const sub = await one("SELECT COALESCE(SUM(contract_value), 0) AS total FROM subcontracts WHERE project_id = $1 AND status IN ('executed', 'in_progress', 'completed', 'closed')");
    const pending = await one(`SELECT (SELECT COUNT(*)::int FROM quotations WHERE project_id = $1 AND status IN ('submitted', 'under_review'))
                                    + (SELECT COUNT(*)::int FROM bid_packages b WHERE b.project_id = $1 AND b.status IN ('open', 'closed') AND EXISTS (SELECT 1 FROM quotations q WHERE q.bid_package_id = b.id AND q.status <> 'cancelled')) AS n`);
    const committed = paise(po.committed) + paise(legacy.total);
    const budget = project.budget === null || project.budget === undefined ? null : paise(project.budget);
    const showMoney = canViewFinance(user) || canProcure(user);
    const base = { pending_approvals: pending.n, open_purchase_orders: po.open_count };
    if (!showMoney) return { kpis: base, definitions: DEFINITIONS };
    return {
        kpis: {
            ...base,
            total_committed: committed / 100,
            subcontract_committed: paise(sub.total) / 100,
            vendor_payments_due: paise(po.due) / 100,
            vendor_payments_made: paise(po.made) / 100,
            budget: budget === null ? null : budget / 100,
            budget_variance: budget === null ? null : (budget - committed - paise(sub.total)) / 100,
        },
        definitions: DEFINITIONS,
    };
}

export const DEFINITIONS = Object.freeze({
    total_committed: 'Issued purchase orders plus manual commitments. A commitment is an obligation, not cash paid.',
    open_purchase_orders: 'Issued purchase orders that still have an outstanding balance.',
    pending_approvals: 'Quotations submitted or under review, plus bid packages awaiting an award.',
    vendor_payments_due: 'Outstanding balance on issued purchase orders (order total minus payments recorded).',
    budget_variance: 'Project budget minus (total committed + subcontract contracts). Positive means headroom.',
});
