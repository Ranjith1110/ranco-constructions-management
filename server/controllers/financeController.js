import pool from '../config/db.js';
import * as v from '../services/projectValidation.js';
import { loadProject } from '../services/projectAccess.js';
import { postTransaction } from '../services/financeLedger.js';
import { withTransaction } from '../utils/transaction.js';
import { isAbsent, isOptionalDate, isOptionalText, rejectIf, toMoney } from '../middleware/validateMiddleware.js';

export const getProjectFinance = async (req, res, next) => {
    try {
        const { projectId } = req.params;
        await loadProject(pool, req.user, Number(projectId), 'finance');
        const [entriesRes, totalsRes] = await Promise.all([
            pool.query(
                'SELECT * FROM project_finance WHERE project_id = $1 ORDER BY entry_date DESC, id DESC',
                [projectId]
            ),
            pool.query(
                `SELECT
                    COALESCE(SUM(amount) FILTER (WHERE entry_type = 'income'), 0)::numeric AS total_income,
                    COALESCE(SUM(amount) FILTER (WHERE entry_type = 'expense'), 0)::numeric AS total_expense
                 FROM project_finance
                 WHERE project_id = $1`,
                [projectId]
            ),
        ]);

        const { total_income, total_expense } = totalsRes.rows[0];
        res.json({
            summary: {
                totalIncome: Number(total_income),
                totalExpense: Number(total_expense),
                profit: Number(total_income) - Number(total_expense),
            },
            entries: entriesRes.rows,
        });
    } catch (error) {
        next(error);
    }
};

export const addFinanceEntry = async (req, res, next) => {
    try {
        const { projectId } = req.params;
        await loadProject(pool, req.user, Number(projectId), 'pay');
        const {
            entry_type,
            phase,
            source,
            vendor_or_party,
            payment_type = 'Partial Payment',
            amount,
            balance = 0,
            description,
            entry_date,
        } = req.body;

        if (!['income', 'expense'].includes(entry_type) || !amount) {
            return res.status(400).json({ message: 'Valid entry_type (income/expense) and amount are required' });
        }

        const amountValue = toMoney(amount, { min: 0 });
        const balanceValue = isAbsent(balance) ? 0 : toMoney(balance, { min: -999999999999.99 });
        if (
            rejectIf(res, amountValue === null || amountValue === 0, 'Amount must be a positive number') ||
            rejectIf(res, balanceValue === null, 'Balance must be a valid number') ||
            rejectIf(res, !isOptionalDate(entry_date), 'entry_date must be a valid date (YYYY-MM-DD)') ||
            rejectIf(res, !isOptionalText(phase, 120), 'phase must be at most 120 characters') ||
            rejectIf(res, !isOptionalText(source, 60), 'source must be at most 60 characters') ||
            rejectIf(res, !isOptionalText(vendor_or_party, 150), 'vendor_or_party must be at most 150 characters') ||
            rejectIf(res, !isOptionalText(payment_type, 40), 'payment_type must be at most 40 characters') ||
            rejectIf(res, !isOptionalText(description, 5000), 'description must be at most 5000 characters')
        ) {
            return undefined;
        }

        // Manual entries go through the same ledger service as every other module (voucher number, category, recorded_by).
        const entry = await withTransaction(async (db) => {
            const posted = await postTransaction(db, {
                projectId: Number(projectId), direction: entry_type === 'income' ? 'CREDIT' : 'DEBIT', category: entry_type === 'income' ? 'client_receipt' : 'other_expense',
                amount: amountValue, date: entry_date || v.today(), sourceModule: 'manual', description: description || null, party: vendor_or_party || null, actorId: req.user.id,
            });
            await db.query('UPDATE project_finance SET phase = $2, source = COALESCE($3, source), payment_type = $4, balance = $5 WHERE id = $1', [posted.id, phase || null, source || null, payment_type, balanceValue]);
            return (await db.query('SELECT * FROM project_finance WHERE id = $1', [posted.id])).rows[0];
        });
        res.status(201).json({ entry });

    } catch (error) {
        if (error.code === '23503') return res.status(404).json({ message: 'Project not found' });
        next(error);
    }
};