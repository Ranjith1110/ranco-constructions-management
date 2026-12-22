import { recordLead } from '../services/auditService.js';
// Unified activity + history table: user-logged activities and system events share lead_activities.

const ACTIVITY_SELECT = `
    SELECT a.id, a.lead_id, a.event_type, a.activity_type, a.title, a.notes, a.previous_value, a.new_value,
           a.metadata, a.performed_by, a.logged_by, COALESCE(u.name, a.logged_by) AS performed_by_name, a.created_at
    FROM lead_activities a
    LEFT JOIN users u ON u.id = a.performed_by`;

/** Inserts one timeline entry using the transaction's client and returns it. */
export async function insertActivity(db, entry) {
    const { leadId, eventType = 'activity', activityType = 'system', title, notes, previous = null, next = null, metadata = {}, actor, audit } = entry;
    const { rows } = await db.query(
        `INSERT INTO lead_activities
            (lead_id, activity_type, event_type, title, notes, previous_value, new_value, metadata, performed_by, logged_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, clock_timestamp())
         RETURNING id`,
        [leadId, activityType, eventType, title, notes, previous, next, JSON.stringify(metadata), actor?.id ?? null, actor?.name ?? null]
    );
    // Every lead timeline entry is also a central audit event, written on the same connection (same transaction).
    await recordLead(db, { leadId, eventType, title, previous, next, metadata: { ...metadata, activity_type: activityType }, actor, audit });
    const result = await db.query(`${ACTIVITY_SELECT} WHERE a.id = $1`, [rows[0].id]);
    return result.rows[0];
}

/** Newest first. `before` is the id of the last entry already shown (cursor paging). */
export async function listActivities(db, leadId, { limit, before }) {
    const params = [leadId];
    let cursor = '';
    if (before) {
        params.push(before);
        cursor = `AND a.id < $${params.length}`;
    }
    params.push(limit + 1);
    const { rows } = await db.query(
        `${ACTIVITY_SELECT} WHERE a.lead_id = $1 ${cursor} ORDER BY a.id DESC LIMIT $${params.length}`,
        params
    );
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return { activities: page, nextCursor: hasMore ? page[page.length - 1].id : null };
}
