import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FiMaximize, FiMinus, FiPlus, FiRotateCcw } from 'react-icons/fi';
import JourneyNode from './JourneyNode';
import { clamp, connector, fitView, fitWidth, layoutNodes, MAX_ZOOM, MIN_ZOOM, moveSelection, NODE } from './journeyLayout';
import { tr, useLanguage } from '../../../i18n';

const columnsFor = (w) => clamp(Math.floor(w / 0.85 / (NODE.w + NODE.gapX)), 2, 6);
const tool = 'inline-flex h-8 w-8 items-center justify-center rounded-md border border-(--cms-line) bg-(--cms-surface) text-(--cms-ink-2) hover:bg-(--cms-subtle) focus-visible:ring-2 focus-visible:ring-primary';

/** Pannable, zoomable connected canvas. Nodes and counts come from the server; this component only lays them out. */
const JourneyCanvas = ({ steps, selectedKey, onSelect }) => {
    useLanguage();
    const viewRef = useRef(null);
    const [width, setWidth] = useState(720);
    const columns = columnsFor(width);
    const layout = useMemo(() => layoutNodes(steps.length, columns), [steps.length, columns]);
    const drag = useRef(null);
    const [view, setView] = useState({ scale: 1, x: 0, y: 0 });

    const fit = useCallback(() => {
        const el = viewRef.current;
        if (el) setView(fitView(el.clientWidth, el.clientHeight, layout.width, layout.height));
    }, [layout]);
    const initial = useCallback(() => {
        const el = viewRef.current;
        if (el) setView(fitWidth(el.clientWidth, layout.width));
    }, [layout]);

    useLayoutEffect(() => { if (viewRef.current) setWidth(viewRef.current.clientWidth); }, []);
    useLayoutEffect(() => { initial(); }, [initial]);
    useEffect(() => {
        const el = viewRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(() => { setWidth(el.clientWidth); initial(); });
        ro.observe(el);
        return () => ro.disconnect();
    }, [initial]);

    const zoom = (factor, cx, cy) => setView((v) => {
        const scale = clamp(v.scale * factor, MIN_ZOOM, MAX_ZOOM);
        const el = viewRef.current;
        const px = cx ?? (el ? el.clientWidth / 2 : 0);
        const py = cy ?? (el ? el.clientHeight / 2 : 0);
        const k = scale / v.scale;
        return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });

    const onPointerDown = (e) => {
        if (e.target.closest('button')) return;
        drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
        e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e) => {
        if (!drag.current) return;
        setView((v) => ({ ...v, x: drag.current.vx + e.clientX - drag.current.x, y: drag.current.vy + e.clientY - drag.current.y }));
    };
    const endDrag = () => { drag.current = null; };
    const onWheel = (e) => {
        if (!e.ctrlKey && !e.metaKey) return; // plain scrolling keeps scrolling the page
        e.preventDefault();
        const rect = viewRef.current.getBoundingClientRect();
        zoom(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - rect.left, e.clientY - rect.top);
    };
    useEffect(() => {
        const el = viewRef.current;
        el?.addEventListener('wheel', onWheel, { passive: false });
        return () => el?.removeEventListener('wheel', onWheel);
    });

    const selectedIndex = steps.findIndex((s) => s.key === selectedKey);
    const onKeyDown = (e) => {
        if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(1.2); return; }
        if (e.key === '-') { e.preventDefault(); zoom(1 / 1.2); return; }
        if (e.key === '0') { e.preventDefault(); fit(); return; }
        if (e.key.startsWith('Arrow')) {
            e.preventDefault();
            let next = moveSelection(selectedIndex < 0 ? 0 : selectedIndex, e.key, columns, steps.length);
            // The snake layout reverses odd rows, so vertical/horizontal keys follow the drawn position.
            const here = layout.nodes[selectedIndex < 0 ? 0 : selectedIndex];
            const target = e.key === 'ArrowUp' || e.key === 'ArrowDown' ? layout.nodes.find((n) => n.row === here.row + (e.key === 'ArrowDown' ? 1 : -1) && n.col === here.col) : layout.nodes.find((n) => n.row === here.row && n.col === here.col + (e.key === 'ArrowRight' ? 1 : -1));
            if (target) next = target.index;
            const step = steps[next];
            if (step && step.kind !== 'start' && step.kind !== 'end') onSelect(step.key);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-(--cms-muted)">{tr('workflow:JourneyCanvas.dragToPanCtrlScroll')}</p>
                <div className="flex gap-1" role="toolbar" aria-label={tr('workflow:JourneyCanvas.canvasControls')}>
                    <button type="button" className={tool} aria-label={tr('workflow:JourneyCanvas.zoomIn')} onClick={() => zoom(1.2)}><FiPlus size={14} /></button>
                    <button type="button" className={tool} aria-label={tr('workflow:JourneyCanvas.zoomOut')} onClick={() => zoom(1 / 1.2)}><FiMinus size={14} /></button>
                    <button type="button" className={tool} aria-label={tr('workflow:JourneyCanvas.fitToView')} onClick={fit}><FiMaximize size={14} /></button>
                    <button type="button" className={tool} aria-label={tr('workflow:JourneyCanvas.resetView')} onClick={initial}><FiRotateCcw size={14} /></button>
                </div>
            </div>
            <div ref={viewRef} tabIndex={0} role="group" aria-label={tr('workflow:JourneyCanvas.roleJourneyCanvas')} data-testid="journey-canvas" data-scale={view.scale.toFixed(2)}
                className="relative cursor-grab active:cursor-grabbing h-[min(72vh,720px)] min-h-[320px] w-full touch-none overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-subtle) outline-none focus-visible:ring-2 focus-visible:ring-primary"
                style={{ backgroundImage: 'radial-gradient(var(--cms-line) 1px, transparent 1px)', backgroundSize: '20px 20px' }}
                onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={onKeyDown}>
                <div className="absolute start-0 top-0 origin-top-left" style={{ width: layout.width, height: layout.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
                    <svg className="pointer-events-none absolute inset-0" width={layout.width} height={layout.height} aria-hidden="true">
                        <defs><marker id="journey-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="var(--cms-ink-2)" /></marker></defs>
                        {layout.nodes.slice(1).map((n, i) => <path key={n.index} data-testid="journey-connector" d={connector(layout.nodes[i], n)} fill="none" stroke="var(--cms-ink-2)" strokeWidth="2" markerEnd="url(#journey-arrow)" />)}
                    </svg>
                    {steps.map((s, i) => <JourneyNode key={s.key} step={s} selected={s.key === selectedKey} onSelect={() => onSelect(s.key)} style={{ left: layout.nodes[i].x, top: layout.nodes[i].y, width: NODE.w, height: s.kind === 'start' || s.kind === 'end' ? NODE.h : NODE.h }} />)}
                </div>
            </div>
        </div>
    );
};

export default JourneyCanvas;
