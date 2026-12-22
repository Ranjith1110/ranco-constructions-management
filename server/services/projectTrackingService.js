import pool from '../config/db.js';
import { env } from '../config/env.js';
import * as authModel from '../models/authModel.js';
import * as projectModel from '../models/projectModel.js';
import * as trackingModel from '../models/projectTrackingModel.js';
import { discardFiles, inspectUpload, openFile, PHOTO_EXTENSIONS, DOCUMENT_EXTENSIONS, saveFile, isInlineMime } from '../utils/fileStorage.js';
import { HttpError } from '../utils/httpError.js';
import { DOCUMENT_CATEGORIES, TRACKING_STATUSES } from '../utils/projectConstants.js';
import { withTransaction } from '../utils/transaction.js';
import { canManage, canTrack, loadProject } from './projectAccess.js';
import { reconcilePhase, reconcileProject } from './projectService.js';
import * as v from './projectValidation.js';

const audit = (db, event, actor, projectId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, detail: { project_id: projectId, ...detail }, ip });

const summary = async (db, projectId, phaseIds) => {
    const phases = await projectModel.listPhases(db, projectId);
    return { project: await projectModel.getProject(db, projectId), phases: phases.filter((phase) => phaseIds.includes(phase.id)) };
};

/** Admins/PMs may change any update; an assigned engineer only the ones they wrote. */
const mayChange = (actor, row) => canManage(actor) || row.created_by === actor.id;

// ---- progress updates ----------------------------------------------------------------------------------------------

export async function list(user, projectId, { phaseId, page, limit }) {
    await loadProject(pool, user, projectId);
    return trackingModel.listUpdates(pool, projectId, { phaseId, page, limit });
}

