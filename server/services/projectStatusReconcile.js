import { reconcileProject } from './projectService.js';

// Repairs projects whose stored status disagrees with their authoritative phase progress (same rule as live updates:
// On Hold, Cancelled and deleted projects are never touched). apply:false only reports what would change.
export async function reconcileAll(db, { apply = false } = {}) {
  const { rows } = await db.query(
    `SELECT p.id, p.status, p.name FROM projects p
      WHERE p.deleted_at IS NULL AND p.status IN ('Planning', 'Ongoing', 'Completed')
        AND EXISTS (SELECT 1 FROM project_phases ph WHERE ph.project_id = p.id AND ph.deleted_at IS NULL)
        AND ((p.status <> 'Completed' AND NOT EXISTS (SELECT 1 FROM project_phases ph WHERE ph.project_id = p.id AND ph.deleted_at IS NULL AND ph.progress < 100))
          OR (p.status = 'Completed' AND EXISTS (SELECT 1 FROM project_phases ph WHERE ph.project_id = p.id AND ph.deleted_at IS NULL AND ph.progress < 100))
          OR (p.status = 'Planning' AND EXISTS (SELECT 1 FROM project_phases ph WHERE ph.project_id = p.id AND ph.deleted_at IS NULL AND ph.progress > 0)))
      ORDER BY p.id`,
  );
  if (apply) for (const row of rows) await reconcileProject(db, row.id);
  return rows.map((r) => ({ id: r.id, name: r.name, from: r.status }));
}
