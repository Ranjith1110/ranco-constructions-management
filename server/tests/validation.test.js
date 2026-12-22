import './setup.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isDateString, isEmail, isText, toMoney, validateIdParam } from '../middleware/validateMiddleware.js';

describe('validators', () => {
  test('toMoney accepts finite in-range numbers and numeric strings only', () => {
    assert.equal(toMoney(12.5), 12.5);
    assert.equal(toMoney('100'), 100);
    for (const bad of ['abc', NaN, Infinity, -1, '', ' ', null, undefined, true, {}, [], 1e15]) assert.equal(toMoney(bad), null, String(bad));
    assert.equal(toMoney(-5, { min: -10 }), -5);
  });

  test('isDateString only accepts real calendar dates', () => {
    assert.ok(isDateString('2026-02-28'));
    for (const bad of ['2026-02-30', '28/02/2026', '2026-13-01', '', 20260228, null]) assert.equal(isDateString(bad), false, String(bad));
  });

  test('isText / isEmail enforce type, emptiness and length', () => {
    assert.ok(isText('ok', 5));
    for (const bad of [123, '', '   ', 'toolong', null, {}]) assert.equal(isText(bad, 5), false);
    assert.ok(isEmail('a@b.co'));
    for (const bad of ['a@b', 'nope', 123, 'a b@c.d']) assert.equal(isEmail(bad), false);
  });

  test('validateIdParam rejects non-integers, zero and values beyond INT4', () => {
    const run = (value) => {
      let status = 200;
      const res = { status(code) { status = code; return this; }, json() { return this; } };
      validateIdParam({}, res, () => {}, value, 'id');
      return status;
    };
    assert.equal(run('42'), 200);
    for (const bad of ['abc', '0', '-1', '1.5', '99999999999', '1;DROP']) assert.equal(run(bad), 400, bad);
  });
});
