// Translation completeness, computed from the catalogues that actually ship. English is the reference.
export const flatten = (tree, prefix = '', out = {}) => {
    for (const [key, value] of Object.entries(tree ?? {})) {
        if (value && typeof value === 'object') flatten(value, `${prefix}${key}.`, out);
        else out[`${prefix}${key}`] = value;
    }
    return out;
};
const placeholders = (text) => [...String(text).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join();

// A plural form may spell the number out ("two days"), so it may omit a placeholder but never invent one.
const placeholdersMatch = (key, english, other) => {
    if (!/_(zero|one|two|few|many|other)$/.test(key)) return placeholders(other) === placeholders(english);
    const known = new Set(placeholders(english).split(','));
    return placeholders(other).split(',').every((p) => !p || known.has(p));
};

/** english and other are { namespace: catalogue }. */
export const coverageOf = (english, other) => {
    const report = { total: 0, available: 0, missing: [], empty: [], invalid: [] };
    for (const [ns, tree] of Object.entries(english)) {
        const theirs = flatten(other[ns]);
        for (const [key, text] of Object.entries(flatten(tree))) {
            report.total += 1;
            const name = `${ns}:${key}`;
            if (!(key in theirs)) report.missing.push(name);
            else if (!String(theirs[key]).trim()) report.empty.push(name);
            else if (!placeholdersMatch(key, text, theirs[key])) report.invalid.push(name);
            else report.available += 1;
        }
    }
    // Rounded down, so 100 is only ever shown when nothing at all is wrong.
    report.percent = report.total ? Math.floor((report.available / report.total) * 100) : 0;
    return report;
};
