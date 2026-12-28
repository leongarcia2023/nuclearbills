import test from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../engine/plan.mjs';
import { CODES } from '../engine/states.mjs';

const now = Date.parse('2027-01-20T07:41:00Z');

test('the nightly run covers every state', () => {
  assert.deepEqual(plan({ now }), CODES);
  assert.equal(new Set(CODES).size, CODES.length);
});

test('a run can be asked for a few states', () => {
  assert.deepEqual(plan({ only: 'tx, VA  zz' }), ['TX', 'VA']);
  assert.deepEqual(plan({ only: 'nowhere' , now }), CODES);
});

test('the backup run takes only the states the first run missed', () => {
  const status = Object.fromEntries(CODES.map(c => [c, { tried: '2027-01-20T05:30:00Z' }]));
  assert.deepEqual(plan({ spare: true, status, now }), []);
  status.OH.tried = '2027-01-19T05:30:00Z'; delete status.TX;
  assert.deepEqual(plan({ spare: true, status, now }).sort(), ['OH', 'TX']);
});
