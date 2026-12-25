import { useCallback, useEffect, useRef, useState } from 'react';
import { FiDownload, FiEye, FiFileText, FiSearch, FiTrash2, FiUpload, FiX } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { newRequestKey, useDebounced } from '../../leads/leadHooks';
import { DOCUMENT_ACCEPT, DOCUMENT_CATEGORIES, MAX_DOCUMENT_BYTES, categoryLabel } from '../projectConstants';
import { formatBytes, formatDateTime } from '../projectFormat';
import { projectApi } from '../projectApi';
import { messageOf } from '../projectHooks';
import { ConfirmDialog, ErrorNotice, FilterSelect, SelectField } from '../projectUi';
import { usePermissions } from '../../permissions/permissionContext';
import { tr, useLanguage } from '../../../../i18n';

const DOC_PATTERN = /\.(pdf|jpe?g|png|webp|docx?|xlsx?)$/i;
const PREVIEWABLE = /\.(pdf|jpe?g|png|webp)$/i;

const openBlob = (blob, name, { download }) => {
    const url = URL.createObjectURL(blob);
    if (download) {
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
    } else {
        window.open(url, '_blank', 'noopener');
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
};

const ProjectDocumentsPanel = ({ project, phases, canTrack, currentUserId, canManage, onChanged, notify }) => {
    useLanguage();
    const { can } = usePermissions();
    const mayUpload = can('projects.upload');
    const projectId = project.id;
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('');
    const debounced = useDebounced(search.trim(), 300);
    const [docs, setDocs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    const [file, setFile] = useState(null);
    const [uploadCategory, setUploadCategory] = useState('other');
    const [uploadPhase, setUploadPhase] = useState('');
    const [uploadError, setUploadError] = useState('');
    const [uploading, setUploading] = useState(false);
    const [toDelete, setToDelete] = useState(null);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [deleteError, setDeleteError] = useState('');
    const [fileError, setFileError] = useState('');
    const key = useRef(newRequestKey());
    const input = useRef(null);
    const reload = useCallback(() => setTick((t) => t + 1), []);

    useEffect(() => {
        const controller = new AbortController();
        projectApi.documents(projectId, { search: debounced, category }, controller.signal).then(
            (r) => { setDocs(r.documents); setError(''); setLoading(false); },
            (err) => { if (err.name !== 'AbortError') { setError(messageOf(err)); setLoading(false); } },
        );
        return () => controller.abort();
    }, [projectId, debounced, category, tick]);

    const choose = (picked) => {
        setUploadError('');
        if (!picked) return;
        if (!DOC_PATTERN.test(picked.name)) return setFileError(tr('projects:ProjectDocumentsPanel.allowedPdfJpgPngWebp'));
        if (picked.size === 0) return setFileError(tr('projects:ProjectDocumentsPanel.theFileIsEmpty'));
        if (picked.size > MAX_DOCUMENT_BYTES) return setFileError(tr('projects:ProjectDocumentsPanel.theFileIsLargerThan', { MAX_DOCUMENT_BYTES: formatBytes(MAX_DOCUMENT_BYTES) }));
        setFileError('');
        key.current = newRequestKey();
        return setFile(picked);
    };

    const upload = async () => {
        setUploading(true);
        setUploadError('');
        try {
            const form = new FormData();
            form.append('file', file);
            form.append('category', uploadCategory);
            if (uploadPhase) form.append('phase_id', uploadPhase);
            await projectApi.uploadDocument(projectId, form, key.current);
            notify(tr('projects:ProjectDocumentsPanel.documentUploaded'));
            setFile(null);
            setUploadCategory('other');
            setUploadPhase('');
            reload();
            onChanged();
        } catch (err) {
            setUploadError(messageOf(err));
        } finally {
            setUploading(false);
        }
    };

    const view = async (doc, download) => {
        try {
            openBlob(await projectApi.documentFile(projectId, doc.id), doc.file_name, { download });
        } catch (err) {
            notify(messageOf(err), 'error');
        }
    };

    const remove = async () => {
        setDeleteBusy(true);
        setDeleteError('');
        try {
            await projectApi.removeDocument(projectId, toDelete.id);
            notify(tr('projects:ProjectDocumentsPanel.documentDeleted'));
            setToDelete(null);
            reload();
            onChanged();
        } catch (err) {
            setDeleteError(messageOf(err));
        } finally {
            setDeleteBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-4 lg:col-span-1">
            <div className="flex items-center justify-between border-b border-(--cms-line) pb-4">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-(--cms-muted)"><FiFileText size={12} /> {tr('projects:ProjectDocumentsPanel.documents', { count: docs.length })}</h3>
            </div>

            {canTrack && mayUpload && (
                <div className="cms-panel p-3">
                    <p className="mb-3 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectDocumentsPanel.uploadDocument')}</p>
                    {!file ? (
                        <label className="flex h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-(--cms-line) bg-(--cms-subtle) transition-colors hover:border-primary/40">
                            <FiUpload size={20} className="text-(--cms-muted)" />
                            <span className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectDocumentsPanel.chooseFile')}</span>
                            <input ref={input} type="file" name="file" accept={DOCUMENT_ACCEPT} className="sr-only" onChange={(e) => { choose(e.target.files[0]); e.target.value = ''; }} />
                        </label>
                    ) : (
                        <div className="flex flex-col gap-3">
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2">
                                <span className="min-w-0 truncate text-[12px] font-medium text-(--cms-ink-2)">{file.name} · {formatBytes(file.size)}</span>
                                <button type="button" aria-label={tr('projects:ProjectDocumentsPanel.removeSelectedFile')} onClick={() => setFile(null)} className="text-(--cms-muted) hover:text-(--cms-danger)"><FiX size={14} /></button>
                            </div>
                            <SelectField label={tr('common:shared.category')} name="category" value={uploadCategory} onChange={setUploadCategory} options={DOCUMENT_CATEGORIES} />
                            <SelectField label={tr('common:shared.phaseOptional')} name="phase" value={uploadPhase} onChange={setUploadPhase} options={phases.map((p) => ({ value: String(p.id), label: p.name }))} placeholder={tr('projects:ProjectDocumentsPanel.wholeProject')} />
                            <Button text={uploading ? tr('projects:ProjectDocumentsPanel.uploading') : tr('projects:ProjectDocumentsPanel.upload')} variant="primary" onClick={upload} disabled={uploading} />
                        </div>
                    )}
                    {fileError && <p role="alert" className="mt-2 text-[12.5px] text-(--cms-danger)">{fileError}</p>}
                    {uploadError && <p role="alert" className="mt-2 text-[12.5px] text-(--cms-danger)">{uploadError}</p>}
                    <p className="mt-2 text-xs text-(--cms-muted)">{tr('projects:ProjectDocumentsPanel.pdfImagesWordOrExcel', { MAX_DOCUMENT_BYTES: formatBytes(MAX_DOCUMENT_BYTES) })}</p>
                </div>
            )}

            <div className="flex flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row">
                <div className="min-w-0 flex-1"><Input aria-label={tr('projects:ProjectDocumentsPanel.searchDocuments')} placeholder={tr('projects:ProjectDocumentsPanel.searchDocuments2')} icon={FiSearch} value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} /></div>
                <FilterSelect ariaLabel={tr('common:more.t4c37133b')} className="sm:w-36 lg:w-full xl:w-36" value={category} onChange={setCategory} options={[{ value: '', label: tr('common:shared.all') }, ...DOCUMENT_CATEGORIES]} />
            </div>

            {error && <ErrorNotice message={error} onRetry={reload} />}
            {loading && <p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('projects:ProjectDocumentsPanel.loadingDocuments')}</p>}
            {!loading && !error && docs.length === 0 && <div className="cms-panel flex h-24 items-center justify-center text-[13px] font-medium text-(--cms-muted)">{tr('projects:ProjectDocumentsPanel.noDocumentsFound')}</div>}

            <ul className="flex flex-col gap-3">
                {docs.map((doc) => {
                    const mayDelete = mayUpload && (canManage || (canTrack && doc.uploaded_by === currentUserId));
                    return (
                        <li key={doc.id} className="cms-panel flex flex-col gap-2 p-3">
                            <div className="flex items-start justify-between gap-2">
                                <p className="min-w-0 break-words text-[13px] font-semibold text-(--cms-ink)">{doc.file_name}</p>
                                <div className="flex shrink-0 gap-1.5">
                                    {PREVIEWABLE.test(doc.file_name) && <button type="button" aria-label={tr('projects:ProjectDocumentsPanel.preview', { file_name: doc.file_name })} onClick={() => view(doc, false)} className="flex h-7 w-7 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-primary"><FiEye size={13} /></button>}
                                    <button type="button" aria-label={tr('projects:ProjectDocumentsPanel.download', { file_name: doc.file_name })} onClick={() => view(doc, true)} className="flex h-7 w-7 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-primary"><FiDownload size={13} /></button>
                                    {mayDelete && <button type="button" aria-label={tr('projects:ProjectDocumentsPanel.delete', { file_name: doc.file_name })} onClick={() => { setDeleteError(''); setToDelete(doc); }} className="flex h-7 w-7 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-(--cms-danger)"><FiTrash2 size={13} /></button>}
                                </div>
                            </div>
                            <p className="text-xs text-(--cms-muted)">{doc.uploaded_by_name ?? tr('common:shared.removedUser')} · {formatDateTime(doc.created_at)} · {formatBytes(doc.size)}</p>
                            <p className="flex flex-wrap gap-2 text-xs font-semibold text-(--cms-muted)">
                                <span className="rounded border border-(--cms-line) px-1.5 py-0.5">{categoryLabel(doc.category)}</span>
                                {doc.phase_name && <span className="rounded border border-(--cms-line) px-1.5 py-0.5">{doc.phase_name}</span>}
                            </p>
                        </li>
                    );
                })}
            </ul>

            {toDelete && (
                <ConfirmDialog id="doc-delete-title" title={tr('projects:ProjectDocumentsPanel.deleteDocument')} confirmText={tr('common:more.te8df0b79')} busy={deleteBusy} error={deleteError} onConfirm={remove} onCancel={() => setToDelete(null)}>
                    <p><strong>{toDelete.file_name}</strong> {tr('projects:ProjectDocumentsPanel.willBeRemovedFromThis')}</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

export default ProjectDocumentsPanel;
