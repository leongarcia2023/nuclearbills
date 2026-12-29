import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDecision, checkProgram, checkAnswer, merge } from '../engine/notes.mjs';
import { record, offers, profiles } from '../engine/profiles.mjs';

const today = '2026-12-28';
const va = { st: 'VA', d: '2025-11-12', k: 'commission', who: 'State Corporation Commission', h: 'Lets Appalachian Power spend up to $122 million on a small reactor site', s: 'Approves the cost of evaluating a site.', e: 'helps', dk: 'PUR-2025-00085', src: 'Cardinal News', url: 'https://cardinalnews.org/2025/11/14/a/' };

test('a decision needs a state, a day, a body, an effect and a page that says so', () => {
  assert.deepEqual(checkDecision(va, today).bad, []);
  for (const [k, v] of [['st', 'ZZ'], ['d', '2027-01-01'], ['d', 'last week'], ['k', 'mayor'], ['h', ''], ['e', 'good'], ['url', 'http://x.org/'], ['url', 'javascript:alert(1)'], ['s', 'x'.repeat(500)]]) assert.ok(checkDecision({ ...va, [k]: v }, today).bad.length, `${k} ${v}`);
  assert.equal(checkDecision({ ...va, s: 'One <b>thing</b> \u2014 another.' }, today).value.s, 'One thing, another.');
});

test('the same decision told twice is logged once, and a later one in the same docket is another', () => {
  const again = { ...va, h: 'Approves up to $122 million for Appalachian Power small reactor site', url: 'https://www.exchangemonitor.com/x/', dk: '', d: '2025-11-13' };
  const later = { ...va, d: '2026-09-30', h: 'Lets Appalachian Power charge customers for the site work', url: 'https://cardinalnews.org/2026/10/01/b/' };
  const r = merge({}, { decisions: [va, again, later] }, today);
  assert.equal(r.next.decisions.length, 2);
  assert.equal(r.next.decisions[0].d, '2026-09-30');
  assert.equal(r.refused.length, 0);
});

test('an answer that a person has checked is not written over by Claude', () => {
  const src = [{ n: 'SB 57 (2026)', u: 'https://apps.legislature.ky.gov/record/26rs/sb57.html' }], x = { st: 'KY', q: 'early', a: 'both', s: 'Yes.', src };
  assert.deepEqual(checkAnswer(x, today).bad, []);
  assert.ok(checkAnswer({ ...x, a: 'maybe' }, today).bad.length && checkAnswer({ ...x, src: [] }, today).bad.length);
  const one = merge({}, { answers: [{ ...x, by: 'Stanford ANS' }] }, today).next, two = merge(one, { answers: [{ ...x, a: 'none' }] }, today);
  assert.equal(two.next.answers.KY.early.a, 'both');
  assert.equal(two.refused.length, 1);
  assert.equal(merge(one, { answers: [{ ...x, a: 'state', by: 'León Garcia' }] }, today).next.answers.KY.early.a, 'state');
});

const law = (id, o = {}, read = {}) => ({ id, st: id.slice(0, 2).toUpperCase(), tier: 'core', stage: 'enacted', old: true, last: { d: '2025-06-20' }, ...o, read: { e: 'helps', ...read } });
test('the record counts companions once, leaves resolutions out, and counts other laws that help', () => {
  const r = record([
    law('mo-2025-sb4', { tier: 'indirect' }), law('mo-2025-hb1', { stage: 'died' }), law('mo-2025-hr2', { res: true }),
    law('ut-2025-hb1', { twins: ['ut-2025-sb1'] }), law('ut-2025-sb1', { stage: 'died', twins: ['ut-2025-hb1'] }), law('ut-2025-hb3', { stage: 'died' }, { e: 'hurts' }), law('ut-2027-hb9', { stage: 'introduced', old: false }),
  ]);
  assert.deepEqual([r.MO.all, r.MO.other.helps], [[0, 1], ['mo-2025-sb4']]);
  assert.deepEqual([r.UT.all, r.UT.helps, r.UT.hurts, r.UT.now], [[1, 2], [1, 1], [0, 1], [0, 1]]);
});

