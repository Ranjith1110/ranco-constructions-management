import pool from '../config/db.js';
import { loadProject } from '../services/projectAccess.js';
import { isAbsent, isOptionalDate, isOptionalText, isText, rejectIf, toMoney } from '../middleware/validateMiddleware.js';

export const getProjectProcurement = async (req, res, next) => {
    try {
        const { projectId } = req.params;
        await loadProject(pool, req.user, Number(projectId), 'read');
        const result = await pool.query(
            'SELECT * FROM project_procurement WHERE project_id = $1 ORDER BY created_at DESC',
            [projectId]
        );
        res.json({ commitments: result.rows });
    } catch (error) {
        next(error);
    }
};

export const createProcurementEntry = async (req, res, next) => {
    try {
        const { projectId } = req.params;
        await loadProject(pool, req.user, Number(projectId), 'procure');
        const {
            vendor_name,
            code,
            commitment_type = 'Subcontract',
            cost_code,
            original_amount = 0,
            committed_amount = 0,
            status = 'Executed',
            valid_until,
            line_items = [],
        } = req.body;

        if (!vendor_name) {
            return res.status(400).json({ message: 'Vendor name is required' });
        }

        const originalValue = isAbsent(original_amount) ? 0 : toMoney(original_amount);
        const committedValue = isAbsent(committed_amount) ? 0 : toMoney(committed_amount);
        if (
            rejectIf(res, !isText(vendor_name, 150), 'Vendor name must be text of at most 150 characters') ||
            rejectIf(res, originalValue === null, 'original_amount must be a non-negative number') ||
            rejectIf(res, committedValue === null, 'committed_amount must be a non-negative number') ||
            rejectIf(res, !isOptionalDate(valid_until), 'valid_until must be a valid date (YYYY-MM-DD)') ||
            rejectIf(res, !Array.isArray(line_items), 'line_items must be an array') ||
            rejectIf(res, !isOptionalText(code, 60), 'code must be at most 60 characters') ||
            rejectIf(res, !isOptionalText(commitment_type, 60), 'commitment_type must be at most 60 characters') ||
            rejectIf(res, !isOptionalText(cost_code, 80), 'cost_code must be at most 80 characters') ||
            rejectIf(res, !isOptionalText(status, 40), 'status must be at most 40 characters')
        ) {
            return undefined;
        }

        const result = await pool.query(
            `INSERT INTO project_procurement
                (project_id, vendor_name, code, commitment_type, cost_code, original_amount, committed_amount, status, valid_until, line_items)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING *`,
            [
                projectId,
                vendor_name.trim(),
                code || null,
                commitment_type,
                cost_code || null,
                originalValue,
                committedValue,
                status,
                valid_until || null,
                JSON.stringify(line_items),
            ]
        );

        res.status(201).json({ commitment: result.rows[0] });
    } catch (error) {
        if (error.code === '23503') return res.status(404).json({ message: 'Project not found' });
        next(error);
    }
};