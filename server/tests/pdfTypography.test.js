import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPdf } from '../utils/simplePdf.js';
import { PDF_FONTS, textWidth } from '../utils/pdfFonts.js';
import { pdfText } from './pdfText.js';

// Typography of generated PDFs: DM Sans is embedded (no reliance on installed fonts), the rupee sign is a real glyph,
// text is measured with the font's own metrics, and long content wraps and paginates instead of being cut off.

const raw = (buffer) => buffer.toString('latin1');
const longText = 'Supply, fabrication and installation of reinforced concrete work including shuttering, curing and finishing as per drawing and specification '.repeat(3);

test('PDF fonts: DM Sans files are embedded and no built-in Helvetica is referenced', () => {
  const pdf = buildPdf({ title: 'TAX INVOICE', sections: [{ heading: 'Summary', lines: ['Total ₹ 1,18,000.00'] }, { table: { columns: [{ title: 'A', width: 1 }], rows: [['x']] } }] });
  const text = raw(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  for (const name of ['DMSans-Regular', 'DMSans-SemiBold', 'DMSans-Bold']) assert.ok(text.includes(`/BaseFont /${name}`), name);
  assert.ok(text.includes('/FontFile2') && text.includes('/Length1'), 'font programs are embedded, not just named');
  assert.ok(text.includes('/ToUnicode'));
  assert.equal(text.includes('Helvetica'), false);
  assert.equal(text.includes('/Type1'), false);
});

test('PDF fonts: every configured weight loads and measures text', () => {
  for (const key of Object.keys(PDF_FONTS)) assert.ok(textWidth(key, 'Invoice 1,00,000.00', 10) > 40, key);
  assert.ok(textWidth('bold', 'Invoice', 10) > textWidth('regular', 'Invoice', 10), 'bold is wider than regular');
});

test('PDF text: rupee sign, percent, GSTIN, accents and a missing glyph', () => {
  const pdf = buildPdf({ title: 'Quotation ₹', subtitle: ['GSTIN: 33AAAAA0000A1Z5 | José Müller'], sections: [{ lines: ['Rate ₹ 12,500.50 @ 18% GST', 'Chinese 数 is not in DM Sans'] }] });
  const out = pdfText(pdf);
  assert.ok(out.includes('Quotation ₹'));
  assert.ok(out.includes('33AAAAA0000A1Z5') && out.includes('José Müller'));
  assert.ok(out.includes('₹ 12,500.50 @ 18% GST'));
  assert.ok(out.includes('Chinese ? is not in DM Sans'), 'unsupported characters become "?", they are not dropped');
});

test('PDF layout: long lines and table cells wrap, wide rows stay inside the page, long tables paginate with a repeated header', () => {
  const rows = Array.from({ length: 120 }, (_, i) => [String(i + 1), i === 0 ? longText : `Item ${i + 1}`, `${(i + 1) * 1234.5}`]);
  const pdf = buildPdf({ title: 'Estimate', subtitle: [longText], sections: [{ lines: [longText] }, { table: { columns: [{ title: '#', width: 1 }, { title: 'Description', width: 8 }, { title: 'Amount', width: 3, align: 'right' }], rows } }] });
  const text = raw(pdf);
  const pages = Number(text.match(/\/Count (\d+)/)[1]);
  assert.ok(pages >= 3, `expected a multi-page document, got ${pages}`);
  const out = pdfText(pdf);
  assert.equal(out.split('\n').filter((l) => l === 'Description').length, pages, 'table header repeats on every page');
  for (let n = 1; n <= pages; n += 1) assert.ok(out.includes(`Page ${n} of ${pages}`), `page number ${n}`);
  for (const line of out.split('\n')) assert.ok(textWidth(line.startsWith('Estimate') ? 'bold' : 'regular', line, 8) < 520, 'no drawn string is wider than the page');
  // the long description is wrapped, not truncated with a marker
  assert.equal(out.includes('~'), false);
  assert.ok(out.includes('specification'));
});

test('PDF layout: a very long unbroken word is split instead of running off the page', () => {
  const pdf = buildPdf({ title: 'T', sections: [{ lines: ['A'.repeat(400)] }] });
  const out = pdfText(pdf).split('\n').filter((l) => l.startsWith('AAA'));
  assert.ok(out.length >= 2);
  for (const line of out) assert.ok(textWidth('regular', line, 9) <= 515.5);
});
