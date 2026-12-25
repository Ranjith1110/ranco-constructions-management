import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LOCALES, LOCALE_CODES, FALLBACK_LOCALE } from '../config/locales.js';

const CLIENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/src');
const DIR = path.join(CLIENT, 'i18n/locales');
const PLURAL = /_(zero|one|two|few|many|other)$/;

const flatten = (tree, prefix = '', out = {}) => {
    for (const [key, value] of Object.entries(tree)) {
        if (value && typeof value === 'object') flatten(value, `${prefix}${key}.`, out);
        else out[`${prefix}${key}`] = value;
    }
    return out;
};
const namespaces = (locale) => readdirSync(path.join(DIR, locale)).filter((f) => f.endsWith('.json')).sort();
const catalog = (locale, file) => flatten(JSON.parse(readFileSync(path.join(DIR, locale, file), 'utf8')));
const placeholders = (text) => [...new Set([...String(text).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].sort();
const base = (key) => key.replace(PLURAL, '');

test('the server and client agree on the supported languages', async () => {
    const client = await import(pathToFileURL(path.join(CLIENT, 'i18n/locales.js')).href);
    assert.deepEqual(client.LOCALES.map((l) => [l.code, l.dir]), LOCALES.map((l) => [l.code, l.dir]));
    assert.equal(client.FALLBACK_LOCALE, FALLBACK_LOCALE);
    assert.deepEqual(readdirSync(DIR).sort(), [...LOCALE_CODES].sort());
});

for (const locale of LOCALE_CODES.filter((code) => code !== FALLBACK_LOCALE)) {
    test(`${locale} has every message, none empty, with matching placeholders and plural forms`, () => {
        assert.deepEqual(namespaces(locale), namespaces(FALLBACK_LOCALE));
        const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
        const problems = [];
        for (const file of namespaces(FALLBACK_LOCALE)) {
            const english = catalog(FALLBACK_LOCALE, file);
            const other = catalog(locale, file);
            const known = new Set(Object.keys(english).map(base));
            for (const [key, value] of Object.entries(other)) {
                if (!known.has(base(key))) problems.push(`${file} extra ${key}`);
                if (typeof value !== 'string' || !value.trim()) problems.push(`${file} empty ${key}`);
            }
            for (const [key, text] of Object.entries(english)) {
                if (PLURAL.test(key)) {
                    const wanted = [...new Set(Object.keys(english).filter((k) => base(k) === base(key)).flatMap((k) => placeholders(english[k])))];
                    for (const category of categories) {
                        const form = other[`${base(key)}_${category}`];
                        if (form === undefined) problems.push(`${file} missing ${base(key)}_${category}`);
                        // A form may spell the number out ("two days"), but may not invent a placeholder.
                        else if (placeholders(form).some((p) => !wanted.includes(p))) problems.push(`${file} placeholders ${base(key)}_${category}`);
                    }
                } else if (other[key] === undefined) problems.push(`${file} missing ${key}`);
                else if (placeholders(other[key]).join() !== placeholders(text).join()) problems.push(`${file} placeholders ${key}`);
            }
        }
        assert.deepEqual([...new Set(problems)], []);
    });
}

test('every message key used by the app exists in English', () => {
    const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return ['locales', '_to_delete'].includes(e.name) ? [] : files(full);
        return /\.jsx?$/.test(e.name) ? [full] : [];
    });
    const known = new Set();
    for (const file of namespaces(FALLBACK_LOCALE)) for (const key of Object.keys(catalog(FALLBACK_LOCALE, file))) known.add(`${file.replace('.json', '')}:${base(key)}`);
    const unresolved = [];
    for (const file of files(CLIENT)) {
        const code = readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
        for (const match of code.matchAll(/['"`]([a-zA-Z]+:[A-Za-z0-9_.]+)['"`]/g)) {
            const [ns] = match[1].split(':');
            if (namespaces(FALLBACK_LOCALE).includes(`${ns}.json`) && !known.has(match[1])) unresolved.push(`${path.relative(CLIENT, file)} ${match[1]}`);
        }
    }
    assert.deepEqual(unresolved, []);
});
