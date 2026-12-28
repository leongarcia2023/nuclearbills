// A whole night on five invented Texas bills: scrape results in, texts scanned, merged, queued, read, published.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pass } from '../engine/scrape.mjs';
import { merge, addChanges, addPast, needsReading, linkTwins, carry, newest, tierOf } from '../engine/merge.mjs';
import { writeQueue } from '../engine/queue.mjs';
import { take, accept, retell } from '../engine/readings.mjs';
import { next } from '../reader/reader.mjs';
import { build, ics, csv, coverage } from '../engine/site.mjs';
import { tell } from '../engine/alerts.mjs';
import { scraped } from './helpers.mjs';

const REACTORS = 'AN ACT relating to advanced nuclear reactors. The Texas Advanced Nuclear Energy Office is created. The office shall award grants of not more than $80 million for construction of a nuclear reactor in this state. '.repeat(5);
const CAPACITY = 'AN ACT relating to electric capacity. The commission shall adopt a methodology that accredits each generator according to its contribution during the highest-risk hours. Generators capable of sustained output receive capacity payments. '.repeat(4);
const TEXT = { HB14: REACTORS, SB7: CAPACITY, SB8: 'AN ACT relating to tuition. The board shall set tuition and fees at each institution each year. '.repeat(9), HCR3: 'Resolved, that the Legislature supports nuclear energy. '.repeat(9) };

function setUp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-'));
  const w = (f, o) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), JSON.stringify(o)); };
  w('scr/sessions.json', { sessions: [{ identifier: '90R', name: '90th Legislature (2027)', start_date: '2027-01-12', end_date: '2027-05-31', classification: 'primary' }] });
  const bill = (identifier, title, o = {}) => w(`scr/2027/bill_${identifier.replace(' ', '')}.json`, scraped({ identifier, title, versions: [{ note: 'Introduced', date: '', links: [{ url: `https://leg.example/${identifier.replace(' ', '')}.html`, media_type: 'text/html' }] }], ...o }));
  bill('HB 14', 'Relating to advanced nuclear reactors.'); bill('SB 7', 'Relating to electric capacity.'); bill('SB 8', 'Relating to tuition.');
  bill('HB 20', 'Relating to fees.', { versions: [] }); bill('HCR 3', 'Urging Congress to support nuclear energy.', { classification: ['concurrent resolution'] });
  w('scr/events/event_1.json', { name: 'House State Affairs', start_date: '2027-01-20T10:00:00-06:00', location: { name: 'Room 140' }, status: 'confirmed', sources: [{ url: 'https://leg.example/hearing/1' }], agenda: [{ related_entities: [{ entity_type: 'bill', name: 'HB14' }] }] });
  return dir;
}

