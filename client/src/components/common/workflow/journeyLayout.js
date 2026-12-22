// Pure layout and navigation helpers for the journey canvas (no React, no permissions: it only positions what the server sends).
export const NODE = { w: 208, h: 104, gapX: 64, gapY: 56, pad: 32 };

/** Snake layout: row 0 left-to-right, row 1 right-to-left, ... so consecutive nodes are always neighbours. */
export function layoutNodes(count, columns) {
    const nodes = [];
    for (let i = 0; i < count; i += 1) {
        const row = Math.floor(i / columns);
        const col = row % 2 === 0 ? i % columns : columns - 1 - (i % columns);
        nodes.push({ index: i, row, col, x: NODE.pad + col * (NODE.w + NODE.gapX), y: NODE.pad + row * (NODE.h + NODE.gapY) });
    }
    const rows = Math.max(1, Math.ceil(count / columns));
    const usedCols = Math.min(count, columns) || 1;
    return { nodes, width: NODE.pad * 2 + usedCols * NODE.w + (usedCols - 1) * NODE.gapX, height: NODE.pad * 2 + rows * NODE.h + (rows - 1) * NODE.gapY };
}

/** Connector path between two laid-out nodes (horizontal inside a row, vertical at a row turn). */
export function connector(a, b) {
    if (a.row === b.row) {
        const dir = b.x > a.x ? 1 : -1;
        const y = a.y + NODE.h / 2;
        return `M ${a.x + (dir > 0 ? NODE.w : 0)} ${y} L ${b.x + (dir > 0 ? 0 : NODE.w)} ${y}`;
    }
    const x = a.x + NODE.w / 2;
    return `M ${x} ${a.y + NODE.h} L ${x} ${b.y}`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 1.8;

/** Scale and translation that fit the whole content inside the viewport and centre it. */
export function fitView(viewW, viewH, contentW, contentH) {
    const scale = clamp(Math.min(viewW / contentW, viewH / contentH), MIN_ZOOM, 1);
    return { scale, x: (viewW - contentW * scale) / 2, y: (viewH - contentH * scale) / 2 };
}

/** Keyboard navigation between nodes: left/right follow the journey order, up/down jump one row. */
export function moveSelection(index, key, columns, count) {
    const step = { ArrowRight: 1, ArrowDown: columns, ArrowLeft: -1, ArrowUp: -columns }[key];
    if (!step) return index;
    return clamp(index + step, 0, count - 1);
}

/** Readable default: fit the width (never below 0.7 so labels stay legible), start at the top; pan to see the rest. */
export function fitWidth(viewW, contentW) {
    const scale = clamp(viewW / contentW, 0.7, 1);
    return { scale, x: Math.max(0, (viewW - contentW * scale) / 2), y: 0 };
}
