import { useEffect, useRef, useState } from 'react';
import { FiMinus, FiPlus } from 'react-icons/fi';
import Button from '../common/Button';
import { Shell } from '../admin/user/UserDialogs';
import { croppedFile, drawCrop, fullCrop, moveCrop, resizeCrop } from './logoCrop';
import { tr, useLanguage } from '../../i18n';
import { tv } from '../../i18n/values';

const MAX_ZOOM = 4;
const CORNERS = [['nw', 'left-0 top-0 cursor-nwse-resize'], ['ne', 'left-full top-0 cursor-nesw-resize'], ['sw', 'left-0 top-full cursor-nesw-resize'], ['se', 'left-full top-full cursor-nwse-resize']];
const START = { zoom: 1, pan: { x: 0, y: 0 } };

// How the result will sit in the two small logo spaces of the application (sidebar 32px, mobile top bar 30px).
const FitPreview = ({ image, crop, className, label }) => {
    useLanguage();
    const canvas = useRef(null);
    useEffect(() => {
        const scale = Math.min(1, 160 / Math.max(crop.width, crop.height));
        drawCrop(canvas.current, image, crop, Math.max(1, Math.round(crop.width * scale)), Math.max(1, Math.round(crop.height * scale)));
    }, [image, crop]);
    return <span className="flex items-center gap-2 text-xs text-(--cms-muted)"><canvas ref={canvas} className={className} data-custom="true" aria-hidden="true" />{tv(label)}</span>;
};

/** Optional cropping of a chosen logo. It opens with the whole image selected; nothing is uploaded from here. */
const LogoCropDialog = ({ file, url, onApply, onCancel }) => {
    useLanguage();
    const stage = useRef(null);
    const drag = useRef(null);
    const [image, setImage] = useState(null);
    const [box, setBox] = useState(null); // stage size on screen
    const [crop, setCrop] = useState(null);
    const [view, setView] = useState(START);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const next = new Image();
        next.onload = () => { setImage(next); setCrop(fullCrop({ width: next.naturalWidth, height: next.naturalHeight })); };
        next.onerror = () => setError(tr('superAdmin:LogoCropDialog.thisFileIsNotAn'));
        next.src = url;
        return () => { next.onload = null; next.onerror = null; };
    }, [url]);
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
        observer.observe(stage.current);
        return () => observer.disconnect();
    }, []);

    const size = image && { width: image.naturalWidth, height: image.naturalHeight };
    const ready = Boolean(image && box && crop);
    // At zoom 1 the whole image is visible, with a margin for the corner handles.
    const scale = ready ? Math.min((box.width - 24) / size.width, (box.height - 24) / size.height) * view.zoom : 1;
    const origin = ready ? { x: (box.width - size.width * scale) / 2 + view.pan.x, y: (box.height - size.height * scale) / 2 + view.pan.y } : null;

    const zoomTo = (zoom) => setView((current) => {
        const next = Math.min(Math.max(zoom, 1), MAX_ZOOM);
        const ratio = next / current.zoom;
        return { zoom: next, pan: next === 1 ? START.pan : { x: current.pan.x * ratio, y: current.pan.y * ratio } };
    });

    const down = (event) => {
        if (!ready || busy) return;
        const corner = event.target.dataset.corner;
        const movable = crop.width < size.width - 1 || crop.height < size.height - 1;
        const mode = corner ?? (event.target.dataset.crop && movable ? 'move' : 'pan');
        drag.current = { mode, x: event.clientX, y: event.clientY, crop, pan: view.pan };
        stage.current.setPointerCapture(event.pointerId);
        event.preventDefault();
    };
    const move = (event) => {
        const start = drag.current;
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (start.mode === 'pan') setView((current) => ({ ...current, pan: { x: start.pan.x + dx, y: start.pan.y + dy } }));
        else setCrop((start.mode === 'move' ? moveCrop(start.crop, dx / scale, dy / scale, size) : resizeCrop(start.crop, start.mode, dx / scale, dy / scale, size)));
    };
    const up = () => { drag.current = null; };
    const keys = (event) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!step || !ready) return;
        event.preventDefault();
        const [dx, dy] = step.map((v) => v * Math.max(1, Math.round(Math.max(size.width, size.height) / 50)));
        setCrop(event.shiftKey ? resizeCrop(crop, 'se', dx, dy, size) : moveCrop(crop, dx, dy, size));
    };

    const apply = async () => {
        if (!ready || busy) return;
        setBusy(true);
        setError('');
        try {
            onApply(await croppedFile(file, image, crop, size));
        } catch (e) {
            setError(e.message);
            setBusy(false);
        }
    };

    return (
        <Shell id="logo-crop-title" title={tr('superAdmin:LogoCropDialog.cropLogo')} confirmText={tr('common:more.t4c5b3158')} busy={busy} error={error} onConfirm={apply} onCancel={onCancel}>
            <p>{tr('superAdmin:LogoCropDialog.theWholeLogoIsSelected')}</p>
            <div ref={stage} tabIndex={0} role="group" aria-label={tr('superAdmin:LogoCropDialog.cropAreaArrowKeysMove')}
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys}
                className="relative h-64 w-full cursor-grab touch-none select-none overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-subtle)">
                {ready && (
                    <>
                        <img src={url} alt={tr('superAdmin:LogoCropDialog.logoBeingCropped')} draggable={false} className="pointer-events-none absolute max-w-none" style={{ left: origin.x, top: origin.y, width: size.width * scale, height: size.height * scale }} />
                        <div data-crop="true" data-testid="crop-selection" className="absolute cursor-move border-2 border-(--cms-accent)"
                            style={{ left: origin.x + crop.x * scale, top: origin.y + crop.y * scale, width: crop.width * scale, height: crop.height * scale, boxShadow: '0 0 0 100vmax rgb(8 14 12 / 45%)' }}>
                            {CORNERS.map(([corner, place]) => <span key={corner} data-corner={corner} className={`absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-(--cms-accent) bg-(--cms-surface) ${place}`} />)}
                        </div>
                    </>
                )}
            </div>
            <div className="flex items-center gap-2">
                <button type="button" className="cms-icon-button" aria-label={tr('superAdmin:LogoCropDialog.zoomOut')} disabled={view.zoom <= 1} onClick={() => zoomTo(view.zoom - 0.25)}><FiMinus size={16} /></button>
                <input type="range" aria-label={tr('superAdmin:LogoCropDialog.zoom')} min="1" max={MAX_ZOOM} step="0.05" value={view.zoom} onChange={(e) => zoomTo(Number(e.target.value))} className="min-w-0 flex-1" />
                <button type="button" className="cms-icon-button" aria-label={tr('superAdmin:LogoCropDialog.zoomIn')} disabled={view.zoom >= MAX_ZOOM} onClick={() => zoomTo(view.zoom + 0.25)}><FiPlus size={16} /></button>
                <Button text={tr('superAdmin:LogoCropDialog.resetCrop')} variant="secondary" disabled={!ready || busy} onClick={() => { setCrop(fullCrop(size)); setView(START); }} />
            </div>
            {ready && (
                <div className="flex flex-wrap gap-4">
                    <FitPreview image={image} crop={crop} className="cms-sidebar-logo" label={tr('superAdmin:LogoCropDialog.sidebar')} />
                    <FitPreview image={image} crop={crop} className="h-[30px] w-[30px] rounded-md border border-(--cms-line) bg-white object-contain p-0.5" label={tr('superAdmin:LogoCropDialog.mobileTopBar')} />
                </div>
            )}
        </Shell>
    );
};

export default LogoCropDialog;
