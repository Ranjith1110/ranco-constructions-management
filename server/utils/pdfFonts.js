// DM Sans for generated PDFs: loads the static TrueType files in server/assets/fonts/dm-sans (SIL OFL 1.1, see LICENSE.txt),
// reads the tables needed for text measurement, and writes them into a PDF as embedded Type 0 / CIDFontType2 fonts, so the
// document looks the same on any device without DM Sans installed. No dependencies; paths are relative to this module.
import fs from 'node:fs';
import zlib from 'node:zlib';

const DIR = new URL('../assets/fonts/dm-sans/', import.meta.url);

/** Weight keys used by the PDF writer. */
export const PDF_FONTS = {
    regular: { file: 'DM-Sans-Regular.ttf', name: 'DMSans-Regular', label: 'DM Sans Regular' },
    medium: { file: 'DM-Sans-Medium.ttf', name: 'DMSans-Medium', label: 'DM Sans Medium' },
    semibold: { file: 'DM-Sans-SemiBold.ttf', name: 'DMSans-SemiBold', label: 'DM Sans SemiBold' },
    bold: { file: 'DM-Sans-Bold.ttf', name: 'DMSans-Bold', label: 'DM Sans Bold' },
    italic: { file: 'DM-Sans-Italic.ttf', name: 'DMSans-Italic', label: 'DM Sans Italic' },
};

function parseCmap(buf, offset) {
    const map = new Map();
    const count = buf.readUInt16BE(offset + 2);
    let table = -1;
    for (let i = 0; i < count; i += 1) {
        const rec = offset + 4 + i * 8;
        const platform = buf.readUInt16BE(rec); const encoding = buf.readUInt16BE(rec + 2);
        if ((platform === 3 && encoding === 1) || (platform === 0 && table < 0)) table = offset + buf.readUInt32BE(rec + 4);
    }
    if (table < 0 || buf.readUInt16BE(table) !== 4) throw new Error('DM Sans: no format 4 cmap');
    const segs = buf.readUInt16BE(table + 6) / 2;
    const end = table + 14; const start = end + segs * 2 + 2; const delta = start + segs * 2; const range = delta + segs * 2;
    for (let s = 0; s < segs; s += 1) {
        const e = buf.readUInt16BE(end + s * 2); const b = buf.readUInt16BE(start + s * 2);
        const d = buf.readInt16BE(delta + s * 2); const r = buf.readUInt16BE(range + s * 2);
        for (let c = b; c <= e && c !== 0xffff; c += 1) {
            let gid;
            if (r === 0) gid = (c + d) & 0xffff;
            else {
                const g = buf.readUInt16BE(range + s * 2 + r + (c - b) * 2);
                gid = g === 0 ? 0 : (g + d) & 0xffff;
            }
            if (gid) map.set(c, gid);
        }
    }
    return map;
}

function parseFont(def) {
    const data = fs.readFileSync(new URL(def.file, DIR));
    const tables = {};
    const n = data.readUInt16BE(4);
    for (let i = 0; i < n; i += 1) {
        const rec = 12 + i * 16;
        tables[data.toString('latin1', rec, rec + 4)] = { offset: data.readUInt32BE(rec + 8), length: data.readUInt32BE(rec + 12) };
    }
    const need = (tag) => { if (!tables[tag]) throw new Error(`DM Sans: missing ${tag} table`); return tables[tag].offset; };
    const head = need('head'); const hhea = need('hhea'); const hmtx = need('hmtx'); const os2 = need('OS/2');
    const upem = data.readUInt16BE(head + 18);
    const scale = 1000 / upem;
    const metrics = data.readUInt16BE(hhea + 34);
    const cmap = parseCmap(data, need('cmap'));
    const advance = (gid) => data.readUInt16BE(hmtx + Math.min(gid, metrics - 1) * 4) * scale;
    return {
        def, data, cmap, advance,
        bbox: [data.readInt16BE(head + 36), data.readInt16BE(head + 38), data.readInt16BE(head + 40), data.readInt16BE(head + 42)].map((v) => Math.round(v * scale)),
        ascent: Math.round(data.readInt16BE(hhea + 4) * scale),
        descent: Math.round(data.readInt16BE(hhea + 6) * scale),
        capHeight: Math.round((data.readUInt16BE(os2) >= 2 ? data.readInt16BE(os2 + 88) : 700) * scale) || 700,
        italic: def.name.endsWith('Italic'),
    };
}

const cache = new Map();
export const loadFont = (key) => {
    if (!cache.has(key)) cache.set(key, parseFont(PDF_FONTS[key]));
    return cache.get(key);
};

/** Glyph for a character; characters DM Sans does not contain fall back to "?" (never dropped silently). */
const glyphOf = (font, ch) => font.cmap.get(ch.codePointAt(0)) ?? font.cmap.get(0x3f);

/** Width of a string in points. */
export function textWidth(key, str, size) {
    const font = loadFont(key);
    let total = 0;
    for (const ch of String(str)) total += font.advance(glyphOf(font, ch));
    return (total * size) / 1000;
}

/** Hex string operand for the content stream, recording which glyphs were used (for /W and /ToUnicode). */
export function encodeText(key, str, used) {
    const font = loadFont(key);
    let hex = '';
    for (const ch of String(str)) {
        const gid = glyphOf(font, ch);
        if (!used.has(gid)) used.set(gid, font.cmap.get(ch.codePointAt(0)) ? ch.codePointAt(0) : 0x3f);
        hex += gid.toString(16).padStart(4, '0');
    }
    return `<${hex}>`;
}

/**
 * Adds the PDF objects for one font via `add(body)` / `addStream(dict, buffer)` and returns the Type 0 font object number.
 * The whole font file is embedded (Flate compressed), the width table and /ToUnicode map cover the glyphs actually used.
 */
export function embedFont(key, used, add, addStream) {
    const font = loadFont(key);
    const file = zlib.deflateSync(font.data);
    const fontFile = addStream(`/Length1 ${font.data.length} /Filter /FlateDecode`, file);
    const flags = 32 | (font.italic ? 64 : 0);
    const descriptor = add(`<< /Type /FontDescriptor /FontName /${font.def.name} /Flags ${flags} /FontBBox [${font.bbox.join(' ')}] /ItalicAngle ${font.italic ? -9 : 0} /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.capHeight} /StemV 80 /FontFile2 ${fontFile} 0 R >>`);
    const gids = [...used.keys()].sort((a, b) => a - b);
    const widths = gids.map((gid) => `${gid} [${Math.round(font.advance(gid))}]`).join(' ');
    const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.def.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /DW 600 /W [${widths}] /CIDToGIDMap /Identity >>`);
    const entries = gids.map((gid) => `<${gid.toString(16).padStart(4, '0')}> <${used.get(gid).toString(16).padStart(4, '0')}>`);
    const chunks = [];
    for (let i = 0; i < entries.length; i += 100) chunks.push(`${Math.min(100, entries.length - i)} beginbfchar\n${entries.slice(i, i + 100).join('\n')}\nendbfchar`);
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${chunks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    const toUnicode = addStream('', Buffer.from(cmap, 'latin1'));
    return add(`<< /Type /Font /Subtype /Type0 /BaseFont /${font.def.name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${toUnicode} 0 R >>`);
}
