import { useState } from 'react';
import { FiTrash2 } from 'react-icons/fi';
import { projectApi } from '../projectApi';
import { useBlobUrl, useObjectUrl } from '../projectHooks';
import { Dialog } from '../projectUi';
import Button from '../../Button';

const tileClasses = 'relative aspect-[4/3] w-full overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-subtle)';
export const galleryGridClasses = 'grid grid-cols-[repeat(auto-fill,minmax(6.5rem,8.5rem))] gap-2';

const TileMessage = ({ children }) => <div className="flex h-full w-full items-center justify-center px-2 text-center text-[11px] text-(--cms-muted)">{children}</div>;

/** Authorised thumbnail of a stored photo (4:3, cropped to fill). Opens the viewer when clicked. */
export const PhotoThumb = ({ projectId, updateId, photo, onOpen, onRemove }) => {
    const { url, failed } = useBlobUrl((signal) => projectApi.photo(projectId, updateId, photo.id, signal), [projectId, updateId, photo.id]);
    return (
        <div className="relative">
            <div className={tileClasses}>
                {url ? (
                    <button type="button" onClick={onOpen} aria-label={`View photo ${photo.file_name}`} className="block h-full w-full">
                        <img src={url} alt={photo.file_name} loading="lazy" className="h-full w-full object-cover" />
                    </button>
                ) : <TileMessage>{failed ? 'Photo unavailable' : 'Loading…'}</TileMessage>}
            </div>
            {onRemove && <button type="button" aria-label={`Remove photo ${photo.file_name}`} onClick={() => onRemove(photo)} className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-(--cms-line) bg-(--cms-surface) text-(--cms-muted) hover:text-(--cms-danger)"><FiTrash2 size={12} /></button>}
        </div>
    );
};

/** Preview of a file chosen but not yet uploaded. */
export const LocalPreview = ({ file, onRemove }) => {
    const url = useObjectUrl(file);
    return (
        <div className="relative">
            <div className={tileClasses}>
                {url ? <img src={url} alt={file.name} className="h-full w-full object-cover" /> : <TileMessage>Loading…</TileMessage>}
            </div>
            <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file)} className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-(--cms-line) bg-(--cms-surface) text-(--cms-muted) hover:text-(--cms-danger)"><FiTrash2 size={12} /></button>
        </div>
    );
};

const Viewer = ({ projectId, updateId, photos, start, onClose }) => {
    const [index, setIndex] = useState(start);
    const photo = photos[index];
    const { url, failed } = useBlobUrl((signal) => projectApi.photo(projectId, updateId, photo.id, signal), [projectId, updateId, photo.id]);
    return (
        <Dialog id="photo-viewer-title" title={photo.file_name} onClose={onClose} wide footer={photos.length > 1 ? (
            <>
                <Button text="Previous" variant="secondary" onClick={() => setIndex((i) => (i - 1 + photos.length) % photos.length)} />
                <span className="self-center text-xs text-(--cms-muted)" aria-live="polite">{index + 1} of {photos.length}</span>
                <Button text="Next" variant="secondary" onClick={() => setIndex((i) => (i + 1) % photos.length)} />
            </>
        ) : null}>
            <div className="flex h-[min(60vh,32rem)] items-center justify-center overflow-hidden rounded-lg bg-(--cms-subtle)">
                {url ? <img src={url} alt={photo.file_name} className="max-h-full max-w-full object-contain" /> : <TileMessage>{failed ? 'Photo unavailable' : 'Loading…'}</TileMessage>}
            </div>
        </Dialog>
    );
};

/** Compact responsive gallery for one progress update. */
export const PhotoGallery = ({ projectId, updateId, photos }) => {
    const [open, setOpen] = useState(null);
    return (
        <>
            <div className={`mt-4 ${galleryGridClasses}`}>
                {photos.map((photo, i) => <PhotoThumb key={photo.id} projectId={projectId} updateId={updateId} photo={photo} onOpen={() => setOpen(i)} />)}
            </div>
            {open !== null && <Viewer projectId={projectId} updateId={updateId} photos={photos} start={open} onClose={() => setOpen(null)} />}
        </>
    );
};
