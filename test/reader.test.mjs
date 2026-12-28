import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReading, missed } from '../reader/reader.mjs';

const item = { from: 'text', th: 'x', ex: 'SECTION 1. {+(2) an electric generating facility that uses nuclear energy is considered to be dispatchable.+}' };
const answer = { v: 'affects', h: 'Counts nuclear as dispatchable', s: 'Defines plants that run on nuclear energy as dispatchable for the state energy fund.', w: 'A reactor could ask for a loan.', e: 'helps', i: 2, t: ['funding'], q: '', c: 'high' };
const w = x => checkReading({ ...answer, w: x }, item).reading.w;

test('the page never mentions the passages the reader was given', () => {
  assert.equal(w('A plant could lose out, but the passages do not say whether a reactor counts.'), 'A plant could lose out, but it is unclear whether a reactor counts.');
  assert.equal(w('A permit is needed. The passages do not show whether on-site power is covered.'), 'A permit is needed. It is unclear whether on-site power is covered.');
  assert.equal(w('The passages indicate related plants may be counted.'), 'Related plants may be counted.');
  assert.equal(w('The law does not say whether it applies.'), 'The law does not say whether it applies.');
});

test('a quote is checked against the text, and loses the marks for added words', () => {
  const q = x => checkReading({ ...answer, q: x }, item);
  assert.equal(q('an electric generating facility that uses nuclear energy is considered to be dispatchable.+}').reading.q, 'an electric generating facility that uses nuclear energy is considered to be dispatchable.');
  assert.equal(q('a reactor is always eligible for a loan').quoteError, 'the quote is not in the text');
});

test('a night GitHub skipped is noticed the next morning', () => {
  const now = Date.parse('2026-12-29T12:19:00Z');
  assert.equal(missed({ TX: { tried: '2026-12-29T05:20:00Z' }, OH: { tried: '2026-12-28T07:53:00Z' } }, now), false);
  assert.equal(missed({ TX: { tried: '2026-12-28T13:10:00Z' } }, now), true);
  assert.equal(missed({}, now), true);
});
