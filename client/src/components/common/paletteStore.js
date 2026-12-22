// The cached copy of the signed-in user's company palette and the one <style> element it is written to.
export const PALETTE_KEY = 'cms-palette';
export const DEFAULT_PALETTE = Object.freeze({ owner: null, tag: '', css: '', values: { light: {}, dark: {} } });

export const readPalette = () => {
    try {
        const stored = JSON.parse(localStorage.getItem(PALETTE_KEY) ?? 'null');
        return typeof stored?.css === 'string' && typeof stored.tag === 'string' ? stored : DEFAULT_PALETTE;
    } catch {
        return DEFAULT_PALETTE;
    }
};

export const styleTag = () => {
    let tag = document.getElementById('cms-palette');
    if (!tag) {
        tag = document.createElement('style');
        tag.id = 'cms-palette';
        document.head.appendChild(tag);
    }
    return tag;
};
