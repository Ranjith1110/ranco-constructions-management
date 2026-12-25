import { useCallback, useEffect, useState } from 'react';
import { FiEdit2, FiTrash2, FiUser } from 'react-icons/fi';
import Button from '../../Button';
import { useAuth } from '../../auth/useAuth';
import { healthClass, trackingStatusLabel } from '../projectConstants';
import { formatDate, formatPercent } from '../projectFormat';
import { projectApi } from '../projectApi';
import { messageOf } from '../projectHooks';
import { ConfirmDialog, ErrorNotice, ProgressBar } from '../projectUi';
import ProjectDocumentsPanel from './ProjectDocumentsPanel';
import { PhotoGallery } from './PhotoGallery';
import { UpdateDialog } from './TrackingDialogs';
import { tr, useLanguage } from '../../../../i18n';

const PAGE = 20;

const ProjectTrackingCom = ({ project, phases, canManage, canTrack, onChanged, notify }) => {
    useLanguage();
    const { user } = useAuth();
    const projectId = project.id;
    const [feed, setFeed] = useState({ updates: [], total: 0 });
    const [limit, setLimit] = useState(PAGE);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    const [dialog, setDialog] = useState(null); // null | 'post' | update
    const [toDelete, setToDelete] = useState(null);
    const [busy, setBusy] = useState(false);
    const [deleteError, setDeleteError] = useState('');
    const reload = useCallback(() => setTick((t) => t + 1), []);

    useEffect(() => {
        const controller = new AbortController();
        projectApi.tracking(projectId, { limit }, controller.signal).then(
            (r) => { setFeed(r); setError(''); setLoading(false); },
            (err) => { if (err.name !== 'AbortError') { setError(messageOf(err)); setLoading(false); } },
        );
        return () => controller.abort();
    }, [projectId, limit, tick]);

    const saved = () => { setDialog(null); reload(); onChanged(); };
    const mayChange = (update) => update.event_type === 'update' && (canManage || (canTrack && update.created_by === user?.id));

    const remove = async () => {
        setBusy(true);
        setDeleteError('');
        try {
            await projectApi.removeUpdate(projectId, toDelete.id);
            notify(tr('projects:ProjectTrackingCom.progressUpdateDeleted'));
            setToDelete(null);
            reload();
            onChanged();
        } catch (err) {
            setDeleteError(messageOf(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="flex flex-col gap-4 lg:col-span-2">
                <div className="flex items-center justify-between border-b border-(--cms-line) pb-4">
                    <h3 className="text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectTrackingCom.progressFeed')} {tr('projects:msg.updates', { count: feed.total })}</h3>
                    {canTrack && <Button text={tr('projects:ProjectTrackingCom.postUpdate')} variant="primary" disabled={phases.length === 0} onClick={() => setDialog('post')} />}
                </div>
                {canTrack && phases.length === 0 && <p className="text-xs text-(--cms-muted)">{tr('projects:ProjectTrackingCom.addAPhaseBeforePosting')}</p>}

                {error && <ErrorNotice message={error} onRetry={reload} />}
                {loading && <p className="text-[13px] font-medium text-(--cms-muted)" role="status">{tr('projects:ProjectTrackingCom.loadingProgress')}</p>}
                {!loading && !error && feed.updates.length === 0 && <div className="cms-panel flex h-40 items-center justify-center"><span className="text-[13px] font-medium text-(--cms-muted)">{tr('projects:ProjectTrackingCom.noProgressUpdatesYet')}</span></div>}

                {feed.updates.length > 0 && (
                    <ol className="relative ms-2 flex flex-col gap-4 border-s-2 border-(--cms-line) ps-6">
                        {feed.updates.map((update) => (
                            <li key={update.id} className="cms-panel relative p-3">
                                <div className="absolute -start-[31px] top-6 h-2.5 w-2.5 rounded-full bg-primary ring-4 ring-(--cms-canvas)" />
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="flex min-w-0 items-center gap-3">
                                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-(--cms-selection) text-(--cms-accent-text)"><FiUser size={14} /></div>
                                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                            <span className="text-[13px] font-bold text-(--cms-ink)">{update.author_name ?? tr('common:shared.removedUser')}</span>
                                            <span className="text-xs font-medium text-(--cms-muted)">{formatDate(update.update_date)}</span>
                                            <span className="rounded border border-(--cms-line) px-1.5 py-0.5 text-xs font-semibold text-(--cms-muted)">{update.phase_name}</span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {update.event_type === 'manual' ? <span className="rounded border border-(--cms-line) px-1.5 py-0.5 text-xs font-semibold text-(--cms-muted)">{tr('projects:ProjectTrackingCom.manualAdjustment')}</span> : <span className={healthClass(update.tracking_status)}>{trackingStatusLabel(update.tracking_status)}</span>}
                                        {mayChange(update) && (
                                            <>
                                                <button type="button" aria-label={tr('projects:ProjectTrackingCom.editUpdate')} onClick={() => setDialog(update)} className="flex h-6 w-6 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:bg-(--cms-subtle) hover:text-primary"><FiEdit2 size={10} /></button>
                                                <button type="button" aria-label={tr('projects:ProjectTrackingCom.deleteUpdate')} onClick={() => { setDeleteError(''); setToDelete(update); }} className="flex h-6 w-6 items-center justify-center rounded border border-(--cms-line) text-(--cms-muted) hover:bg-(--cms-subtle) hover:text-(--cms-danger)"><FiTrash2 size={10} /></button>
                                            </>
                                        )}
                                    </div>
                                </div>
                                <p className="mt-4 whitespace-pre-wrap break-words text-[13px] text-(--cms-ink-2)">{update.description}</p>
                                <div className="mt-4 flex items-center gap-3">
                                    <ProgressBar value={update.reported_progress} label={tr('projects:ProjectTrackingCom.reported', { phase_name: update.phase_name, reported_progress: formatPercent(update.reported_progress) })} />
                                    <span className="text-xs font-bold tabular-nums text-(--cms-muted)">{formatPercent(update.reported_progress)}</span>
                                </div>
                                {update.photos.length > 0 && <PhotoGallery projectId={projectId} updateId={update.id} photos={update.photos} />}
                            </li>
                        ))}
                    </ol>
                )}
                {feed.total > feed.updates.length && <Button text={tr('common:shared.loadMore')} variant="secondary" onClick={() => setLimit((l) => l + PAGE)} />}
            </div>

            <ProjectDocumentsPanel project={project} phases={phases} canTrack={canTrack} canManage={canManage} currentUserId={user?.id} onChanged={onChanged} notify={notify} />

            {dialog && <UpdateDialog projectId={projectId} phases={phases} editing={dialog === 'post' ? null : dialog} notify={notify} onClose={() => setDialog(null)} onSaved={saved} />}
            {toDelete && (
                <ConfirmDialog id="update-delete-title" title={tr('projects:ProjectTrackingCom.deleteProgressUpdate')} confirmText={tr('common:more.t98b77260')} busy={busy} error={deleteError} onConfirm={remove} onCancel={() => setToDelete(null)}>
                    <p>{tr('projects:ProjectTrackingCom.thisUpdateWillBeRemoved')} <strong>{toDelete.phase_name}</strong> {tr('projects:ProjectTrackingCom.willReturnToItsPrevious')}</p>
                </ConfirmDialog>
            )}
        </div>
    );
};

export default ProjectTrackingCom;
