/**
 * Text of a PDF made by utils/simplePdf.js: the embedded DM Sans fonts are written as glyph ids, so this maps each shown
 * string back to Unicode through the font's /ToUnicode table. Lines come out in drawing order, one per drawn string.
 */
export function pdfText(buffer) {
  const s = Buffer.from(buffer).toString('latin1');
  const objectBody = (n) => s.match(new RegExp(`(?:^|\\n)${n} 0 obj\\n([\\s\\S]*?)\\nendobj`))?.[1] ?? '';
  const maps = {};
  const firstPage = s.match(/\/Resources << \/Font << ([^>]*)>>/)?.[1] ?? '';
  for (const [, id, num] of firstPage.matchAll(/\/(F\d) (\d+) 0 R/g)) {
    const toUnicode = objectBody(num).match(/\/ToUnicode (\d+) 0 R/)?.[1];
    const map = new Map();
    for (const [, gid, uni] of objectBody(toUnicode).matchAll(/<([0-9a-f]{4})> <([0-9a-f]{4})>/gi)) map.set(gid.toLowerCase(), String.fromCharCode(parseInt(uni, 16)));
    maps[id] = map;
  }
  const out = [];
  for (const [, id, hex] of s.matchAll(/BT \/(F\d) [\d.]+ Tf [\d. ]+ rg [\d.-]+ [\d.-]+ Td <([0-9a-f]*)> Tj ET/gi)) {
    out.push((hex.match(/.{4}/g) ?? []).map((g) => maps[id]?.get(g.toLowerCase()) ?? '\uFFFD').join(''));
  }
  return out.join('\n');
}
