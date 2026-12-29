// What an amendment changed, and what a law offers: from the text to the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { amendment, versions } from '../engine/texts.mjs';
import { needsReading } from '../engine/merge.mjs';
import { accept, retell, take } from '../engine/readings.mjs';
import { checkReading, inWords, next, strays } from '../reader/reader.mjs';

const law = [
  'HOUSE BILL 12. As introduced by Smith and Jones. Be it enacted by the legislature:', 'Section 1. The commission may approve the construction of a small modular reactor of up to 300 megawatts.',
  'Section 2. A utility may recover the costs of a new nuclear plant from its customers during construction.',
  'Section 3. The energy office may make grants of not more than $25,000,000 for each project from the reactor site fund.',
  ...Array.from({ length: 30 }, (_, i) => `Section ${i + 4}. The board of district ${'abcdefghijklmnopqrstuvwxyzABCD'[i]}x shall keep minutes of every meeting and publish them on its website within the time set by rule.`),
].join('\n');
// the Senate's: another title page, section 2 dropped and the rest renumbered, one amount and one "may" changed, lines broken anew
const amended = law.replace('As introduced by Smith and Jones.', 'As amended by the Senate, page 1 of 9.').replace('Section 2. A utility may recover the costs of a new nuclear plant from its customers during construction.\n', '')
  .replace(/Section (\d+)\./g, (m, n) => `Section ${n > 2 ? n - 1 : n}.`).replace('$25,000,000', '$50,000,000').replace('commission may approve', 'commission shall approve').replaceAll('keep minutes of every', 'keep\n   minutes  of every');

test('an amendment shows what was reworded, added or dropped, and nothing that only looks different', () => {
  const { list } = amendment(law, amended);
  assert.equal(list.length, 3, JSON.stringify(list));
  assert.ok(list.some(x => /commission may approve/.test(x.was) && /commission shall approve/.test(x.now)), 'one word can be the whole change');
  assert.ok(list.some(x => /\$25,000,000/.test(x.was) && /\$50,000,000/.test(x.now)));
  assert.ok(list.some(x => /recover the costs of a new nuclear plant/.test(x.was) && !x.now));
  assert.deepEqual(amendment(law, law.replaceAll('\n', ' ').replace('Smith and Jones', 'Lee')).list, []);
  const jersey = 'The People of the State of New Jersey. Be it enacted by the Senate: 1. The board shall study the use of small modular A4769 MYHRE, RUMPF reactors at former coal plants in this State.';
  assert.deepEqual(amendment(jersey, jersey.replace('A4769 MYHRE, RUMPF ', '').replace('The board shall', 'The board A4769 MYHRE, RUMPF shall')).list, [], 'a page header that moved');
});

test('a new version is compared with the one Claude last read, even if one in between was never read', () => {
  const read = { v: 'nuclear', th: 'a' }, one = { from: 'text', ex: law, len: law.length, th: 'a' };
  const two = { ...one, ...versions(one, 'b', amended, read), ex: amended, th: 'b' };
  assert.equal(two.diff.list.length, 3);
  const third = versions(two, 'c', law.replace('300 megawatts', '500 megawatts'), read);       // Claude never got to b
  assert.equal(third.diff.list.length, 1); assert.match(third.diff.list[0].now, /500 megawatts/);
  assert.equal(versions({ from: 'text', ex: 'only part of it', len: 90000, th: 'a' }, 'b', amended, read).diff, undefined, 'nothing to compare with');
  assert.equal(versions(one, 'b', amended, { v: 'no', th: 'a' }).diff, undefined, 'and no need, for one that was ruled out');
  assert.deepEqual(versions({ ...two, th: 'b' }, 'b', amended, read).diff, two.diff, 'fetched twice, it is still there');
});

test('an amendment is always read, though most of the words are the same', () => {
  const reading = { v: 'nuclear', th: 'a', from: 'text', nuc: 3, sig: 'x' }, item = { th: 'b', from: 'text', nuc: 3, len: 500, p: 1 }, diff = { list: [{ now: 'x' }] };
  assert.equal(needsReading({ ...item, diff }, 'x', reading), true);
  assert.equal(needsReading({ ...item, th: 'a', diff }, 'x', reading), false, 'but once');
});

