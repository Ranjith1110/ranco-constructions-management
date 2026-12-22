import { useState } from 'react';
import { FiUploadCloud } from 'react-icons/fi';
import Button from '../../Button';
import Input from '../../Input';
import { MAX_PHOTOS, MAX_PHOTO_BYTES, PHOTO_ACCEPT, TRACKING_STATUSES } from '../projectConstants';
import { formatBytes } from '../projectFormat';
import { photoProblem } from '../projectUploads';
import { projectApi } from '../projectApi';
import { messageOf } from '../projectHooks';
import { galleryGridClasses, LocalPreview, PhotoThumb } from './PhotoGallery';
import { textareaClasses } from '../projectStyles';
import { Dialog, SelectField } from '../projectUi';
import { newRequestKey } from '../../leads/leadHooks';
import { businessDate } from '../../leads/leadFormat';

/** Post a new progress update (editing === null) or edit an existing one. */
export const UpdateDialog = ({ projectId, phases, editing, onClose, onSaved, notify }) => {
    const [values, setValues] = useState(() => (editing ? {
        phase_id: String(editing.phase_id), reported_progress: String(editing.reported_progress), tracking_status: editing.tracking_status, update_date: editing.update_date, description: editing.description,
    } : { phase_id: phases[0] ? String(phases[0].id) : '', reported_progress: '', tracking_status: 'on_track', update_date: businessDate(), description: '' }));
    const [files, setFiles] = useState([]);
    const photos = editing?.photos ?? [];
    const [removedIds, setRemovedIds] = useState([]);
    const [errors, setErrors] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [key] = useState(() => newRequestKey());
    const set = (patch) => setValues((current) => ({ ...current, ...patch }));
    const phase = phases.find((p) => String(p.id) === values.phase_id);

    const addFiles = (list) => {
        const incoming = [...list];
        const problem = incoming.map(photoProblem).find(Boolean);
        if (problem) return setErrors((e) => ({ ...e, photos: problem }));
        if (photos.length + files.length + incoming.length > MAX_PHOTOS) return setErrors((e) => ({ ...e, photos: `At most ${MAX_PHOTOS} photos per update` }));
        setErrors((e) => ({ ...e, photos: '' }));
        return setFiles((current) => [...current, ...incoming]);
    };

    const submit = async (event) => {
        event.preventDefault();
        const next = {};
        const progress = Number(values.reported_progress);
        if (!values.phase_id) next.phase_id = 'Choose a phase';
        if (values.reported_progress === '' || !Number.isFinite(progress) || progress < 0 || progress > 100) next.reported_progress = 'Enter a percentage from 0 to 100';
        else if (Math.round(progress * 100) / 100 !== progress) next.reported_progress = 'Use at most two decimals';
        if (!values.description.trim()) next.description = 'Describe the progress';
        if (!values.update_date) next.update_date = 'Choose a date';
        setErrors(next);
        if (Object.keys(next).length) return;
        setBusy(true);
        setError('');
        try {
            if (editing) {
                await projectApi.updateUpdate(projectId, editing.id, { phase_id: Number(values.phase_id), reported_progress: progress, tracking_status: values.tracking_status, update_date: values.update_date, description: values.description.trim(), version: editing.version });
                for (const id of removedIds) await projectApi.removePhoto(projectId, editing.id, id);
                if (files.length) {
                    const form = new FormData();
                    files.forEach((file) => form.append('photos', file));
                    await projectApi.addPhotos(projectId, editing.id, form);
                }
                notify('Progress update saved');
            } else {
                const form = new FormData();
                form.append('phase_id', values.phase_id);
                form.append('reported_progress', String(progress));
                form.append('tracking_status', values.tracking_status);
                form.append('update_date', values.update_date);
                form.append('description', values.description.trim());
                files.forEach((file) => form.append('photos', file));
                await projectApi.postUpdate(projectId, form, key);
                notify('Progress update posted');
            }
            onSaved();
        } catch (err) {
            setError(messageOf(err));
            setBusy(false);
        }
    };

    return (
        <Dialog id="update-dialog-title" title={editing ? 'Edit progress update' : 'Post progress update'} wide onClose={busy ? () => {} : onClose} footer={(
            <>
                <Button text="Cancel" variant="secondary" onClick={onClose} disabled={busy} />
                <Button text={busy ? 'Saving…' : editing ? 'Save changes' : 'Post update'} variant="primary" type="submit" onClick={submit} disabled={busy} />
            </>
        )}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField label="Phase" required name="phase_id" value={values.phase_id} onChange={(phase_id) => set({ phase_id })} options={phases.map((p) => ({ value: String(p.id), label: p.name }))} placeholder="Select phase" error={errors.phase_id} />
                    <SelectField label="Status" name="tracking_status" value={values.tracking_status} onChange={(tracking_status) => set({ tracking_status })} options={TRACKING_STATUSES} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input label="Phase progress (%)" required name="reported_progress" type="number" min="0" max="100" step="0.01" inputMode="decimal" value={values.reported_progress} onChange={(e) => set({ reported_progress: e.target.value })} error={errors.reported_progress} helperText={phase && !errors.reported_progress ? `Replaces the current ${phase.progress}% for ${phase.name}.` : undefined} />
                    <Input label="Date" required name="update_date" type="date" max={businessDate()} value={values.update_date} onChange={(e) => set({ update_date: e.target.value })} error={errors.update_date} />
                </div>
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-(--cms-ink-2)">
                    Description<span className="sr-only"> (required)</span>
                    <textarea name="description" rows="3" maxLength={5000} value={values.description} onChange={(e) => set({ description: e.target.value })} className={`${textareaClasses} font-normal`} aria-invalid={errors.description ? true : undefined} />
                    {errors.description && <span className="text-[12.5px] font-normal text-(--cms-danger)">{errors.description}</span>}
                </label>

                <div className="flex flex-col gap-2">
                    <p className="text-xs font-semibold text-(--cms-ink-2)">Photos ({photos.length - removedIds.length + files.length}/{MAX_PHOTOS})</p>
                    <div className={galleryGridClasses}>
                        {photos.filter((p) => !removedIds.includes(p.id)).map((photo) => <PhotoThumb key={photo.id} projectId={projectId} updateId={editing.id} photo={photo} onRemove={(p) => setRemovedIds((ids) => [...ids, p.id])} />)}
                        {files.map((file) => <LocalPreview key={`${file.name}-${file.size}-${file.lastModified}`} file={file} onRemove={(f) => setFiles((list) => list.filter((x) => x !== f))} />)}
                        <label className="flex h-20 w-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-(--cms-line) bg-(--cms-subtle) text-xs font-semibold text-(--cms-muted) hover:border-primary/40">
                            <FiUploadCloud size={18} /> Add photos
                            <input type="file" name="photos" accept={PHOTO_ACCEPT} multiple className="sr-only" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                        </label>
                    </div>
                    {errors.photos && <p role="alert" className="text-[12.5px] text-(--cms-danger)">{errors.photos}</p>}
                    <p className="text-xs text-(--cms-muted)">JPG, PNG or WebP, up to {formatBytes(MAX_PHOTO_BYTES)} each.</p>
                </div>
                {error && <p role="alert" className="text-[13px] font-medium text-(--cms-danger)">{error}</p>}
            </form>
        </Dialog>
    );
};