export async function create(actor, projectId, body, files, requestKey, ip) {
    const project = await loadProject(pool, actor, projectId, 'track');
    v.requireBody(body);
    const key = v.requestKey(requestKey);
    const phaseId = v.id(typeof body.phase_id === 'string' ? Number(body.phase_id) : body.phase_id, 'Phase');
    const description = v.text(body.description, 'Description', { max: 5000, required: true });
    const progress = v.percent(body.reported_progress, 'Progress');
    const trackingStatus = v.oneOf(body.tracking_status ?? 'on_track', 'Status', TRACKING_STATUSES);
    const updateDate = body.update_date ? v.date(body.update_date, 'Date') : v.today();
    if (updateDate > v.today(1)) throw new HttpError(400, 'The date cannot be in the future');
    const inspected = (files ?? []).map((file) => inspectUpload(file, PHOTO_EXTENSIONS));

    if (key) {
        const existing = await pool.query('SELECT id FROM project_tracking_updates WHERE created_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
        if (existing.rows[0]) return { update: await trackingModel.getUpdate(pool, projectId, existing.rows[0].id), created: false, ...(await summary(pool, projectId, [phaseId])) };
    }
    const saved = [];
    try {
        for (const [index, info] of inspected.entries()) saved.push(await saveFile(projectId, 'tracking', files[index].buffer, info.ext));
        return await withTransaction(async (db) => {
            if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
            if (project.status === 'Cancelled') throw new HttpError(409, 'This project is cancelled; progress cannot be posted');
            const phase = await projectModel.lockPhase(db, projectId, phaseId);
            if (!phase) throw new HttpError(400, 'Choose a phase that belongs to this project');
            const { rows } = await db.query(
                `INSERT INTO project_tracking_updates (project_id, phase_id, description, reported_progress, tracking_status, update_date, created_by, updated_by, client_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8) RETURNING id`,
                [projectId, phaseId, description, progress, trackingStatus, updateDate, actor.id, key ?? null],
            );
            for (const [index, info] of inspected.entries()) {
                await db.query(
                    `INSERT INTO project_tracking_attachments (update_id, project_id, original_filename, storage_key, mime_type, file_size, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                    [rows[0].id, projectId, info.name, saved[index], info.mime, info.size, actor.id],
                );
            }
            await reconcilePhase(db, phaseId);
            await reconcileProject(db, projectId);
            await audit(db, 'project_progress_posted', actor, projectId, { update_id: rows[0].id, phase_id: phaseId, progress }, ip);
            return { update: await trackingModel.getUpdate(db, projectId, rows[0].id), created: true, ...(await summary(db, projectId, [phaseId])) };
        });
    } catch (error) {
        await discardFiles(saved);
        // A concurrent retry with the same Idempotency-Key lost the race: return the winner.
        if (error.code === '23505' && key) {
            const existing = await pool.query('SELECT id FROM project_tracking_updates WHERE created_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
            if (existing.rows[0]) return { update: await trackingModel.getUpdate(pool, projectId, existing.rows[0].id), created: false, ...(await summary(pool, projectId, [phaseId])) };
        }
        throw error;
    }
}

export async function update(actor, projectId, updateId, body, ip) {
    v.requireBody(body);
    const expected = v.version(body);
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        const project = await loadProject(db, actor, projectId, 'track');
        const row = await trackingModel.lockUpdate(db, projectId, updateId);
        if (!row) throw new HttpError(404, 'Progress update not found');
        if (!mayChange(actor, row)) throw new HttpError(403, 'You can only change your own updates');
        if (row.event_type === 'manual') throw new HttpError(400, 'A manual adjustment is changed by editing the phase');
        if (project.status === 'Cancelled') throw new HttpError(409, 'This project is cancelled; progress cannot be changed');
        if (expected !== undefined && expected !== row.version) throw v.stale();

        const next = {};
        if (body.description !== undefined) next.description = v.text(body.description, 'Description', { max: 5000, required: true });
        if (body.reported_progress !== undefined) next.reported_progress = v.percent(body.reported_progress, 'Progress');
        if (body.tracking_status !== undefined) next.tracking_status = v.oneOf(body.tracking_status, 'Status', TRACKING_STATUSES);
        if (body.update_date !== undefined) {
            next.update_date = v.date(body.update_date, 'Date');
            if (!next.update_date || next.update_date > v.today(1)) throw new HttpError(400, 'Enter a valid date that is not in the future');
        }
        if (body.phase_id !== undefined) {
            const phaseId = v.id(body.phase_id, 'Phase');
            if (phaseId !== row.phase_id) {
                if (!await projectModel.lockPhase(db, projectId, phaseId)) throw new HttpError(400, 'Choose a phase that belongs to this project');
                next.phase_id = phaseId;
            }
        }
        const fields = Object.keys(next);
        if (fields.length) {
            const sets = fields.map((field, i) => `${field} = $${i + 3}`);
            await db.query(`UPDATE project_tracking_updates SET ${sets.join(', ')}, updated_by = $2, version = version + 1, updated_at = clock_timestamp() WHERE id = $1`, [updateId, actor.id, ...fields.map((f) => next[f])]);
            await reconcilePhase(db, row.phase_id);
            if (next.phase_id) await reconcilePhase(db, next.phase_id);
            await reconcileProject(db, projectId);
            await audit(db, 'project_progress_updated', actor, projectId, { update_id: updateId, fields }, ip);
        }
        return { update: await trackingModel.getUpdate(db, projectId, updateId), ...(await summary(db, projectId, [row.phase_id, next.phase_id].filter(Boolean))) };
    });
}

export async function remove(actor, projectId, updateId, ip) {
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        await loadProject(db, actor, projectId, 'track');
        const row = await trackingModel.lockUpdate(db, projectId, updateId);
        if (!row) throw new HttpError(404, 'Progress update not found');
        if (!mayChange(actor, row)) throw new HttpError(403, 'You can only delete your own updates');
        // The update (and its photo records) leave the feed; the files stay on disk so an accidental delete can be recovered.
        await db.query('UPDATE project_tracking_updates SET deleted_at = clock_timestamp(), deleted_by = $2, version = version + 1 WHERE id = $1', [updateId, actor.id]);
        await reconcilePhase(db, row.phase_id);
        await reconcileProject(db, projectId);
        await audit(db, 'project_progress_deleted', actor, projectId, { update_id: updateId, phase_id: row.phase_id }, ip);
        return summary(db, projectId, [row.phase_id]);
    });
}

export async function addPhotos(actor, projectId, updateId, files, ip) {
    await loadProject(pool, actor, projectId, 'track');
    if (!files?.length) throw new HttpError(400, 'Choose at least one photo');
    const inspected = files.map((file) => inspectUpload(file, PHOTO_EXTENSIONS));
    const saved = [];
    try {
        for (const [index, info] of inspected.entries()) saved.push(await saveFile(projectId, 'tracking', files[index].buffer, info.ext));
        return await withTransaction(async (db) => {
            if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
            const row = await trackingModel.lockUpdate(db, projectId, updateId);
            if (!row || row.event_type === 'manual') throw new HttpError(404, 'Progress update not found');
            if (!mayChange(actor, row)) throw new HttpError(403, 'You can only change your own updates');
            if ((await trackingModel.countAttachments(db, updateId)) + inspected.length > env.uploads.maxPhotosPerUpdate) throw new HttpError(400, `An update can have at most ${env.uploads.maxPhotosPerUpdate} photos`);
            for (const [index, info] of inspected.entries()) {
                await db.query(
                    `INSERT INTO project_tracking_attachments (update_id, project_id, original_filename, storage_key, mime_type, file_size, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                    [updateId, projectId, info.name, saved[index], info.mime, info.size, actor.id],
                );
            }
            await db.query('UPDATE project_tracking_updates SET version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [updateId]);
            await audit(db, 'project_progress_photos_added', actor, projectId, { update_id: updateId, count: inspected.length }, ip);
            return trackingModel.getUpdate(db, projectId, updateId);
        });
    } catch (error) {
        await discardFiles(saved);
        throw error;
    }
}

export async function removePhoto(actor, projectId, updateId, attachmentId, ip) {
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        await loadProject(db, actor, projectId, 'track');
        const row = await trackingModel.lockUpdate(db, projectId, updateId);
        if (!row) throw new HttpError(404, 'Progress update not found');
        if (!mayChange(actor, row)) throw new HttpError(403, 'You can only change your own updates');
        const { rowCount } = await db.query('UPDATE project_tracking_attachments SET deleted_at = clock_timestamp() WHERE id = $1 AND update_id = $2 AND deleted_at IS NULL', [attachmentId, updateId]);
        if (!rowCount) throw new HttpError(404, 'Photo not found');
        await db.query('UPDATE project_tracking_updates SET version = version + 1, updated_at = clock_timestamp() WHERE id = $1', [updateId]);
        await audit(db, 'project_progress_photo_removed', actor, projectId, { update_id: updateId, attachment_id: attachmentId }, ip);
        return trackingModel.getUpdate(db, projectId, updateId);
    });
}

export async function photoFile(user, projectId, updateId, attachmentId) {
    await loadProject(pool, user, projectId);
    const attachment = await trackingModel.getAttachment(pool, projectId, updateId, attachmentId);
    if (!attachment) throw new HttpError(404, 'Photo not found');
    return { ...(await openFile(attachment.storage_key)), mime: attachment.mime_type, name: attachment.original_filename, inline: isInlineMime(attachment.mime_type) };
}

// ---- documents -----------------------------------------------------------------------------------------------------

export async function listDocuments(user, projectId, { search, category }) {
    await loadProject(pool, user, projectId);
    return trackingModel.listDocuments(pool, projectId, { search, category, escapeLike: projectModel.escapeLike });
}

export async function uploadDocument(actor, projectId, body, file, requestKey, ip) {
    await loadProject(pool, actor, projectId, 'track');
    const key = v.requestKey(requestKey);
    const info = inspectUpload(file, DOCUMENT_EXTENSIONS);
    const category = v.oneOf(body?.category ?? 'other', 'Category', DOCUMENT_CATEGORIES);
    const phaseId = body?.phase_id ? v.id(Number(body.phase_id), 'Phase') : null;
    if (key) {
        const existing = await pool.query('SELECT id FROM project_documents WHERE uploaded_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
        if (existing.rows[0]) return { document: await trackingModel.getDocument(pool, projectId, existing.rows[0].id), created: false };
    }
    const storageKey = await saveFile(projectId, 'documents', file.buffer, info.ext);
    try {
        return await withTransaction(async (db) => {
            if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
            if (phaseId && !await projectModel.getPhase(db, projectId, phaseId)) throw new HttpError(400, 'Choose a phase that belongs to this project');
            const { rows } = await db.query(
                `INSERT INTO project_documents (project_id, phase_id, original_filename, storage_key, mime_type, file_size, category, uploaded_by, client_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
                [projectId, phaseId, info.name, storageKey, info.mime, info.size, category, actor.id, key ?? null],
            );
            await audit(db, 'project_document_uploaded', actor, projectId, { document_id: rows[0].id, category }, ip);
            return { document: await trackingModel.getDocument(db, projectId, rows[0].id), created: true };
        });
    } catch (error) {
        await discardFiles([storageKey]);
        if (error.code === '23505' && key) {
            const existing = await pool.query('SELECT id FROM project_documents WHERE uploaded_by = $1 AND client_request_id = $2 AND project_id = $3', [actor.id, key, projectId]);
            if (existing.rows[0]) return { document: await trackingModel.getDocument(pool, projectId, existing.rows[0].id), created: false };
        }
        throw error;
    }
}

export async function documentFile(user, projectId, documentId) {
    await loadProject(pool, user, projectId);
    const doc = await trackingModel.getDocumentFile(pool, projectId, documentId);
    if (!doc) throw new HttpError(404, 'Document not found');
    return { ...(await openFile(doc.storage_key)), mime: doc.mime_type, name: doc.original_filename, inline: isInlineMime(doc.mime_type) };
}

export async function removeDocument(actor, projectId, documentId, ip) {
    return withTransaction(async (db) => {
        if (!await projectModel.lockProject(db, projectId)) throw new HttpError(404, 'Project not found');
        const project = await loadProject(db, actor, projectId, 'track');
        const doc = await trackingModel.getDocumentFile(db, projectId, documentId);
        if (!doc) throw new HttpError(404, 'Document not found');
        if (!canManage(actor) && !(canTrack(actor, project) && doc.uploaded_by === actor.id)) throw new HttpError(403, 'You can only delete documents you uploaded');
        // Soft delete: the file stays in private storage so an accidental delete can be recovered by an administrator.
        await db.query('UPDATE project_documents SET deleted_at = clock_timestamp(), deleted_by = $2 WHERE id = $1', [documentId, actor.id]);
        await audit(db, 'project_document_deleted', actor, projectId, { document_id: documentId }, ip);
    });
}
