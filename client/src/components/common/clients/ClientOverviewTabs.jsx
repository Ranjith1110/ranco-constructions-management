import { useRef, useState } from 'react';
import { FiDownload, FiEye, FiSearch, FiTrash2, FiUpload, FiX } from 'react-icons/fi';
import Button from '../Button';
import Input from '../Input';
import { newRequestKey, useDebounced } from '../leads/leadHooks';
import { DOCUMENT_ACCEPT, DOCUMENT_CATEGORIES, MAX_DOCUMENT_BYTES, categoryLabel } from '../projects/projectConstants';
import { formatBytes, formatDate, formatINR } from '../projects/projectFormat';
import { saveBlob, openBlob } from '../projects/projectDownload';
import { messageOf, useResource } from '../projects/projectHooks';
import { Badge, ConfirmDialog, EmptyPanel, ErrorNotice, FilterSelect, FormError, SelectField, StatCard } from '../projects/projectUi';
import { statusOf } from '../projects/finance/financeFormat';
import { downloadInvoice, viewInvoice } from '../projects/finance/invoiceActions';
import { clientApi } from './clientApi';
import { usePermissions } from '../permissions/permissionContext';
import { tr, useLanguage } from '../../../i18n';
import { tv } from '../../../i18n/values';

const DOC_PATTERN = /\.(pdf|jpe?g|png|webp|docx?|xlsx?)$/i;

