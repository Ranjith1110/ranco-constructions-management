// Pure palette logic: validation, WCAG contrast and the CSS a stored palette produces.
import { CONTRAST_PAIRS, STATUS_PAIRS, THEME_MODES, THEME_TOKENS, TINT } from '../config/themeTokens.js';
import { HttpError } from './httpError.js';

const HEX = /^#[0-9a-fA-F]{6}$/;
const BY_KEY = new Map(THEME_TOKENS.map((token) => [token.key, token]));

/** Validates the overrides of one theme. Values equal to the default are dropped, so "reset" and "default" are the same thing. */
export function parseOverrides(input, mode) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, `${mode} must be an object of token colours`);
    const entries = Object.entries(input);
    if (entries.length > THEME_TOKENS.length) throw new HttpError(400, 'Too many colour tokens');
    const out = {};
    for (const [key, value] of entries) {
        const token = BY_KEY.get(key);
        if (!token) throw new HttpError(400, `Unknown colour token: ${String(key).slice(0, 40)}`);
        if (typeof value !== 'string' || !HEX.test(value)) throw new HttpError(400, `${token.label} must be a colour like #1A2B3C`);
        const colour = value.toUpperCase();
        if (colour !== token[mode].default) out[key] = colour;
    }
    return out;
}

/** Stored values are re-filtered on the way out, so a hand-edited row can never inject anything. */
export const safeOverrides = (stored, mode) => Object.fromEntries(
    Object.entries(stored ?? {}).filter(([key, value]) => BY_KEY.has(key) && typeof value === 'string' && HEX.test(value) && value.toUpperCase() !== BY_KEY.get(key)[mode].default)
);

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
export const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

/** Every readability rule the palette of one theme breaks. */
export function contrastProblems(overrides, mode) {
    const value = (key) => overrides[key] ?? BY_KEY.get(key)[mode].default;
    const fill = mode === 'dark' ? 'primaryButton' : 'text';
    // A colour with no stylesheet variable in this theme is not used there, so it is not checked.
    const pairs = CONTRAST_PAIRS.filter(([fg]) => BY_KEY.get(fg)[mode].vars.length)
        .map(([fg, bg, min, label]) => [fg, bg === 'buttonFill' ? fill : bg, min, label])
        .map(([fg, bg, min, label]) => ({ tokens: [fg, bg], label, min, ratio: contrast(value(fg), value(bg)) }));
    for (const [key, badge] of Object.entries(STATUS_PAIRS)) {
        const colour = value(key);
        const card = value('card');
        let background;
        if (overrides[key]) background = mix(colour, card, TINT.bg);
        else background = badge[mode].length === 2 ? mix(badge[mode][0], card, badge[mode][1]) : badge[mode][0];
        pairs.push({ tokens: [key], label: `${BY_KEY.get(key).label} badge text`, min: 4.5, ratio: contrast(colour, background) });
    }
    // Compared at two decimals, the precision reported to the editor.
    return pairs.filter((p) => Math.round(p.ratio * 100) < p.min * 100).map((p) => ({ mode, ...p, ratio: Math.round(p.ratio * 100) / 100 }));
}

/** The stylesheet for a stored palette. Built only from catalogue variable names and validated hex values. */
export function paletteCss(palette) {
    const selectors = { light: ':root:root:not(.dark)', dark: ':root:root.dark' };
    return THEME_MODES.map((mode) => {
        const lines = [];
        for (const [key, colour] of Object.entries(safeOverrides(palette[mode], mode))) {
            const token = BY_KEY.get(key);
            for (const name of token[mode].vars) lines.push(`${name}:${colour}`);
            for (const tint of token.tints ?? []) {
                lines.push(`${tint.bg}:color-mix(in srgb, ${colour} ${TINT.bg * 100}%, var(--cms-surface))`);
                lines.push(`${tint.line}:color-mix(in srgb, ${colour} ${TINT.line * 100}%, var(--cms-surface))`);
            }
        }
        return lines.length ? `${selectors[mode]}{${lines.join(';')}}` : '';
    }).join('');
}
