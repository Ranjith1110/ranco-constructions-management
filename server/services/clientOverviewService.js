import { listForClient as listClientInvoices } from './invoiceService.js';
import pool from '../config/db.js';
import * as clientModel from '../models/clientModel.js';
import * as projectModel from '../models/projectModel.js';
import { DOCUMENT_CATEGORIES } from '../utils/projectConstants.js';
import { HttpError } from '../utils/httpError.js';
import { DOCUMENT_EXTENSIONS, discardFiles, inspectUpload, isInlineMime, openFile, saveFile } from '../utils/fileStorage.js';
import { withTransaction } from '../utils/transaction.js';
import * as authModel from '../models/authModel.js';
import { canManage, scopeEngineerId } from './projectAccess.js';
import * as v from './projectValidation.js';

// Client Details tabs. Staff only (the router refuses client and vendor roles). A site engineer sees only the projects they are
// assigned to, and therefore only those projects' documents. Project documents are READ from project_documents - never copied.

const audit = (db, event, actor, clientId, detail, ip) => authModel.recordAudit(db, { event, actorId: actor.id, targetId: null, detail: { client_id: clientId, ...detail }, ip });
const BUDGET_ROLES = ['admin', 'project_manager', 'accountant'];

async function requireClient(db, id) {
    const client = await clientModel.getClient(db, id);
    if (!client) throw new HttpError(404, 'Client not found');
    return client;
}

export async function listProjects(user, clientId) {
    await requireClient(pool, clientId);
    const projects = await projectModel.listByClient(pool, clientId, { engineerId: scopeEngineerId(user) });
    const showBudget = BUDGET_ROLES.includes(user.role);
    return { projects: projects.map((p) => (showBudget ? p : { ...p, budget: null })) };
}

/** Real invoices of this client's authorised projects (drafts excluded). Read-only here; they are created in Project Finance. */
export async function listInvoices(user, clientId) {
    return listClientInvoices(user, clientId);
}

export async function listDocuments(user, clientId, { search, category, projectId }) {
    await requireClient(pool, clientId);
    const engineerId = scopeEngineerId(user);
    const projects = await projectModel.listByClient(pool, clientId, { engineerId });
    const projectIds = projects.map((p) => p.id);
    const like = search ? `%${projectModel.escapeLike(search)}%` : null;
    const wantClientLevel = !projectId;
    const clientRows = wantClientLevel ? (await pool.query(
        `SELECT d.id, d.original_filename AS file_name, d.mime_type, d.file_size AS size, d.category, d.created_at, u.name AS uploaded_by_name, d.uploaded_by
           FROM client_documents d LEFT JOIN users u ON u.id = d.uploaded_by
          WHERE d.client_id = $1 AND d.deleted_at IS NULL AND ($2::text IS NULL OR d.original_filename ILIKE $2) AND ($3::text IS NULL OR d.category = $3)
          ORDER BY d.created_at DESC, d.id DESC LIMIT 500`, [clientId, like, category ?? null])).rows : [];
    const scopedProjects = projectId ? projectIds.filter((id) => id === projectId) : projectIds;
    const projectRows = scopedProjects.length ? (await pool.query(
        `SELECT d.id, d.project_id, p.name AS project_name, d.original_filename AS file_name, d.mime_type, d.file_size AS size, d.category, d.created_at, u.name AS uploaded_by_name, d.uploaded_by
           FROM project_documents d JOIN projects p ON p.id = d.project_id LEFT JOIN users u ON u.id = d.uploaded_by
          WHERE d.project_id = ANY($1::int[]) AND d.deleted_at IS NULL AND ($2::text IS NULL OR d.original_filename ILIKE $2) AND ($3::text IS NULL OR d.category = $3)
          ORDER BY d.created_at DESC, d.id DESC LIMIT 500`, [scopedProjects, like, category ?? null])).rows : [];
    const documents = [
        ...clientRows.map(({ uploaded_by: _by, ...d }) => ({ ...d, source: 'client', project_id: null, project_name: null, previewable: isInlineMime(d.mime_type) })),
        ...projectRows.map(({ uploaded_by: _by, ...d }) => ({ ...d, source: 'project', previewable: isInlineMime(d.mime_type) })),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id).map((row) => ({ ...row, can_delete: row.source === 'client' && canManage(user) }));
    return { documents, projects: projects.map((p) => ({ id: p.id, name: p.name })), categories: DOCUMENT_CATEGORIES, can_upload: canManage(user) };
}

export async function uploadDocument(actor, clientId, body, file, requestKey, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can upload client documents');
    await requireClient(pool, clientId);
    const key = v.requestKey(requestKey);
    const info = inspectUpload(file, DOCUMENT_EXTENSIONS);
    const category = v.oneOf(body?.category ?? 'other', 'Category', DOCUMENT_CATEGORIES);
    const existingFor = async (db) => (key ? (await db.query('SELECT id FROM client_documents WHERE uploaded_by = $1 AND client_request_id = $2 AND client_id = $3', [actor.id, key, clientId])).rows[0] : null);
    const found = await existingFor(pool);
    if (found) return { document: await getOne(pool, clientId, found.id), created: false };
    const storageKey = await saveFile(clientId, 'documents', file.buffer, info.ext, 'clients');
    try {
        return await withTransaction(async (db) => {
            await db.query('SELECT id FROM clients WHERE id = $1 FOR UPDATE', [clientId]);
            const { rows } = await db.query(
                `INSERT INTO client_documents (client_id, original_filename, storage_key, mime_type, file_size, category, uploaded_by, client_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, [clientId, info.name, storageKey, info.mime, info.size, category, actor.id, key ?? null]);
            await audit(db, 'client_document_uploaded', actor, clientId, { document_id: rows[0].id, category }, ip);
            return { document: await getOne(db, clientId, rows[0].id), created: true };
        });
    } catch (error) {
        await discardFiles([storageKey]);
        if (error.code === '23505' && key) {
            const again = await existingFor(pool);
            if (again) return { document: await getOne(pool, clientId, again.id), created: false };
        }
        throw error;
    }
}

async function getOne(db, clientId, id) {
    const { rows } = await db.query(
        `SELECT d.id, d.original_filename AS file_name, d.mime_type, d.file_size AS size, d.category, d.created_at, u.name AS uploaded_by_name
           FROM client_documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.id = $1 AND d.client_id = $2 AND d.deleted_at IS NULL`, [id, clientId]);
    return rows[0] ? { ...rows[0], source: 'client', project_id: null, project_name: null, previewable: isInlineMime(rows[0].mime_type), can_delete: true } : null;
}

export async function documentFile(user, clientId, documentId) {
    await requireClient(pool, clientId);
    const { rows } = await pool.query('SELECT storage_key, mime_type, original_filename FROM client_documents WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL', [documentId, clientId]);
    if (!rows[0]) throw new HttpError(404, 'Document not found');
    return { ...(await openFile(rows[0].storage_key)), mime: rows[0].mime_type, name: rows[0].original_filename, inline: isInlineMime(rows[0].mime_type) };
}

export async function removeDocument(actor, clientId, documentId, ip) {
    if (!canManage(actor)) throw new HttpError(403, 'Only an admin or project manager can delete client documents');
    return withTransaction(async (db) => {
        const { rowCount } = await db.query('UPDATE client_documents SET deleted_at = clock_timestamp(), deleted_by = $3 WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL', [documentId, clientId, actor.id]);
        if (!rowCount) throw new HttpError(404, 'Document not found');
        await audit(db, 'client_document_deleted', actor, clientId, { document_id: documentId }, ip);
    });
}