test('a night, from the scrape to the morning email', async () => {
  const dir = setUp(), was = process.cwd();
  process.chdir(dir);
  try {
    const today = '2027-01-15';
    const fetched = [];
    const fetcher = async u => { fetched.push(u); return TEXT[u.split('/').pop().replace('.html', '')]; };
    const go = async day => ({ ...(await pass('TX', { today: day, scraped: path.join(dir, 'scr'), fetcher, log() {} })), at: `${day}T08:00:00Z` });
    const r = await go(today);
    assert.equal(r.ok, true); assert.equal(r.total, 5); assert.equal(r.texts.read, 4);
    assert.deepEqual(r.bills.map(b => b.id).sort(), ['tx-2027-hb14', 'tx-2027-hcr3', 'tx-2027-sb7']);
    assert.deepEqual(r.bills.find(b => b.num === 'HB 14').hear, { at: '2027-01-20T10:00:00', what: 'House State Affairs', where: 'Room 140', url: 'https://leg.example/hearing/1' });
    const n = fetched.length;
    await go(today);
    assert.equal(fetched.length, n, 'a text is only downloaded once');

    // merged: the ones that name nuclear are on the page at once, the capacity bill waits for a reading
    const data = { bills: [], changes: [], status: {}, readings: {} };
    const m = merge({ states: { TX: r }, prev: data, today });
    assert.deepEqual(m.bills.map(b => b.id).sort(), ['tx-2027-hb14', 'tx-2027-hcr3']);
    assert.deepEqual(writeQueue(m.queue, Object.fromEntries(r.bills.map(b => [b.id, b])), today), { read: 2, triage: 1, waiting: 3 });

    // the reading session: screens one, reads three, and one answer comes back with a made-up quote
    let step = next('queue');
    assert.deepEqual(step.open.map(o => o.kind), ['triage']);
    assert.match(fs.readFileSync(step.open[0].batch, 'utf8'), /tx-2027-sb7/);
    fs.writeFileSync(step.open[0].answer, '```json\n{"tx-2027-sb7": 1}\n```');
    step = next('queue');
    assert.deepEqual(step.open.map(o => [o.kind, o.bills]), [['read', 3]]);
    const good = {
      'tx-2027-hb14': { id: 'tx-2027-hb14', v: 'nuclear', h: 'Creates a state office with grants for new reactors', s: 'Creates the Texas Advanced Nuclear Energy Office \u2014 it can award up to $80 million a project.', w: 'A developer could cover part of early construction cost.', e: 'helps', i: 3, t: ['funding', 'advanced'], q: 'The office shall award grants of not more than $80 million', c: 'high' },
      'tx-2027-hcr3': { id: 'tx-2027-hcr3', v: 'nuclear', h: 'Asks Congress to support nuclear energy', s: 'A resolution with no force of law that supports nuclear energy.', w: 'Symbolic.', e: 'helps', i: 1, t: ['general'], q: 'something it does not say at all', c: 'high' },
      'tx-2027-sb7': { id: 'tx-2027-sb7', v: 'affects', h: 'Pays plants for power at the riskiest hours', s: 'The commission would credit each generator for output in the highest-risk hours and pay for it.', w: 'A reactor runs through those hours, so it would be paid for capacity.', e: 'helps', i: 2, t: ['utilities'], q: 'Generators capable of sustained output receive capacity payments.', c: 'medium' },
    };
    fs.writeFileSync(step.open[0].answer, JSON.stringify(Object.values(good)));
    step = next('queue');
    assert.deepEqual(step.open.map(o => o.bills), [1], 'only the bad quote goes round again');
    assert.match(fs.readFileSync(step.open[0].batch, 'utf8'), /sent back: the quote is not in the text/);
    fs.writeFileSync(step.open[0].answer, JSON.stringify([{ ...good['tx-2027-hcr3'], q: 'Resolved, that the Legislature supports nuclear energy.' }]));
    step = next('queue');
    assert.equal(step.done, true);
    const answers = JSON.parse(fs.readFileSync('queue/readings.json', 'utf8')).readings;

    // taken in
    const queue = JSON.parse(fs.readFileSync('queue/queue.json', 'utf8')), records = JSON.parse(fs.readFileSync('queue/records.json', 'utf8'));
    const prev = { bills: m.bills, changes: [], status: m.status, readings: {} };
    const t = take(prev, answers, queue, records, today);
    assert.deepEqual([t.ok, t.bad], [3, 0]);
    const hb = t.bills.find(b => b.num === 'HB 14');
    assert.equal(hb.read.h, 'Creates a state office with grants for new reactors');
    assert.doesNotMatch(hb.read.s, /\u2014/);
    assert.equal(t.bills.find(b => b.num === 'SB 7').tier, 'indirect');
    assert.deepEqual(hb.topics, ['funding', 'advanced']);

    // the next night: nothing changed, so nothing is read again. Then the capacity bill moves and is ruled out.
    const again = await go('2027-01-16');
    const m2 = merge({ states: { TX: again }, prev: { bills: t.bills, changes: t.changes, status: m.status, readings: prev.readings }, today: '2027-01-16' });
    assert.equal(m2.queue.length, 0); assert.equal(m2.events.length, 0); assert.equal(m2.bills.length, 3);
    assert.equal(m2.bills.find(b => b.num === 'HB 14').read.i, 3);

    // the site
    const src = path.join(was, 'site');
    build({ out: '_site', data: { bills: m2.bills, changes: t.changes, status: m2.status, readings: prev.readings }, today: '2027-01-16', now: Date.parse('2027-01-16T12:00:00Z'), src });
    const pub = JSON.parse(fs.readFileSync('_site/data/bills.json', 'utf8'));
    assert.equal(pub.bills.length, 3);
    assert.equal(pub.bills.some(b => b.sig || b.src), false);
    assert.equal(pub.states.TX.is, 'on'); assert.equal(pub.states.NY.is, 'off');
    const html = fs.readFileSync('_site/index.html', 'utf8');
    assert.doesNotMatch(html, /%[A-Z]+%|<!--/); assert.match(html, /assets\/nb\.js\?v=[0-9a-f]{8}"/);
    assert.match(fs.readFileSync('_site/hearings.ics', 'utf8'), /DTSTART:20270120T100000\r\nDTEND:20270120T110000\r\nSUMMARY:TX HB 14 hearing/);
    assert.match(fs.readFileSync('_site/nuclear-bills.csv', 'utf8'), /Texas,HB 14,2027,Nuclear,Creates a state office/);

    // the alerts Worker hears about it
    const calls = [];
    const call = async (url, o) => { calls.push([url, JSON.parse(o.body)]); return { ok: true, text: async () => JSON.stringify(url.endsWith('publish') ? { ok: true, saved: 1, subscribers: 2 } : calls.length < 3 ? { next: 9, sent: 1 } : { next: null, sent: 1 }) }; };
    const sent = await tell({ worker: 'https://w.example', token: async () => 't', data: { bills: m2.bills, changes: [{ on: '2027-01-16', id: 'tx-2027-hb14' }, { on: '2027-01-02', id: 'tx-2027-hb14' }] }, today: '2027-01-16', mail: true, call });
    assert.equal(sent.sent, 2);
    assert.equal(calls[0][1].events.length, 1);
    assert.equal(calls[0][1].index['tx-2027-hb14'], 'TX HB 14');
    assert.equal(calls[2][1].cursor, 9);
  } finally { process.chdir(was); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('when a bill is read again', () => {
  const text = { th: 'a', from: 'text', nuc: 3, p: 2 };
  assert.equal(needsReading(text, '', null), true);
  assert.equal(needsReading(text, '', { th: 'a', from: 'text', nuc: 3 }), false);
  assert.equal(needsReading({ ...text, th: 'b' }, '', { th: 'a', from: 'text', nuc: 3 }), true);
  assert.equal(needsReading(text, '', { th: 'z', from: 'summary', v: 'nuclear' }), true, 'the text has arrived');
  assert.equal(needsReading({ ...text, from: 'summary' }, '', { th: 'z', from: 'text', v: 'nuclear' }), false, 'a summary never replaces a text');
});

test('answers that should not get in', () => {
  const ok = { v: 'nuclear', c: 'high', th: 'a', from: 'text', h: 'Lifts the ban on new reactors', s: 'Repeals the state law that bars new reactors.', e: 'helps', i: 3, t: ['moratorium'], q: 'The ban is repealed' };
  const item = { th: 'a', from: 'text', ex: 'Section 1. The ban is repealed. Section 2.' };
  assert.equal(accept('tx-2027-hb1', ok, item).q, 'The ban is repealed');
  assert.equal(accept('tx-2027-hb1', { ...ok, q: 'Not in there anywhere at all' }, item).q, undefined, 'a quote nobody can find is dropped');
  assert.equal(accept('../../etc', ok, item), null);
  assert.equal(accept('zz-2027-hb1', ok, item), null);
  assert.equal(accept('tx-2027-hb1', { ...ok, v: 'great' }, item), null);
  assert.equal(accept('tx-2027-hb1', { ...ok, failed: true }, item), null);
  assert.doesNotMatch(accept('tx-2027-hb1', { ...ok, s: 'Repeals it <script>alert(1)</script> now, see https://evil.example/x' }, item).s, /<|https?:/);
});

test('a state that fails keeps its bills, and one that shrinks is not trusted blindly', () => {
  const b = { id: 'ut-2027-hb1', st: 'UT', ses: '2027', num: 'HB 1', title: 'Nuclear', stage: 'introduced', tier: 'core', last: { d: '2027-01-20', a: 'x' }, acts: [], links: {} };
  const failed = { st: 'UT', at: '2027-01-25T06:00:00Z', ok: false, note: 'HTTP 500', sessions: [{ key: '2027', bills: 0 }], bills: [], queue: [], total: 0 };
  const m = merge({ states: { UT: failed }, prev: { bills: [b], changes: [], status: { UT: { last: '2027-01-24T06:00:00Z', bills: 200 } }, readings: {} }, today: '2027-01-25' });
  assert.equal(m.bills.length, 1); assert.equal(m.bills[0].gone, undefined);
  assert.equal(m.status.UT.last, '2027-01-24T06:00:00Z');
  const c = coverage(m.status, m.bills, '2027-01-29');
  assert.equal(c.UT.is, 'late');
});

test('companion bills and copies in other states find each other', () => {
  const text = i => `${'The commission shall approve the construction of an advanced nuclear reactor upon a finding of public convenience and necessity and shall allow recovery of prudently incurred costs during construction '.repeat(3)} section ${i}`;
  return import('../engine/texts.mjs').then(({ signature }) => {
    const mk = (id, st, t) => ({ id, st, ses: '2027', title: 'Advanced reactor certificates', sig: signature(t) });
    const bills = [mk('tx-2027-hb1', 'TX', text(1)), mk('tx-2027-sb1', 'TX', text(1)), mk('ut-2027-hb5', 'UT', text(2)), mk('va-2027-sb9', 'VA', 'Barbers shall be licensed by the board and shall pay an annual fee set by rule after a hearing. '.repeat(6))];
    linkTwins(bills);
    assert.deepEqual(bills[0].twins, ['tx-2027-sb1']);
    assert.ok(bills[0].like.includes('ut-2027-hb5'));
    assert.equal(bills[3].twins || bills[3].like, undefined);
  });
});

test('changes from two passes on one day become one, and take on the headline Claude wrote', () => {
  const a = [{ on: '2027-02-01', id: 'x', kind: 'new', acts: [{ d: '2027-02-01', a: 'Filed' }], stage: 'introduced' }];
  const both = addChanges(a, [{ on: '2027-02-01', id: 'x', kind: 'update', acts: [{ d: '2027-02-01', a: 'Referred' }], stage: 'introduced' }], '2027-02-01');
  assert.equal(both.length, 1); assert.equal(both[0].kind, 'new'); assert.equal(both[0].acts.length, 2);
  assert.equal(retell(both, [{ id: 'x', tier: 'core', read: { h: 'Lifts the ban', e: 'helps', i: 3 } }], '2027-02-02')[0].h, 'Lifts the ban');
});

test('spreadsheet cells cannot run as formulas', () => {
  const row = csv([{ id: 'tx-2027-hb1', st: 'TX', ses: '2027', num: 'HB 1', tier: 'core', title: '=HYPERLINK("x")', stage: 'introduced', topics: [], links: {} }]);
  assert.match(row, /'=HYPERLINK/);
  assert.match(ics([], 0), /^BEGIN:VCALENDAR\r\n/);
});

test('a download that drops is asked for again, one that is not there is not', async () => {
  const dir = setUp(), was = process.cwd();
  process.chdir(dir);
  try {
    const asked = {};
    const fetcher = async u => {
      const k = u.split('/').pop().replace('.html', ''); asked[k] = (asked[k] || 0) + 1;
      if (k === 'HB14' && asked[k] === 1) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
      if (k === 'SB7') throw new Error('HTTP 503');
      if (k === 'SB8') throw new Error('HTTP 404');
      return TEXT[k];
    };
    const r = await pass('TX', { today: '2027-01-15', scraped: path.join(dir, 'scr'), fetcher, pauseMs: 0, log() {} });
    assert.deepEqual(asked, { HB14: 2, SB7: 2, SB8: 1, HCR3: 1 });
    assert.deepEqual([r.texts.read, r.texts.failed, r.texts.left], [2, 2, 0]);
    assert.equal(r.bills.find(b => b.num === 'HB 14').src, 'text');
  } finally { process.chdir(was); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unread bills keep their place when a run leaves their state out, their state fails, or their session drops off', () => {
  const q = (id, st) => ({ id, st, th: 'x', p: 2, from: 'text' });
  const before = { items: Object.fromEntries([['oh-2027-a', 'OH'], ['tx-2027-b', 'TX'], ['va-2027-c', 'VA'], ['mi-2027-d', 'MI'], ['oh-2027-e', 'OH'], ['il-2025-sb25', 'IL'], ['il-2027-f', 'IL']].map(([id, st]) => [id, q(id, st)])) };
  const readings = { 'oh-2027-e': { v: 'no', th: 'x', from: 'text' } };        // read since
  const states = { TX: { ok: true, sessions: [{ key: '2027' }] }, MI: { ok: false, sessions: [{ key: '2027' }] },      // Texas ran and no longer lists b
    IL: { ok: true, sessions: [{ key: '2025', note: 'over' }, { key: '2027' }] } };
  assert.deepEqual(carry(before, states, [q('va-2027-c', 'VA')], readings).map(x => x.id), ['oh-2027-a', 'mi-2027-d', 'il-2025-sb25']);
  assert.deepEqual(carry(undefined, states, [], readings), []);
});

test('the queue takes living and signed bills before dead ones, and keeps what is over the limit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbq-'));
  try {
    const q = (id, p, stage, to = 'read') => ({ id, st: 'IL', p, to, stage, last: { d: '2026-01-08' } });
    const list = [q('il-2025-dead', 1, 'died'), q('il-2025-sb25', 2, 'enacted'), q('il-2025-live', 1, 'introduced'), ...Array.from({ length: 170 }, (_, i) => q(`il-2025-x${i}`, 1, 'died'))];
    writeQueue(list, { 'il-2025-sb25': { id: 'il-2025-sb25' } }, '2026-12-29', dir);
    const f = JSON.parse(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8'));
    assert.deepEqual(f.read.slice(0, 2), ['il-2025-live', 'il-2025-sb25']);
    assert.deepEqual([f.read.length, f.later, Object.keys(f.items).length], [160, 13, 173]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('in a two-year session\'s last weeks only nuclear bills and passed ones are read', () => {
  const bill = (id, stage) => ({ id, st: 'NY', ses: '2025', num: id, title: id, stage, last: { d: '2026-05-01', a: 'x' }, topics: [], links: {} });
  const q = (id, p) => ({ id, to: p === 1 ? 'read' : 'triage', p, why: '', th: id, from: 'summary', snips: [], ex: 'x' });
  const state = end => ({ st: 'NY', at: '2026-12-28T08:00:00Z', ok: true, total: 4, texts: {}, sessions: [{ key: '2025', name: '2025-2026', start: '2025-01-08', end, bills: 4 }],
    bills: [bill('ny-2025-a1', 'introduced'), bill('ny-2025-a2', 'introduced'), bill('ny-2025-a3', 'enacted'), bill('ny-2025-a4', 'passed_one')], queue: [q('ny-2025-a1', 1), q('ny-2025-a2', 3), q('ny-2025-a3', 4), q('ny-2025-a4', 4)] });
  const run = end => merge({ states: { NY: state(end) }, prev: { bills: [], changes: [], status: {}, readings: {} }, today: '2026-12-28' }).queue.map(x => x.id);
  assert.deepEqual(run('2026-12-31'), ['ny-2025-a1', 'ny-2025-a3']);
  assert.equal(run('2027-12-31').length, 4, 'with a year to go, all of them');
});

test('an older pass that finishes late does not replace a newer good one', () => {
  const early = '2026-12-28T07:53:00.000Z', later = '2026-12-28T08:42:00.000Z', yesterday = '2026-12-27T05:10:00.000Z';
  const status = { NY: { tried: later, last: later }, NJ: { tried: yesterday, last: yesterday }, PA: { tried: later }, ME: { tried: later, last: yesterday } };
  const states = { NY: { at: early, ok: false }, NJ: { at: early, ok: true }, PA: { at: early, ok: true }, ME: { at: early, ok: false }, MD: { at: early, ok: true } };
  assert.deepEqual(Object.keys(newest(states, status)), ['NJ', 'PA', 'MD']);     // PA's later pass failed, so this one counts
  assert.deepEqual(Object.keys(newest({ NY: { at: early, ok: true } }, status)), []);
});

test('two bills that only reprint the same section of law are not called the same bill', async () => {
  const { signature } = await import('../engine/texts.mjs');
  const law = Array.from({ length: 90 }, (_, i) => `(${i}) Each utility shall petition the commission for approval of rider ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abcdefghijklmnopqrstuvwxyz'[(i * 7) % 26]}x and shall recover the costs of ${['wind', 'solar', 'storage', 'grid', 'fuel'][i % 5]} project number ${i} from its customers.`).join(' ');
  const mk = (id, title, h, change, more = {}) => ({ id, st: 'VA', ses: '2027', title, intro: '2027-01-13', sig: signature(`${law} ${change}`), read: { h, q: change }, ...more });
  const uprate = 'A large customer may contract for the added output of a reactor uprate.', delay = 'Every deadline for the retirement of a fossil plant is delayed by twenty years.', money = 'Item 7. For the nuclear service center, two million dollars.';
  const bills = [
    mk('va-2027-hb1', 'Electric utilities; portfolio standard program', 'Lets large customers buy power from reactor uprates', uprate),
    mk('va-2027-sb1', 'Electric utilities; portfolio standard program', 'Lets big customers buy the power of reactor uprates', uprate),
    mk('va-2027-sb2', 'Air Pollution Control Board regulations', 'Delays fossil plant retirement by twenty years', delay),
    mk('va-2027-hb3', 'Budget Bill; making appropriations for the support of government', 'Funds the nuclear service center', money),
    mk('va-2027-hb4', 'Budget Bill; making appropriations for the support of government', 'Funds the nuclear service center', money, { intro: '2028-01-12' }),
  ];
  linkTwins(bills);
  assert.deepEqual([bills[0].twins, bills[1].twins, bills[2].twins], [['va-2027-sb1'], ['va-2027-hb1'], undefined]);
  assert.ok(bills[0].kin.includes('va-2027-sb2') && bills[2].kin.includes('va-2027-hb1'), 'but it says that they change the same law');
  assert.ok(![...(bills[3].twins || []), ...(bills[3].kin || [])].includes('va-2027-hb4'), "two years' budgets are neither");
});

test('a borrowed bill is found in another state though most of it was rewritten, the closest first', async () => {
  const { signature } = await import('../engine/texts.mjs');
  // words no other state uses, never the same five in a row
  const word = k => { let w = ''; for (k += 9000; k; k = Math.floor(k / 26)) w += String.fromCharCode(97 + (k % 26)); return w; };
  const own = (st, n) => Array.from({ length: n * 12 }, (_, i) => word({ york: 1, missouri: 2, ohio: 3, utah: 4 }[st] * 100000 + i * 7)).join(' ');
  const law = Array.from({ length: 60 }, (_, i) => `The advanced nuclear energy office shall award reimbursement grants for phase ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abcdefghijklmnopqrstuvwxyz'[(i * 11) % 26]}ing of a reactor project whose developer holds a construction permit.`).join(' ');
  const mk = (id, text) => ({ id, st: id.slice(0, 2).toUpperCase(), ses: '2027', sig: signature(text) });
  const bills = [mk('tx-2027-hb14', law), mk('ny-2027-a1', `${law} ${own('york', 30)}`), mk('mo-2027-hb7', `${law} ${own('missouri', 5)}`), mk('oh-2027-hb9', `${own('ohio', 200)} "Construction permit" means a permit issued by the regulatory commission that authorizes construction of a nuclear facility.`), mk('ut-2027-sb3', `${own('utah', 200)} "Construction permit" means a permit issued by the regulatory commission that authorizes construction of a nuclear facility.`)];
  linkTwins(bills);
  assert.deepEqual(bills[0].like, ['mo-2027-hb7', 'ny-2027-a1']);
  assert.ok(bills[1].like.includes('tx-2027-hb14'));
  assert.deepEqual([bills[3].like, bills[4].like], [undefined, undefined], 'one stock definition in common is not a copy');
});

test('a law Claude couldn\'t judge gets a second reading, and is never just dropped', () => {
  const unsure = { v: 'unsure', c: 'low', from: 'text', th: 'a', nuc: 1, h: 'Revises rules for large power buyers', s: 'It is unclear whether nuclear counts.', e: 'neutral', i: 1 };
  const item = { th: 'a', from: 'text', nuc: 1, p: 3, to: 'triage', stage: 'enacted' };
  assert.equal(needsReading(item, '', unsure), false, 'not before its passages are cut anew');
  assert.equal(needsReading({ ...item, again: 'second' }, '', unsure), true);
  assert.equal(needsReading({ ...item, again: 'second', stage: 'introduced' }, '', unsure), false, 'only once it has passed');
  assert.equal(needsReading({ ...item, again: 'second' }, '', { ...unsure, second: true }), false, 'and only once');
  assert.equal(needsReading({ ...item, again: 'redo' }, '', { ...unsure, v: 'no', redo: true }), true);
  assert.equal(needsReading({ ...item, again: 'redo' }, '', { ...unsure, v: 'no' }), false, 'the new answer is in');
  assert.deepEqual([tierOf(item, unsure), tierOf(item, { ...unsure, second: true }), tierOf({ ...item, stage: 'died' }, { ...unsure, second: true })], [null, 'indirect', null]);
  assert.deepEqual([tierOf({ ...item, p: 1 }, unsure), tierOf({ ...item, p: 1, stage: 'died' }, unsure)], ['core', null], 'a law whose title names nuclear stays up meanwhile');

  // in the queue it goes straight to a reader, and what the page says of a bill stays until the new answer is in
  const bill = { id: 'va-2026-hb369', st: 'VA', ses: '2026', num: 'HB 369', title: 'Electric utilities', stage: 'enacted', ls: true, intro: '2026-01-12', last: { d: '2026-03-31', a: 'Signed' }, acts: [], topics: [], links: {} };
  const old = { ...unsure, v: 'affects', c: 'medium', i: 2, redo: true };
  const m = addPast({ states: { VA: { sessions: [], bills: [bill], queue: [{ id: bill.id, ...item, again: 'redo', ex: 'x', why: 'y' }] } }, prev: { bills: [], status: {}, readings: { [bill.id]: old } }, today: '2026-12-28' });
  assert.deepEqual([m.queue.map(q => [q.to, q.stage, q.st]), m.bills.map(b => b.read.h)], [[['read', 'enacted', 'VA']], ['Revises rules for large power buyers']]);
});

test('second readings go to the stronger model with their own instructions, and are marked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb2-'));
  try {
    const mk = (id, o = {}) => ({ id, st: 'VA', num: 'HB 1', title: 'Electric utilities', stage: 'enacted', to: 'read', p: 3, why: 'its text mentions nuclear', th: id, from: 'text', nuc: 1, snips: [], ex: 'Plants that increase their maximum thermal power output qualify.', ...o });
    const items = { 'va-2026-hb1': mk('va-2026-hb1'), 'va-2026-hb2': mk('va-2026-hb2', { again: 'second' }), 'va-2026-hb3': mk('va-2026-hb3', { again: 'redo' }) };
    fs.writeFileSync(path.join(dir, 'queue.json'), JSON.stringify({ date: '2026-12-28', read: Object.keys(items), triage: [], items }));
    const step = next(dir);
    assert.deepEqual(step.open.map(o => [o.kind, o.bills]), [['read', 2], ['second', 1]]);
    const text = f => fs.readFileSync(step.open.find(o => o.kind === f).batch, 'utf8');
    assert.match(text('second'), /This is a second look/); assert.match(text('second'), /Write a JSON array/); assert.doesNotMatch(text('read'), /second look/);
    const say = id => ({ id, v: 'affects', h: 'Lets large buyers count uprated plants', s: 'Large customers may contract with plants that raise their output.', w: 'An uprate could find a buyer.', e: 'helps', i: 3, t: ['loads'], q: 'increase their maximum thermal power output', c: 'high' });
    for (const o of step.open) fs.writeFileSync(o.answer, JSON.stringify(o.kind === 'second' ? [say('va-2026-hb2')] : [say('va-2026-hb1'), say('va-2026-hb3')]));
    const { done, readings } = next(dir);
    assert.deepEqual([done, readings['va-2026-hb1'].second, readings['va-2026-hb2'].second], [true, undefined, true]);
    assert.equal(accept('va-2026-hb2', readings['va-2026-hb2'], items['va-2026-hb2']).second, true, 'and still is once it has been taken in');
    assert.equal(accept('va-2026-hb3', readings['va-2026-hb3'], items['va-2026-hb3']).redo, undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
