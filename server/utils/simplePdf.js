// Minimal PDF table writer (no PDF library): A4, embedded DM Sans (utils/pdfFonts.js), repeating table header, page numbers.
// Text is measured with the real font metrics, long text wraps, and the rupee sign is a real glyph. Characters DM Sans does
// not contain are written as "?" (never dropped silently).
import { embedFont, encodeText, textWidth } from './pdfFonts.js';

const PAGE = { w: 595.28, h: 841.89, margin: 40 };
const BRAND = '0.173 0.349 0.627'; // #2C59A0

const clean = (value) => String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ');

/** Splits text into lines that fit `width` at `size`. Long words are broken by character; overflow beyond maxLines ends in an ellipsis. */
const wrap = (value, width, size, weight, maxLines = Infinity) => {
    const words = clean(value).split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    const push = (line) => lines.push(line);
    for (const word of words) {
        const trial = current ? `${current} ${word}` : word;
        if (textWidth(weight, trial, size) <= width) { current = trial; continue; }
        if (current) push(current);
        let rest = word;
        while (textWidth(weight, rest, size) > width) {
            let cut = rest.length;
            while (cut > 1 && textWidth(weight, rest.slice(0, cut), size) > width) cut -= 1;
            push(rest.slice(0, cut));
            rest = rest.slice(cut);
        }
        current = rest;
    }
    if (current || lines.length === 0) push(current);
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines);
        let last = `${kept[maxLines - 1]}…`;
        while (last.length > 2 && textWidth(weight, last, size) > width) last = `${last.slice(0, -2)}…`;
        kept[maxLines - 1] = last;
        return kept;
    }
    return lines;
};

/**
 * sections: [{ heading?, lines?: string[], table?: { columns: [{ title, width, align? }], rows: string[][] } }]
 * Column widths are relative weights. Returns a Buffer.
 */
