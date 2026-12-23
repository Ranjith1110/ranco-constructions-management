// Turns the draft colours into inline CSS variables for the preview, using the server's token catalogue.
export const previewStyle = (tokens, tint, overrides, mode) => {
    const style = {};
    for (const token of tokens) {
        const colour = overrides[token.key] ?? token[mode].default;
        for (const name of token[mode].vars) style[name] = colour;
        if (overrides[token.key]) {
            for (const badge of token.tints ?? []) {
                style[badge.bg] = `color-mix(in srgb, ${colour} ${tint.bg * 100}%, var(--cms-surface))`;
                style[badge.line] = `color-mix(in srgb, ${colour} ${tint.line * 100}%, var(--cms-surface))`;
            }
        }
    }
    return style;
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (top, bottom, alpha) => {
    const a = rgb(top);
    const b = rgb(bottom);
    return `#${a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
};
const luminance = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

/** The same readability rules the server applies before publishing (which remains the authority). */
export const readabilityProblems = ({ tokens, tint, contrast_pairs: pairs, status_pairs: badges }, overrides, mode) => {
    const byKey = Object.fromEntries(tokens.map((t) => [t.key, t]));
    const value = (key) => overrides[key] ?? byKey[key][mode].default;
    const fill = mode === 'dark' ? 'primaryButton' : 'text'; // the main button's background, as on the server
    const used = pairs.filter(([fg]) => byKey[fg][mode].vars.length); // some colours exist in one theme only
    const checks = used.map(([fg, bg, min, label]) => ({ label, min, ratio: contrast(value(fg), value(bg === 'buttonFill' ? fill : bg)) }));
    for (const [key, badge] of Object.entries(badges)) {
        const card = value('card');
        const [fill, alpha] = badge[mode];
        let background = alpha === undefined ? fill : mix(fill, card, alpha);
        if (overrides[key]) background = mix(value(key), card, tint.bg);
        checks.push({ label: `${byKey[key].label} badge text`, min: 4.5, ratio: contrast(value(key), background) });
    }
    return checks.filter((c) => Math.round(c.ratio * 100) < c.min * 100).map((c) => ({ ...c, mode, ratio: Math.round(c.ratio * 100) / 100 }));
};