test('an offer carries the last check of whether it is open, and two companion laws make one offer', () => {
  const o = { k: 'grant', n: 'Advanced Nuclear Construction Reimbursement Program', who: 'Advanced nuclear projects', pay: 'Half, up to $120 million' };
  const p = { st: 'TX', bill: 'tx-2025-hb14', n: o.n, is: 'closed', until: '2026-05-14', url: 'https://gov.texas.gov/x', on: today };
  assert.deepEqual(checkProgram(p, today).bad, []);
  const off = offers([law('tx-2025-hb14', {}, { o: [o] }), law('tx-2025-sb14', {}, { o: [o] })], [p]);
  assert.equal(off.TX.length, 1);
  assert.deepEqual([off.TX[0].bills.length, off.TX[0].open.is, off.TX[0].open.until], [2, 'closed', '2026-05-14']);
  assert.ok(checkProgram({ st: 'WY', n: 'Energy Matching Funds', is: 'open', url: 'https://energy.wyo.gov/x' }, today).bad.length, 'a program with no bill has to say what it pays');
  // named differently in each, and one of them read more closely than the other
  const tax = n => ({ k: 'tax', n, who: 'Fuel makers', pay: 'Sets no amount' });
  const two = offers([law('tn-2025-hb1133', { twins: ['tn-2025-sb885'] }, { o: [tax('Equipment for enriching uranium')] }), law('tn-2025-sb885', { twins: ['tn-2025-hb1133'] }, { o: [tax('Sales tax definition of processing machinery'), tax('Credits for pollution control')] })]).TN;
  assert.deepEqual(two.map(x => x.bills.length).sort(), [1, 2]);
  // an offer that has ended is gone from the state's page
  assert.equal(profiles({ bills: [law('ia-2025-hb1', {}, { o: [{ ...o, end: '2026-01-01' }] })], today }).states.IA.offers.length, 0);
});

test('the site carries the state page, its data and both spreadsheets, and links to nothing that isn\u2019t there', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { build } = await import('../engine/site.mjs');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nb-')), 'site');
  const b = { ...law('ky-2026-sb57', { num: 'SB 57', title: 'Nuclear', ses: '2026', topics: [], acts: [], links: { page: 'https://apps.legislature.ky.gov/x' } }, { h: 'Pays for permits', o: [{ k: 'grant', n: 'Site grants', who: 'Utilities', pay: '$25 million' }] }) };
  const answers = { KY: { build: { a: 'yes', s: 'No ban.', src: [{ n: 'NCSL', u: 'https://www.ncsl.org/x' }], on: today } }, CA: { build: { a: 'no', s: 'Not until there is a waste site.', src: [{ n: 'NCSL', u: 'https://www.ncsl.org/x' }], on: today } } };
  build({ out, today, data: { bills: [b], changes: [], status: {}, readings: { [b.id]: { v: 'nuclear', o: b.read.o } }, notes: { answers, decisions: [{ ...va, on: today }], programs: [] } } });
  const read = f => fs.readFileSync(path.join(out, f), 'utf8'), page = read('states/index.html'), d = JSON.parse(read('data/states.json'));
  assert.doesNotMatch(page, /%[A-Z]+%|<!--/); assert.match(page, /assets\/states\.js\?v=[0-9a-f]{8}"/); assert.match(page, /rel="icon"/);
  assert.equal(d.states.KY.offers[0].n, 'Site grants'); assert.equal(d.states.VA.decisions.length, 1); assert.equal(d.states.KY.unread, undefined);
  assert.match(read('state-offers.csv'), /Kentucky,Grant,Site grants/); assert.match(read('state-answers.csv'), /California,Can you build a new reactor\?,Not now/);
});