test('Claude is shown both versions, and what it says of the change reaches the page and the email', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-'));
  const item = { id: 'tx-2027-hb12', st: 'TX', num: 'HB 12', title: 'Reactors', stage: 'introduced', to: 'read', p: 1, why: 'x', th: 'b', from: 'text', v: 'Senate Substitute', nuc: 3, len: amended.length, ex: amended, diff: amendment(law, amended), was: { h: 'Lets utilities charge for new reactors', s: 'It allows recovery during construction.' } };
  try {
    fs.writeFileSync(path.join(dir, 'queue.json'), JSON.stringify({ date: '2027-02-01', read: [item.id], triage: [], items: { [item.id]: item } }));
    const [b] = next(dir).open, text = fs.readFileSync(b.batch, 'utf8');
    assert.match(text, /An earlier version was read before.*Lets utilities charge/); assert.match(text, /Reworded, from: .*\$25,000,000.*\n +to: .*\$50,000,000/); assert.match(text, /Gone: .*recover the costs/);
    const said = { id: item.id, v: 'nuclear', h: 'Doubles grants for reactor sites', s: 'Raises the grant limit to $50 million a project.', w: 'More money.', e: 'helps', i: 2, t: ['funding'], q: '', c: 'high', ch: 'Drops cost recovery during construction and doubles the grant limit to $50 million' };
    fs.writeFileSync(b.answer, JSON.stringify([said]));
    const { readings } = next(dir), prev = { bills: [{ ...item, ses: '2027', tier: 'core', acts: [], links: {}, last: { d: '2027-01-30', a: 'x' } }], changes: [{ on: '2027-02-01', id: item.id, kind: 'update', text: 'Senate Substitute' }], readings: { [item.id]: { v: 'nuclear', th: 'a', chs: [{ on: '2027-01-20', v: 'House Substitute', s: 'Adds fusion.' }] } }, status: {} };
    const r = take(prev, readings, { items: { [item.id]: item } }, {}, '2027-02-01'), page = r.bills[0].read;
    assert.deepEqual(page.chs.map(c => c.s), [said.ch, 'Adds fusion.']);
    assert.equal(r.changes[0].text, `Senate Substitute. ${said.ch}`);
    assert.equal(retell(r.changes, r.bills, '2027-02-01')[0].text, r.changes[0].text, 'told once');
    assert.match(checkReading({ ...said, ch: '' }, item).reading.ch, /^Nothing that matters/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('what a law offers is kept if its amounts are in the text, and only for a law', () => {
  const text = 'The authority may award an eligible applicant up to one-third (1/3) of the actual costs, not to exceed twenty-five million dollars ($25,000,000) per project. The owner shall pay two thousand two hundred dollars for each megawatt. The credit is twenty percent of the investment.';
  const item = { th: 'a', from: 'text', stage: 'enacted', ex: text, nuc: 1 }, say = { v: 'nuclear', h: 'Pays a third of permit costs', s: 'It pays a third of the cost of a permit.', e: 'helps', i: 3, t: ['funding'], q: '', c: 'high' };
  const good = { k: 'grant', n: 'Site program', who: 'Utilities', pay: 'A third of costs, up to $25 million a project', back: 'A fee of $2,200 per megawatt', by: 'Energy authority', end: '2030-06-30' };
  const r = checkReading({ ...say, o: [good, { k: 'tax', n: 'Credit', who: 'Makers', pay: '20% of the investment' }, { k: 'gift', n: 'Not a kind', pay: 'whatever' }] }, item);
  assert.deepEqual(r.reading.o, [good, { k: 'tax', n: 'Credit', who: 'Makers', pay: '20% of the investment' }]); assert.equal(r.quoteError, '');
  const wrong = checkReading({ ...say, o: [{ ...good, pay: 'Up to $2 million a project' }] }, item);
  assert.match(wrong.quoteError, /\$2 million in "o" is not in the text/); assert.deepEqual(wrong.reading.o, []);
  assert.equal(checkReading({ ...say, o: [good] }, { ...item, stage: 'introduced' }).reading.o, undefined);
  assert.deepEqual(accept('ky-2026-sb57', r.reading, { ...item, id: 'ky-2026-sb57' }).o, r.reading.o, 'and it survives the second check');
  assert.deepEqual([inWords(2200), inWords(120000000)], ['two thousand two hundred', 'one hundred twenty million']);
  assert.deepEqual(strays('$5 million and 20%', 'up to $25,000,000 or $15 million, at 120%'), ['$5 million', '20%']);
});

test('in a long bill about nuclear, a changed deadline counts even where the sentence never says nuclear', () => {
  const filler = Array.from({ length: 700 }, (_, i) => `(${i}) The board shall keep a record of item number ${i} and publish it for the county of district ${i} each spring.`).join('\n');
  const one = `Be it enacted by the Legislature:\n${filler}\nThe office shall make a determination on an application within 60 days of submission.\n`;
  const two = one.replace('60 days', '180 days');
  assert.ok(one.length > 60000);
  assert.equal(amendment(one, two, { wide: true }).list.length, 1);
  assert.equal(amendment(one, two, { wide: false }).list.length, 0);
});

test('a law read again stays on the page when the passage it rests on was left out this time', () => {
  const rec = { id: 'va-2026-hb30', st: 'VA', num: 'HB 30', title: 'Budget Bill', stage: 'enacted', ses: '2026', tier: 'indirect', acts: [], links: {}, last: { d: '2026-05-01', a: 'Chaptered' } };
  const tax = 'an electricity consumption tax at the rate of $0.011 per kilowatt hour', was = { v: 'affects', th: 'a', from: 'text', c: 'medium', h: 'Taxes data center electricity', s: 'It taxes the electricity data centers use.', e: 'hurts', i: 2, t: ['loads'], q: tax, redo: true, at: '2026-12-28' };
  const again = ex => take({ bills: [{ ...rec, read: { h: was.h, e: 'hurts' } }], changes: [], readings: { [rec.id]: { ...was } } }, { [rec.id]: { v: 'no', c: 'medium', th: 'a', from: 'text', nuc: 5 } }, { items: { [rec.id]: { ...rec, th: 'a', from: 'text', nuc: 5, ex } } }, {}, '2026-12-29');
  const kept = again('Item 5. Nuclear engineering technology, $500,000.');
  assert.equal(kept.bills[0]?.read.h, was.h); assert.equal(kept.ok, 1);
  assert.equal(again(`Upon every operator is levied ${tax}, from July 1.`).bills.length, 0, 'shown it and still a no, the bill goes');
});