export const ClientInvoicesTab = ({ clientId }) => {
    useLanguage();
    const { data, error, loading, reload } = useResource((signal) => clientApi.invoices(clientId, signal), [clientId]);
    const [problem, setProblem] = useState('');
    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    if (loading && !data) return <p className="p-4 text-[13px] text-(--cms-muted)" role="status">{tr('clients:ClientOverviewTabs.loadingInvoices')}</p>;
    const list = data.invoices;
    const s = data.summary;
    const run = (work) => async () => { setProblem(''); try { await work(); } catch (e) { setProblem(messageOf(e)); } };
    return (
        <div className="flex flex-col gap-4 p-4">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label={tr('clients:ClientOverviewTabs.invoiced')} value={formatINR(s.invoiced)} />
                <StatCard label={tr('clients:ClientOverviewTabs.receivedAgainstInvoices')} value={formatINR(s.received)} />
                <StatCard label={tr('common:shared.outstanding')} value={formatINR(s.outstanding)} note={s.overdue > 0 ? tr('common:more.t35831c07', { value: formatINR(s.overdue) }) : undefined} />
                <StatCard label={tr('clients:ClientOverviewTabs.unallocatedAdvances')} value={formatINR(s.unallocated_advances ?? 0)} note={tr('clients:ClientOverviewTabs.receivedNotYetAppliedTo')} />
            </div>
            <FormError message={problem} />
            {list.length === 0 ? (
                <EmptyPanel title={tr('clients:ClientOverviewTabs.noInvoicesForThisClient')}>{tr('clients:ClientOverviewTabs.invoicesAreCreatedAndIssued')}</EmptyPanel>
            ) : (
                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[900px] text-start text-sm">
                        <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">{tr('common:shared.invoice')}</th><th className="px-4 py-3">{tr('common:shared.project')}</th><th className="px-4 py-3">{tr('common:shared.date')}</th><th className="px-4 py-3">{tr('common:shared.due')}</th><th className="px-4 py-3 text-end">{tr('common:shared.amount')}</th><th className="px-4 py-3 text-end">{tr('common:shared.received')}</th><th className="px-4 py-3 text-end">{tr('common:shared.outstanding')}</th><th className="px-4 py-3">{tr('common:shared.status')}</th><th className="px-4 py-3"><span className="sr-only">{tr('common:shared.actions')}</span></th></tr></thead>
                        <tbody className="divide-y divide-(--cms-line)">{list.map((i) => (
                            <tr key={i.id}>
                                <td className="px-4 py-3 font-bold">{i.invoice_no}</td><td className="px-4 py-3">{i.project_name}</td><td className="px-4 py-3">{formatDate(i.invoice_date)}</td><td className="px-4 py-3">{i.due_date ? formatDate(i.due_date) : '—'}</td>
                                <td className="px-4 py-3 text-end tabular-nums">{formatINR(i.gross_amount)}</td><td className="px-4 py-3 text-end tabular-nums">{formatINR(i.paid_amount)}</td><td className="px-4 py-3 text-end tabular-nums">{formatINR(i.outstanding_amount)}</td>
                                <td className="px-4 py-3"><Badge tone={statusOf(i).tone}>{tv(statusOf(i).label)}</Badge>{i.overdue && <> <Badge tone="danger">{tr('common:shared.overdue')}</Badge></>}</td>
                                <td className="px-4 py-3 whitespace-nowrap"><button type="button" className="me-2 text-xs font-bold text-(--cms-accent-text)" onClick={run(() => viewInvoice(i))}>{tr('common:shared.view')}</button><button type="button" className="text-xs font-bold text-(--cms-accent-text)" onClick={run(() => downloadInvoice(i))}>PDF</button></td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            )}
        </div>
    );
};

export const ClientDocumentsTab = ({ clientId, notify }) => {
    useLanguage();
    const { can } = usePermissions();
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('');
    const [projectId, setProjectId] = useState('');
    const debounced = useDebounced(search.trim(), 300);
    const { data, error, loading, reload } = useResource((signal) => clientApi.documents(clientId, { search: debounced, category, project_id: projectId }, signal), [clientId, debounced, category, projectId]);
    const [file, setFile] = useState(null);
    const [uploadCategory, setUploadCategory] = useState('other');
    const [fileError, setFileError] = useState('');
    const [uploadError, setUploadError] = useState('');
    const [uploading, setUploading] = useState(false);
    const [toDelete, setToDelete] = useState(null);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [deleteError, setDeleteError] = useState('');
    const key = useRef(newRequestKey());

    const choose = (picked) => {
        setUploadError('');
        if (!picked) return;
        if (!DOC_PATTERN.test(picked.name)) { setFileError(tr('clients:ClientOverviewTabs.allowedPdfJpgPngWebp')); return; }
        if (picked.size === 0) { setFileError(tr('clients:ClientOverviewTabs.theFileIsEmpty')); return; }
        if (picked.size > MAX_DOCUMENT_BYTES) { setFileError(tr('clients:ClientOverviewTabs.theFileIsLargerThan', { MAX_DOCUMENT_BYTES: formatBytes(MAX_DOCUMENT_BYTES) })); return; }
        setFileError('');
        key.current = newRequestKey();
        setFile(picked);
    };
    const upload = async () => {
        setUploading(true);
        setUploadError('');
        try {
            const form = new FormData();
            form.append('file', file);
            form.append('category', uploadCategory);
            await clientApi.uploadDocument(clientId, form, key.current);
            notify(tr('clients:ClientOverviewTabs.documentUploaded'));
            setFile(null);
            setUploadCategory('other');
            reload();
        } catch (err) { setUploadError(messageOf(err)); } finally { setUploading(false); }
    };
    const fetchBlob = (d) => (d.source === 'project' ? clientApi.projectDocumentFile(d.project_id, d.id) : clientApi.documentFile(clientId, d.id));
    const view = async (d, download) => {
        try { const blob = await fetchBlob(d); if (download) saveBlob(blob, d.file_name); else openBlob(blob); } catch (err) { notify(messageOf(err), 'error'); }
    };
    const remove = async () => {
        setDeleteBusy(true);
        setDeleteError('');
        try { await clientApi.removeDocument(clientId, toDelete.id); notify(tr('clients:ClientOverviewTabs.documentDeleted')); setToDelete(null); reload(); } catch (err) { setDeleteError(messageOf(err)); } finally { setDeleteBusy(false); }
    };

    if (error && !data) return <ErrorNotice message={error} onRetry={reload} />;
    const docs = data?.documents ?? [];
    const filtered = Boolean(debounced || category || projectId);
    return (
        <div className="flex flex-col gap-4 p-4">
            {(data?.can_upload && can('clients.upload')) && (
                <div className="cms-panel p-3">
                    <p className="mb-3 text-xs font-semibold text-(--cms-muted)">{tr('clients:ClientOverviewTabs.uploadClientDocument')}</p>
                    {!file ? (
                        <label className="flex h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-(--cms-line) bg-(--cms-subtle) transition-colors hover:border-primary/40">
                            <FiUpload size={18} className="text-(--cms-muted)" />
                            <span className="text-xs font-semibold text-(--cms-muted)">{tr('clients:ClientOverviewTabs.chooseFile')}</span>
                            <input type="file" name="file" accept={DOCUMENT_ACCEPT} className="sr-only" onChange={(e) => { choose(e.target.files[0]); e.target.value = ''; }} />
                        </label>
                    ) : (
                        <div className="flex max-w-md flex-col gap-3">
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-(--cms-line) bg-(--cms-subtle) px-3 py-2">
                                <span className="min-w-0 truncate text-[12px] font-medium text-(--cms-ink-2)">{file.name} · {formatBytes(file.size)}</span>
                                <button type="button" aria-label={tr('clients:ClientOverviewTabs.removeSelectedFile')} onClick={() => setFile(null)} className="text-(--cms-muted) hover:text-(--cms-danger)"><FiX size={14} /></button>
                            </div>
                            <SelectField label={tr('common:shared.category')} name="category" value={uploadCategory} onChange={setUploadCategory} options={DOCUMENT_CATEGORIES} />
                            <Button text={uploading ? tr('clients:ClientOverviewTabs.uploading') : tr('clients:ClientOverviewTabs.upload')} variant="primary" onClick={upload} disabled={uploading} />
                        </div>
                    )}
                    {fileError && <p role="alert" className="mt-2 text-[12.5px] text-(--cms-danger)">{fileError}</p>}
                    {uploadError && <p role="alert" className="mt-2 text-[12.5px] text-(--cms-danger)">{uploadError}</p>}
                    <p className="mt-2 text-xs text-(--cms-muted)">{tr('clients:ClientOverviewTabs.storedPrivatelyAgainstThisClient', { MAX_DOCUMENT_BYTES: formatBytes(MAX_DOCUMENT_BYTES) })}</p>
                </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
                <div className="min-w-0 flex-1"><Input aria-label={tr('clients:ClientOverviewTabs.searchDocuments')} placeholder={tr('clients:ClientOverviewTabs.searchDocuments2')} icon={FiSearch} value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} /></div>
                <FilterSelect ariaLabel={tr('common:more.t4c37133b')} className="sm:w-40" value={category} onChange={setCategory} options={[{ value: '', label: tr('common:shared.allCategories') }, ...DOCUMENT_CATEGORIES]} />
                <FilterSelect ariaLabel={tr('common:more.td13c0853')} className="sm:w-48" value={projectId} onChange={setProjectId} options={[{ value: '', label: tr('clients:ClientOverviewTabs.allDocuments') }, ...(data?.projects ?? []).map((p) => ({ value: String(p.id), label: p.name }))]} />
            </div>
            {loading && !data && <p className="text-[13px] text-(--cms-muted)" role="status">{tr('clients:ClientOverviewTabs.loadingDocuments')}</p>}
            {data && docs.length === 0 && <EmptyPanel title={filtered ? tr('clients:ClientOverviewTabs.noDocumentsMatchTheseFilters') : tr('clients:ClientOverviewTabs.noDocumentsYet')}>{filtered ? tr('clients:ClientOverviewTabs.clearAFilterToSee') : tr('clients:ClientOverviewTabs.clientDocumentsAndDocumentsFrom')}</EmptyPanel>}
            {docs.length > 0 && (
                <div className="overflow-x-auto">
                    <table className="cms-table-cards w-full min-w-[820px] text-start text-sm">
                        <thead><tr className="border-b border-(--cms-line) text-xs font-semibold text-(--cms-muted)"><th className="px-4 py-3">{tr('clients:ClientOverviewTabs.document')}</th><th className="px-4 py-3">{tr('common:shared.type')}</th><th className="px-4 py-3">{tr('common:shared.project')}</th><th className="px-4 py-3">{tr('clients:ClientOverviewTabs.size')}</th><th className="px-4 py-3">{tr('clients:ClientOverviewTabs.uploaded')}</th><th className="px-4 py-3">{tr('clients:ClientOverviewTabs.by')}</th><th className="relative px-4 py-3"><span className="sr-only">{tr('common:shared.actions')}</span></th></tr></thead>
                        <tbody className="divide-y divide-(--cms-line)">
                            {docs.map((d) => (
                                <tr key={`${d.source}-${d.id}`}>
                                    <td data-label={tr('common:more.te214b8a2')} className="px-4 py-3 font-semibold text-(--cms-ink) [overflow-wrap:anywhere]">{d.file_name}</td>
                                    <td data-label={tr('common:more.t3deb7456')} className="px-4 py-3 text-[13px]">{categoryLabel(d.category)}</td>
                                    <td data-label={tr('common:more.tf6f4da8d')} className="px-4 py-3 text-[13px]">{d.project_name ?? <span className="text-(--cms-muted)">{tr('clients:ClientOverviewTabs.clientLevel')}</span>}</td>
                                    <td data-label={tr('common:more.tb7152342')} className="px-4 py-3 text-[13px] tabular-nums">{formatBytes(d.size)}</td>
                                    <td data-label={tr('common:more.t80c49489')} className="px-4 py-3 text-[13px]">{formatDate(String(d.created_at).slice(0, 10))}</td>
                                    <td data-label={tr('common:more.tcfadbd7a')} className="px-4 py-3 text-[13px]">{d.uploaded_by_name ?? tr('common:shared.removedUser')}</td>
                                    <td data-label={tr('common:more.tc3cd636a')} className="px-4 py-3">
                                        <div className="flex justify-end gap-1.5">
                                            {d.previewable && <button type="button" aria-label={tr('clients:ClientOverviewTabs.preview', { file_name: d.file_name })} onClick={() => view(d, false)} className="flex h-7 w-7 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-primary"><FiEye size={13} /></button>}
                                            <button type="button" aria-label={tr('clients:ClientOverviewTabs.download', { file_name: d.file_name })} onClick={() => view(d, true)} className="flex h-7 w-7 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-primary"><FiDownload size={13} /></button>
                                            {d.can_delete && can('clients.upload') && <button type="button" aria-label={tr('clients:ClientOverviewTabs.delete', { file_name: d.file_name })} onClick={() => { setDeleteError(''); setToDelete(d); }} className="flex h-7 w-7 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:text-(--cms-danger)"><FiTrash2 size={13} /></button>}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {toDelete && (
                <ConfirmDialog id="client-doc-delete-title" title={tr('clients:ClientOverviewTabs.deleteDocument')} confirmText={tr('common:more.te8df0b79')} busy={deleteBusy} error={deleteError} onConfirm={remove} onCancel={() => setToDelete(null)}>
                    <p><strong>{toDelete.file_name}</strong> {tr('clients:ClientOverviewTabs.willBeRemovedFromThis')}</p>
                </ConfirmDialog>
            )}
        </div>
    );
};
