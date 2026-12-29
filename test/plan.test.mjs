import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, night } from '../engine/plan.mjs';
import { CODES } from '../engine/states.mjs';

const now = Date.parse('2027-01-20T07:41:00Z');

test('the nightly run covers every state, the slowest first', () => {
  assert.deepEqual(plan({ now }), CODES);
  assert.equal(new Set(CODES).size, CODES.length);
  const order = plan({ now, status: { TX: { min: 95 }, DE: { min: 2 }, MI: { min: 60 } } });
  assert.deepEqual([order[0], order[1], order.at(-1), order.length], ['TX', 'MI', 'DE', CODES.length]);
});

test('a run can be asked for a few states', () => {
  assert.deepEqual(plan({ only: 'tx, VA  zz' }), ['TX', 'VA']);
  assert.deepEqual(plan({ only: 'nowhere' , now }), CODES);
});

test('a scheduled run takes only the states that nobody has scraped that night', () => {
  const at = t => Date.parse(`2026-12-${t}:00Z`), status = Object.fromEntries(CODES.map(c => [c, { tried: '2026-12-29T08:20:00Z' }]));
  // started by hand at 08:13, and GitHub's own run turns up ten hours later
  assert.deepEqual(plan({ spare: true, status, now: at('29T18:08') }), []);
  status.OH = { tried: '2026-12-28T22:51:00Z' };
  delete status.TX;
  assert.deepEqual(plan({ spare: true, status, now: at('29T18:08') }).sort(), ['OH', 'TX']);
  // on time the next night, or half a day late, it takes them all
  assert.equal(plan({ spare: true, status, now: at('30T05:07') }).length, CODES.length);
  assert.equal(plan({ spare: true, status, now: at('30T17:30') }).length, CODES.length);
  // an evening start in the summer, when 10 PM Pacific is 05:00 UTC, still belongs to the same night
  assert.equal(new Date(night(Date.parse('2027-07-02T04:52:00Z'))).toISOString(), '2027-07-02T04:00:00.000Z');
  assert.equal(new Date(night(Date.parse('2027-07-02T03:59:00Z'))).toISOString(), '2027-07-01T04:00:00.000Z');
});
