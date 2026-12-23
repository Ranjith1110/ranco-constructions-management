import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { THEME_TOKENS } from '../config/themeTokens.js';
import { contrastProblems, paletteCss } from '../utils/themeColors.js';

const css = fs.readFileSync(new URL('../../client/src/index.css', import.meta.url), 'utf8');
const block = (selector) => {
  const start = css.indexOf(`\n${selector}`);
  assert.ok(start >= 0, `${selector} not found`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/(--cms-[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const light = block(':root,\n.cms-theme-light');
const dark = { ...light, ...block(':root.dark,\n.cms-theme-dark') };

describe('palette tokens', () => {
  test('every default matches the stylesheet variable it controls', () => {
    for (const token of THEME_TOKENS) {
      for (const [mode, sheet] of [['light', light], ['dark', dark]]) {
        for (const name of token[mode].vars) assert.equal(sheet[name]?.toUpperCase(), token[mode].default, `${mode} ${token.key} ${name}`);
      }
    }
  });
  test('no stylesheet variable is controlled by two tokens', () => {
    for (const mode of ['light', 'dark']) {
      const names = THEME_TOKENS.flatMap((t) => t[mode].vars);
      assert.equal(new Set(names).size, names.length, mode);
    }
  });
  test('the approved defaults pass the readability rules and produce no override CSS', () => {
    assert.deepEqual([...contrastProblems({}, 'light'), ...contrastProblems({}, 'dark')], []);
    assert.equal(paletteCss({ light: {}, dark: {} }), '');
  });
  test('the main button is checked against the colour that fills it in each theme', () => {
    const labels = (overrides, mode) => contrastProblems(overrides, mode).map((p) => p.label);
    assert.ok(labels({ primaryButton: '#FFFFFF' }, 'dark').includes('Main button text'));
    assert.ok(!labels({ text: '#FFFFFF' }, 'dark').includes('Main button text'), 'dark text no longer fills the button');
    assert.ok(labels({ text: '#FFFFFF' }, 'light').includes('Main button text'));
    assert.match(paletteCss({ light: {}, dark: { primaryButton: '#22C1AE' } }), /:root\.dark\{--cms-brand-fill:#22C1AE;--cms-primary:#22C1AE\}/);
  });
  test('dark-only colours are not checked against the light theme', () => {
    const dark = contrastProblems({ text: '#FFFFFF', card: '#000000' }, 'light').map((p) => p.label);
    assert.ok(!dark.includes('Body text on cards'));
    assert.match(paletteCss({ light: { bodyText: '#123456' }, dark: {} }), /^$/);
  });
  test('stored junk never reaches the CSS', () => {
    assert.equal(paletteCss({ light: { header: 'url(x)', '}': '#000000' }, dark: { header: '#000000}html{' } }), '');
  });
});