export function buildPdf({ title, subtitle = [], sections, logo = null }) {
    const pages = [];
    let ops = [];
    let y = 0;
    const usable = PAGE.w - PAGE.margin * 2;
    const fontIds = { regular: 'F1', semibold: 'F2', bold: 'F3' };
    const used = { regular: new Map(), semibold: new Map(), bold: new Map() };
    const newPage = () => { ops = []; pages.push(ops); y = PAGE.h - PAGE.margin; };
    const text = (x, yy, size, str, weight = 'regular', color = '0 0 0') => ops.push(`BT /${fontIds[weight]} ${size} Tf ${color} rg ${x.toFixed(2)} ${yy.toFixed(2)} Td ${encodeText(weight, clean(str), used[weight])} Tj ET`);
    const rect = (x, yy, w, h, fill) => ops.push(`${fill} rg ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    const ensure = (height) => { if (y - height < PAGE.margin + 18) newPage(); };

    newPage();
    // Optional company logo (prepared by utils/logoImage.js), scaled to fit a 150 x 48 pt box, aspect ratio preserved.
    if (logo) {
        const scale = Math.min(150 / logo.width, 48 / logo.height, 1);
        const logoBox = { w: logo.width * scale, h: logo.height * scale };
        ops.push(`q ${logoBox.w.toFixed(2)} 0 0 ${logoBox.h.toFixed(2)} ${PAGE.margin} ${(y - logoBox.h).toFixed(2)} cm /Im1 Do Q`);
        y -= logoBox.h + 10;
    }
    rect(PAGE.margin, y - 26, usable, 26, BRAND);
    let titleSize = 13;
    while (titleSize > 9 && textWidth('bold', clean(title), titleSize) > usable - 16) titleSize -= 0.5;
    text(PAGE.margin + 8, y - 18, titleSize, wrap(title, usable - 16, titleSize, 'bold', 1)[0], 'bold', '1 1 1');
    y -= 40;
    for (const line of subtitle) for (const part of wrap(line, usable, 9, 'regular')) { text(PAGE.margin, y, 9, part, 'regular', '0.25 0.25 0.3'); y -= 13; }
    y -= 6;

    for (const section of sections) {
        if (section.heading) { ensure(30); text(PAGE.margin, y - 10, 11, wrap(section.heading, usable, 11, 'semibold', 1)[0], 'semibold', BRAND); y -= 20; }
        for (const line of section.lines ?? []) for (const part of wrap(line, usable, 9, 'regular')) { ensure(14); text(PAGE.margin, y - 9, 9, part); y -= 13; }
        if (section.table) {
            const { columns, rows } = section.table;
            const total = columns.reduce((sum, c) => sum + c.width, 0);
            const widths = columns.map((c) => (c.width / total) * usable);
            const SIZE = 8;
            const drawRow = (cells, header, shade) => {
                const weight = header ? 'semibold' : 'regular';
                const wrapped = cells.map((cell, i) => wrap(cell, widths[i] - 6, SIZE, weight, header ? 1 : 3));
                const height = Math.max(16, Math.max(...wrapped.map((l) => l.length)) * 10 + 6);
                ensure(height);
                if (header) rect(PAGE.margin, y - height + 1, usable, height, '0.92 0.94 0.97');
                else if (shade) rect(PAGE.margin, y - height + 1, usable, height, '0.97 0.97 0.98');
                let x = PAGE.margin;
                wrapped.forEach((cellLines, i) => {
                    cellLines.forEach((part, li) => {
                        const px = columns[i].align === 'right' ? x + widths[i] - 3 - textWidth(weight, part, SIZE) : x + 3;
                        text(px, y - 11 - li * 10, SIZE, part, weight);
                    });
                    x += widths[i];
                });
                y -= height;
            };
            drawRow(columns.map((c) => c.title), true);
            rows.forEach((row, i) => {
                const need = Math.max(16, Math.max(...row.map((cell, ci) => wrap(cell, widths[ci] - 6, SIZE, 'regular', 3).length)) * 10 + 6);
                if (y - need < PAGE.margin + 18) { newPage(); drawRow(columns.map((c) => c.title), true); }
                drawRow(row, false, i % 2 === 1);
            });
            if (rows.length === 0) { ensure(16); text(PAGE.margin + 3, y - 11, SIZE, 'No records'); y -= 16; }
            y -= 8;
        }
        y -= 4;
    }
    // Page numbers (footer) use the regular weight; written after all pages are known.
    pages.forEach((content, i) => content.push(`BT /${fontIds.regular} 8 Tf 0.4 0.4 0.4 rg ${PAGE.margin} 22 Td ${encodeText('regular', `Page ${i + 1} of ${pages.length}`, used.regular)} Tj ET`));

    const objects = [];
    const add = (body) => { objects.push(body); return objects.length; };
    const catalog = add(''); const pagesObj = add('');
    const stream = (dict, buf) => add(`<< ${dict} /Length ${buf.length} >>\nstream\n${buf.toString('latin1')}\nendstream`);
    const fontRefs = Object.entries(fontIds).filter(([weight]) => used[weight].size > 0).map(([weight, id]) => `/${id} ${embedFont(weight, used[weight], add, stream)} 0 R`).join(' ');
    let imageRef = '';
    if (logo) {
        let image;
        if (logo.kind === 'jpeg') image = stream(`/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace ${logo.components === 1 ? '/DeviceGray' : '/DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode`, logo.jpeg);
        else {
            const mask = logo.alpha ? stream(`/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, logo.alpha) : 0;
            image = stream(`/Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${mask ? ` /SMask ${mask} 0 R` : ''}`, logo.rgb);
        }
        imageRef = ` /XObject << /Im1 ${image} 0 R >>`;
    }
    const kids = pages.map((content) => {
        const body = content.join('\n');
        const streamObj = add(`<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`);
        return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << ${fontRefs} >>${imageRef} >> /Contents ${streamObj} 0 R >>`);
    });
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((body, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(out, 'latin1');
}
