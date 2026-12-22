// Queries for progress updates, their photos and project documents.
const D = (column) => `to_char(${column}, 'YYYY-MM-DD')`;

const UPDATE_SELECT = `
    SELECT t.id, t.project_id, t.phase_id, ph.name AS phase_name, t.event_type, t.description, t.reported_progress::float8 AS reported_progress,
           t.tracking_status, ${D('t.update_date')} AS update_date, t.created_by, u.name AS author_name, (u.deleted_at IS NOT NULL) AS author_removed,
           t.created_at, t.updated_at, t.version,
           COALESCE((SELECT json_agg(json_build_object('id', a.id, 'file_name', a.original_filename, 'mime_type', a.mime_type, 'size', a.file_size) ORDER BY a.id)
                     FROM project_tracking_attachments a WHERE a.update_id = t.id AND a.deleted_at IS NULL), '[]'::json) AS photos
    FROM project_tracking_updates t
    JOIN project_phases ph ON ph.id = t.phase_id
    LEFT JOIN users u ON u.id = t.created_by`;

export async function listUpdates(db, projectId, { phaseId, page, limit }) {
    const values = [projectId];
    let clause = 't.project_id = $1 AND t.deleted_at IS NULL';
    if (phaseId) { values.push(phaseId); clause += ` AND t.phase_id = $${values.length}`; }
    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM project_tracking_updates t WHERE ${clause}`, values)).rows[0].n;
    values.push(limit, (page - 1) * limit);
    const { rows } = await db.query(`${UPDATE_SELECT} WHERE ${clause} ORDER BY t.created_at DESC, t.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    return { updates: rows, total };
}

export async function getUpdate(db, projectId, updateId) {
    const { rows } = await db.query(`${UPDATE_SELECT} WHERE t.id = $1 AND t.project_id = $2 AND t.deleted_at IS NULL`, [updateId, projectId]);
    return rows[0] ?? null;
}

export async function lockUpdate(db, projectId, updateId) {
    const { rows } = await db.query('SELECT * FROM project_tracking_updates WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL FOR UPDATE', [updateId, projectId]);
    return rows[0] ?? null;
}

/** The newest live event of a phase decides the phase's current progress and health. */
export async function latestEvent(db, phaseId) {
    const { rows } = await db.query(
        `SELECT reported_progress::float8 AS progress, tracking_status FROM project_tracking_updates
         WHERE phase_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`,
        [phaseId],
    );
    return rows[0] ?? null;
}

export async function getAttachment(db, projectId, updateId, attachmentId) {
    const { rows } = await db.query(
        `SELECT a.* FROM project_tracking_attachments a
         JOIN project_tracking_updates t ON t.id = a.update_id AND t.deleted_at IS NULL
         WHERE a.id = $1 AND a.update_id = $2 AND a.project_id = $3 AND a.deleted_at IS NULL`,
        [attachmentId, updateId, projectId],
    );
    return rows[0] ?? null;
}

export async function countAttachments(db, updateId) {
    return (await db.query('SELECT COUNT(*)::int AS n FROM project_tracking_attachments WHERE update_id = $1 AND deleted_at IS NULL', [updateId])).rows[0].n;
}

// ---- documents --------------------------------------------------------------------------------------------------

const DOC_SELECT = `
    SELECT d.id, d.project_id, d.phase_id, ph.name AS phase_name, d.original_filename AS file_name, d.mime_type, d.file_size AS size, d.category,
           d.uploaded_by, u.name AS uploaded_by_name, d.created_at
    FROM project_documents d
    LEFT JOIN project_phases ph ON ph.id = d.phase_id
    LEFT JOIN users u ON u.id = d.uploaded_by`;

export async function listDocuments(db, projectId, { search, category, escapeLike }) {
    const values = [projectId];
    let clause = 'd.project_id = $1 AND d.deleted_at IS NULL';
    if (search) { values.push(`%${escapeLike(search)}%`); clause += ` AND d.original_filename ILIKE $${values.length}`; }
    if (category) { values.push(category); clause += ` AND d.category = $${values.length}`; }
    const { rows } = await db.query(`${DOC_SELECT} WHERE ${clause} ORDER BY d.created_at DESC, d.id DESC LIMIT 500`, values);
    return rows;
}

export async function getDocument(db, projectId, documentId) {
    const { rows } = await db.query(`${DOC_SELECT} WHERE d.id = $1 AND d.project_id = $2 AND d.deleted_at IS NULL`, [documentId, projectId]);
    return rows[0] ?? null;
}

export async function getDocumentFile(db, projectId, documentId) {
    const { rows } = await db.query('SELECT storage_key, mime_type, original_filename, uploaded_by FROM project_documents WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL', [documentId, projectId]);
    return rows[0] ?? null;
}
