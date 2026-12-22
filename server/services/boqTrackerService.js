import pool from '../config/db.js';
import { fromPaise, percentOfPaise } from '../utils/money.js';
import { paise } from './financeLedger.js';
import { loadProject } from './projectAccess.js';
import { priceItem } from './boqCalc.js';
import { loadRaw } from './boqService.js';

// Project BOQ Tracker (internal: it shows cost budgets, so admin / project manager only, via loadProject 'manage').
//   Quoted value      pre-tax selling amount of the BOQ items of the scopes linked to the phase (current values, i.e. including APPROVED revisions)
//   Cost budget       sum of internal cost amounts of the same items
//   Actual cost       expenses recorded against the phase (direct expenses not reversed). Other cash costs (vendor payments, labour, subcontracts) carry no
//                     phase and are therefore reported as UNALLOCATED, never dropped.
//   Remaining cost    Cost budget - Actual cost (negative = overspent)
//   Progress %        the phase's own progress from site tracking
//   Estimated work value = Quoted value x Progress %   (an ESTIMATE of work done; NOT an invoice, NOT revenue, NOT cash received)
//   Client payments   receipts recorded against the phase; receipts without a phase are shown as unallocated
// Inventory consumption for the project (net of returns), by phase. Read from the inventory movement ledger; never from the cash ledger.
async function materialConsumption(projectId) {
    const rows = (await pool.query(`SELECT phase_id, COALESCE(SUM(value) FILTER (WHERE movement_type = 'issue'), 0) AS issued, COALESCE(SUM(value) FILTER (WHERE movement_type = 'issue_return'), 0) AS returned
                                      FROM stock_movements WHERE project_id = $1 AND movement_type IN ('issue', 'issue_return') GROUP BY phase_id`, [projectId])).rows;
    const byPhase = new Map(); let issued = 0; let returned = 0; let unphased = 0;
    for (const r of rows) {
        const net = paise(r.issued) - paise(r.returned); issued += paise(r.issued); returned += paise(r.returned);
        if (r.phase_id) byPhase.set(r.phase_id, net); else unphased += net;
    }
    return { byPhase, summary: { issued_cost: fromPaise(issued), returned_cost: fromPaise(returned), net_cost: fromPaise(issued - returned), without_phase: fromPaise(unphased), is_cash: false } };
}

export async function tracker(user, projectId) {
    const project = await loadProject(pool, user, projectId, 'manage');
    const est = (await pool.query("SELECT id, estimate_no, project_name, baseline_quoted::float8 AS baseline_quoted, baseline_tax::float8 AS baseline_tax, baseline_cost::float8 AS baseline_cost, frozen_at FROM estimates WHERE project_id = $1 AND status = 'converted'", [projectId])).rows[0];
    const materials = await materialConsumption(projectId);
    if (!est) return { project: { id: project.id, name: project.name }, estimate: null, phases: [], material_consumption: materials.summary };
    const raw = await loadRaw(pool, est.id);
    const phases = (await pool.query('SELECT id, name, progress::float8 AS progress, status FROM project_phases WHERE project_id = $1 AND deleted_at IS NULL ORDER BY sequence_order, id', [projectId])).rows;
    const spent = (await pool.query('SELECT phase_id, COALESCE(SUM(amount), 0) AS total FROM direct_expenses WHERE project_id = $1 AND reversed_at IS NULL AND phase_id IS NOT NULL GROUP BY phase_id', [projectId])).rows;
    const recv = (await pool.query('SELECT phase_id, COALESCE(SUM(amount), 0) AS total FROM client_receipts WHERE project_id = $1 AND phase_id IS NOT NULL GROUP BY phase_id', [projectId])).rows;
    const ledger = (await pool.query(`SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type = 'expense' AND category IS DISTINCT FROM 'reversal'), 0) - COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income' AND category = 'reversal'), 0) AS spent,
                                              COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income' AND COALESCE(category, 'client_receipt') IN ('client_receipt', 'change_order_receipt')), 0) AS received
                                         FROM project_finance WHERE project_id = $1`, [projectId])).rows[0];
    const phaseOfScope = new Map(raw.scopes.map((s) => [s.id, s.phase_id]));
    const bucket = new Map();
    const unmapped = { selling: 0, cost: 0 };
    const pending = { n: 0 };
    for (const it of raw.items) {
        const p = priceItem(it);
        const ph = phaseOfScope.get(it.scope_id);
        if (it.revision_pending) pending.n += 1;
        if (!ph) { unmapped.selling += p.selling; unmapped.cost += p.cost; continue; }
        const b = bucket.get(ph) ?? { selling: 0, cost: 0 };
        b.selling += p.selling; b.cost += p.cost; bucket.set(ph, b);
    }
    let allocatedSpent = 0; let allocatedRecv = 0;
    const rows = phases.map((ph) => {
        const b = bucket.get(ph.id) ?? { selling: 0, cost: 0 };
        const actual = paise(spent.find((s) => s.phase_id === ph.id)?.total ?? 0);
        const received = paise(recv.find((s) => s.phase_id === ph.id)?.total ?? 0);
        allocatedSpent += actual; allocatedRecv += received;
        return {
            phase_id: ph.id, phase_name: ph.name, phase_status: ph.status,
            scopes: raw.scopes.filter((s) => s.phase_id === ph.id).map((s) => ({ id: s.id, title: s.title })),
            quoted_value: fromPaise(b.selling), cost_budget: fromPaise(b.cost), actual_cost: fromPaise(actual), remaining_cost_budget: fromPaise(b.cost - actual),
            progress_pct: ph.progress, estimated_work_value: fromPaise(percentOfPaise(b.selling, ph.progress)), client_payments_received: fromPaise(received),
        };
    });
    const totalSpent = paise(ledger.spent); const totalRecv = paise(ledger.received);
    const linkedQuoted = rows.reduce((n, r) => n + Math.round(r.quoted_value * 100), 0);
    const linkedCost = rows.reduce((n, r) => n + Math.round(r.cost_budget * 100), 0);
    return {
        project: { id: project.id, name: project.name },
        estimate: { id: est.id, estimate_no: est.estimate_no, baseline_quoted: est.baseline_quoted, baseline_tax: est.baseline_tax, baseline_cost: est.baseline_cost, frozen_at: est.frozen_at },
        phases: rows,
        unmapped_scopes: { count: raw.scopes.filter((s) => !s.phase_id).length, quoted_value: fromPaise(unmapped.selling), cost_budget: fromPaise(unmapped.cost) },
        unallocated: { expenses: fromPaise(Math.max(0, totalSpent - allocatedSpent)), client_payments: fromPaise(Math.max(0, totalRecv - allocatedRecv)), note: 'Costs and receipts that carry no phase (vendor payments, labour, subcontracts, general receipts) are shown here instead of being ignored.' },
        totals: {
            quoted_value: fromPaise(linkedQuoted + unmapped.selling), linked_quoted_value: fromPaise(linkedQuoted), cost_budget: fromPaise(linkedCost + unmapped.cost),
            actual_cost: fromPaise(totalSpent), remaining_cost_budget: fromPaise(linkedCost + unmapped.cost - totalSpent),
            estimated_work_value: rows.reduce((n, r) => n + r.estimated_work_value, 0), client_payments_received: fromPaise(totalRecv),
        },
        material_consumption: materials.summary,
        pending_revisions: (await pool.query("SELECT COUNT(*)::int AS n FROM boq_revisions WHERE estimate_id = $1 AND status = 'proposed'", [est.id])).rows[0].n,
        unlinked_approved_revisions: (await pool.query("SELECT COUNT(*)::int AS n FROM boq_revisions WHERE estimate_id = $1 AND status = 'approved' AND change_order_id IS NULL AND commercial_impact <> 0", [est.id])).rows[0].n,
        definitions: {
            remaining_cost_budget: 'Cost budget minus actual cost.',
            estimated_work_value: 'Quoted value x phase progress. An estimate of work done, not an invoice, revenue or cash.',
            material_consumption: 'Stock issued to the project from inventory at its weighted-average cost, less returns. It is a cost of materials used, NOT cash, and is shown beside (never added to) the cash actuals so a material that was both paid for and issued is not counted twice.',
            actual_cost: 'Totals are the whole project ledger; per-phase actuals include only expenses recorded against a phase.',
        },
    };
}
