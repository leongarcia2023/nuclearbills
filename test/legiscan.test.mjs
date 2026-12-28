import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { merge } from '../engine/merge.mjs';
import { viaLegiscan, borrowTexts, LEGISCAN, LENDS, SPARE } from '../engine/legiscan.mjs';
import { complete } from '../engine/scrape.mjs';
import { diff } from '../engine/bills.mjs';

const TEXT = `<html><body><p>AN ACT to amend the public authorities law, in relation to advanced nuclear reactors.</p><p>The power authority may own and operate a nuclear reactor of up to 1,000 megawatts and may contract for nuclear fuel.</p>${'<p>The authority shall report each year to the governor on its progress.</p>'.repeat(5)}</body></html>`;

function fake(over = {}) {
  const calls = [];
  const bills = { 1: ['S00101', 'Relates to advanced nuclear reactors at the power authority', 'h1'], 2: ['A00202', 'Relates to certain tax exemptions', 'h2'], 3: ['A00303', 'Relates to utility integrated resource planning', 'h3'], 4: ['S00404', 'Relates to licensing barbers', 'h4'], ...over };
  const get = async url => {
    const q = Object.fromEntries(new URL(url).searchParams); calls.push(q);
    const ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) });
    if (q.op === 'getSessionList') return ok({ sessions: [{ session_id: 2200, state_id: 32, year_start: 2027, year_end: 2028, prefile: 1, sine_die: 0, prior: 0, special: 0, session_tag: 'Regular Session', session_title: '2027-2028 General Assembly' }, { session_id: 1, year_start: 2023, year_end: 2024, prior: 1, special: 0 }] });
    if (q.op === 'getMasterList') return ok({ masterlist: { session: { session_id: 2200 }, ...Object.fromEntries(Object.entries(bills).map(([id, [number, title, change_hash]], i) => [i, { bill_id: Number(id), number, change_hash, url: `https://legiscan.com/NY/bill/${number}/2027`, status: 1, last_action_date: '2026-12-20', last_action: 'PREFILED', title, description: title }])) } });
    if (q.op === 'getSearchRaw') return ok({ searchresult: { summary: { count: 1 }, results: /nuclear/.test(q.query) ? [{ relevance: 90, bill_id: 2, change_hash: 'h2' }] : [] } });
    if (q.op === 'getBill') { const [number, title, change_hash] = bills[q.id]; return ok({ bill: { bill_id: Number(q.id), change_hash, bill_number: number, title, description: title, status: 1, state_link: `https://www.nysenate.gov/${number}`, history: [{ date: '2026-12-20', action: 'PREFILED', chamber: 'S' }], sponsors: [{ name: 'Kevin Parker' }], committee: { name: 'Energy' }, calendar: [{ type: 'Hearing', date: '2027-01-20', time: '10:00', location: 'Room 124', description: 'Senate Energy' }], texts: [{ doc_id: 500 + Number(q.id), date: '2026-12-20', type: 'Introduced', mime: 'text/html', state_link: `https://www.nysenate.gov/${number}/text` }] } }); }
    if (q.op === 'getBillText') return ok({ text: { doc_id: Number(q.id), mime: 'text/html', doc: Buffer.from(TEXT).toString('base64') } });
    return { status: 200, json: async () => ({ status: 'ERROR', alert: { message: 'Unknown op' } }) };
  };
  return { get, calls };
}

test('a state by way of LegiScan, and the second night costs almost nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbl-'));
  const go = (f, day, readings = {}) => viaLegiscan('NY', { key: 'k', today: day, get: f.get, gapMs: 0, cacheDir: dir, readings, log() {} });
  try {
    const f = fake();
    const r = await go(f, '2026-12-28');
    assert.equal(r.ok, true); assert.equal(r.total, 4);
    assert.deepEqual(r.sessions.map(s => [s.key, s.name, s.start]), [['2027', '2027-2028 General Assembly', '2027-01-06']]);
    assert.deepEqual(r.queue.map(q => [q.id, q.to, q.p, q.from]), [['ny-2027-s101', 'read', 1, 'text'], ['ny-2027-a202', 'read', 2, 'text'], ['ny-2027-a303', 'triage', 4, 'summary']]);
    const b = r.bills[0];
    assert.deepEqual([b.stage, b.sponsors, b.committee, b.links.page, b.hear.at], ['prefiled', ['Kevin Parker'], 'Energy', 'https://www.nysenate.gov/S00101', '2027-01-20T10:00:00']);
    assert.ok(b.sig.length > 20);
    assert.equal(r.queries, 8, 'sessions, list, 2 searches, 2 bills, 2 texts');

    const again = await go(fake(), '2026-12-29');
    assert.equal(again.queries, 4); assert.equal(again.queue[0].from, 'text');

    // Claude said the planning bill matters, so its text is fetched now. The nuclear bill moved, but its text didn't change.
    const f3 = fake({ 1: ['S00101', 'Relates to advanced nuclear reactors at the power authority', 'h1b'] });
    const third = await go(f3, '2026-12-30', { 'ny-2027-a303': { v: 'affects' } });
    assert.equal(third.queue.find(q => q.id === 'ny-2027-a303').from, 'text');
    assert.equal(f3.calls.filter(c => c.op === 'getBill').length, 2);
    assert.equal(f3.calls.filter(c => c.op === 'getBillText').length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the monthly allowance holds', () => {
  const night = Object.values(LEGISCAN).reduce((t, s) => t + s.nightly, 0) + Object.values(LENDS).reduce((t, n) => t + n, 0);
  assert.ok(night * 31 + 3 * SPARE * 31 < 10000, `${night} a night, and room for three states whose sites are down`);
});

test('a session that adjourned months ago is left out, and the next one is announced', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbl-'));
  const get = async url => {
    const q = Object.fromEntries(new URL(url).searchParams), ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) });
    if (q.op === 'getSessionList') return ok({ sessions: [{ session_id: 9, year_start: 2026, year_end: 2026, sine_die: 1, prior: 0, special: 0, session_title: '2026 Regular Session' }] });
    if (q.op === 'getMasterList') return ok({ masterlist: { session: {}, 0: { bill_id: 1, number: 'HB1007', change_hash: 'x', title: 'Small modular nuclear reactors', status: 4, last_action: 'Signed', last_action_date: '2026-03-12' } } });
    throw new Error(`no need to ask for ${q.op}`);
  };
  try {
    const r = await viaLegiscan('IN', { key: 'k', today: '2026-12-28', get, gapMs: 0, cacheDir: dir, readings: {}, log() {} });
    assert.deepEqual([r.ok, r.total, r.bills.length], [true, 0, 0]);
    assert.deepEqual(r.sessions.map(s => [s.key, s.note, s.start]), [['2026', 'over', '2026-01-01'], ['2027', 'not open yet', '2027-01-11']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('texts are borrowed for the bills that matter, once', async () => {
  const text = `<p>${'The Commission shall count electricity from a nuclear reactor toward the standard. '.repeat(8)}</p>`;
  const make = hash => { const ops = []; return { ops, get: async url => {
    const q = Object.fromEntries(new URL(url).searchParams), ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) }); ops.push(`${q.op} ${q.id || q.state}`);
    if (q.op === 'getSessionList') return ok({ sessions: [{ session_id: 27, year_start: 2027, special: 0 }, { session_id: 26, year_start: 2026, special: 0 }, { session_id: 25, year_start: 2025, special: 0 }] });
    if (q.op === 'getMasterList') return ok({ masterlist: q.id === '27' ? { 0: { bill_id: 1, number: 'SB856', change_hash: hash }, 1: { bill_id: 2, number: 'HB9', change_hash: 'b' }, 2: { bill_id: 3, number: 'HB10', change_hash: 'c' } } : { 0: { bill_id: 4, number: 'HB503', change_hash: 'd' } } });
    if (q.op === 'getSearchRaw') return ok({ searchresult: { results: q.id === '27' ? [{ bill_id: 3 }] : [] } });
    if (q.op === 'getBill') return ok({ bill: { texts: [{ doc_id: 100 + Number(q.id), date: '2027-01-02', type: 'Introduced' }] } });
    return ok({ text: { mime: 'text/html', doc: Buffer.from(text).toString('base64') } });
  } }; };
  const records = ['sb856', 'hb9', 'hb10', 'hb503'].map(x => ({ id: `va-2027-${x}`, ses: '2027', num: x })), cache = {}, got = [];
  const go = f => borrowTexts('VA', records, { key: 'k', cache, today: '2027-01-05', get: f.get, gapMs: 0, log() {}, wanted: r => ['sb856', 'hb503'].includes(r.num), take: (r, t, note) => got.push([r.num, /nuclear reactor/.test(t), note]) });
  const first = make('a'), out = await go(first);
  assert.deepEqual(got.map(g => g[0]).sort(), ['hb10', 'hb503', 'sb856'], 'two by their summary, one because its text says nuclear, none for the rest');
  assert.deepEqual([out.read, got[0][1], got[0][2]], [3, true, 'Introduced']);
  const second = make('a'); await go(second);
  assert.equal(second.ops.filter(o => /getBill/.test(o)).length, 0, 'nothing changed, nothing fetched');
  const third = make('a2'); await go(third);
  assert.deepEqual([third.ops.filter(o => /getBill /.test(o)).length, got.length], [1, 3], 'it moved, but the text is the same document');
});

test('a state whose site is down for the night, with Florida\'s numbers and the text it already has', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbl-'));
  fs.writeFileSync(path.join(dir, 'FL.json'), JSON.stringify({ hits: { 'fl-2027-hb11': { nuc: 4, snips: ['nuclear plant'], ex: 'the text from last night', th: 't1', sig: '', len: 900, from: 'text', v: 'Filed' } } }));
  const get = async url => {
    const q = Object.fromEntries(new URL(url).searchParams), ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) });
    if (q.op === 'getSessionList') return ok({ sessions: [{ session_id: 5, year_start: 2027, year_end: 2027, sine_die: 0, prior: 0, special: 0, session_title: '2027 Regular Session' }] });
    if (q.op === 'getMasterList') return ok({ masterlist: { session: {}, 0: { bill_id: 1, number: 'H0011', change_hash: 'x', title: 'Public Service Commission', status: 1, last_action: 'Filed', last_action_date: '2026-12-04' } } });
    if (q.op === 'getSearchRaw') return ok({ searchresult: { results: [{ bill_id: 1 }] } });
    return { status: 200, json: async () => ({ status: 'ERROR', alert: { message: 'busy' } }) };
  };
  try {
    const r = await viaLegiscan('FL', { key: 'k', own: { nightly: SPARE, start: '2027-03-02', end: '2027-04-30' }, today: '2026-12-28', get, gapMs: 0, cacheDir: dir, readings: {}, log() {} });
    assert.deepEqual(r.bills.map(b => [b.id, b.num, b.stage]), [['fl-2027-hb11', 'HB 11', 'prefiled']]);
    assert.deepEqual([r.queue[0].from, r.queue[0].ex], ['text', 'the text from last night']);
    const got = [];
    await borrowTexts('FL', [{ id: 'fl-2027-hjr11', ses: '2027', num: 'HJR 11' }], { key: 'k', cache: {}, today: '2026-12-28', gapMs: 0, log() {}, wanted: () => true, take: b => got.push(b.num), get: async url => (/op=getBill&/.test(url) ? { status: 200, json: async () => ({ status: 'OK', bill: { texts: [{ doc_id: 3, date: '', type: 'Filed' }] } }) } : /op=getBillText/.test(url) ? { status: 200, json: async () => ({ status: 'OK', text: { mime: 'text/html', doc: Buffer.from('<p>' + 'A nuclear plant. '.repeat(30) + '</p>').toString('base64') } }) } : get(url)) });
    assert.deepEqual(got, ['HJR 11']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a night LegiScan stood in doesn\'t make other bills look withdrawn', () => {
  const old = { id: 'mt-2027-lc8', st: 'MT', ses: '2027', num: 'LC 8', title: 'Nuclear', stage: 'prefiled', tier: 'core', last: { d: '2026-12-20', a: 'Drafted' }, topics: [], links: {} };
  const r = { st: 'MT', at: '2026-12-29T08:00:00Z', ok: true, total: 360, texts: {}, sessions: [{ key: '2027', name: '2027', start: '2027-01-04', end: '2027-05-01', bills: 360 }], bills: [], queue: [] };
  const go = x => merge({ states: { MT: x }, prev: { bills: [old], changes: [], status: {}, readings: {} }, today: '2026-12-29' }).bills.find(b => b.id === old.id);
  assert.equal(go({ ...r, standIn: true }).gone, undefined);
  assert.equal(go(r).gone, '2026-12-29');
});

test('what a state\'s site leaves undone comes from LegiScan: the rest of a long list, and a session that is over', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbl-')), ops = [];
  const lists = { 25: { 0: { bill_id: 1, number: 'HB1', change_hash: 'a', title: 'Barbers', status: 4, last_action: 'Signed', last_action_date: '2026-07-01' }, 1: { bill_id: 2, number: 'SB25', change_hash: 'b', title: 'SWIMMING FACILITY COLD SPA', description: `${'Requires electric cooperatives to plan their resources. '.repeat(40)} Ends the limit on new nuclear reactors.`, status: 4, last_action: 'Public Act 104-0458', last_action_date: '2026-01-08' }, 2: { bill_id: 3, number: 'SB26', change_hash: 'c', title: 'Nuclear moratorium', status: 1, last_action: 'Referred to Rules', last_action_date: '2026-03-01' }, 3: { bill_id: 4, number: 'SB27', change_hash: 'd', title: 'Nuclear plant siting', status: 3, last_action: 'Sent to the Governor', last_action_date: '2026-12-20' } },
    27: { 0: { bill_id: 5, number: 'HB1', change_hash: 'e', title: 'Nuclear energy office', status: 1, last_action: 'Filed', last_action_date: '2027-01-05' }, 1: { bill_id: 6, number: 'HB2', change_hash: 'f', title: 'Nuclear fuel', status: 1, last_action: 'Filed', last_action_date: '2027-01-05' } } };
  const get = async url => {
    const q = Object.fromEntries(new URL(url).searchParams), ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) }); ops.push(q.op);
    if (q.op === 'getSessionList') return ok({ sessions: [{ session_id: 27, year_start: 2027, year_end: 2028, special: 0 }, { session_id: 25, year_start: 2025, year_end: 2026, sine_die: 0, special: 0 }] });
    if (q.op === 'getMasterList') return ok({ masterlist: { session: {}, ...lists[q.id] } });
    if (q.op === 'getSearchRaw') return ok({ searchresult: { results: [] } });
    return { status: 200, json: async () => ({ status: 'ERROR', alert: { message: 'busy' } }) };
  };
  const how = { key: 'k', today: '2027-01-06', get, gapMs: 0, cacheDir: dir, readings: {}, status: {}, log() {} };
  const s27 = { key: '2027', ident: '137', name: '137th', start: '2027-01-04', end: '2028-12-31', bills: 1, ok: true }, s25 = { key: '2025', ident: '136', name: '136th', start: '2025-01-06', end: '2026-12-31', bills: 0, ok: true, left: true, note: 'over' };
  const site = x => ({ st: 'OH', at: 'x', ok: true, note: '', sessions: [s25, s27], ids: ['oh-2027-hb1'], total: 1, bills: [{ id: 'oh-2027-hb1', ses: '2027' }], queue: [{ id: 'oh-2027-hb1' }], texts: { read: 1, failed: 0, left: 0 }, ...x });
  try {
    const r = await complete('OH', site(), how);
    assert.deepEqual([r.ok, r.total, r.filled, r.note], [true, 5, ['2025'], '']);
    assert.deepEqual(r.bills.map(b => `${b.id} ${b.stage || ''}`), ['oh-2027-hb1 ', 'oh-2025-sb27 passed_both', 'oh-2025-sb25 enacted', 'oh-2025-sb26 died']);
    assert.equal(r.queue.find(q => q.id === 'oh-2025-sb25').p, 1, 'nuclear far down a long summary still counts');
    assert.deepEqual(r.sessions.map(s => [s.key, s.bills, s.note]), [['2025', 4, undefined], ['2027', 1, undefined]]);
    assert.equal(ops.filter(o => o === 'getMasterList').length, 1, 'the new session came from the site');

    const cut = await complete('OH', site({ ok: false, note: '137: stopped after 150 minutes', sessions: [{ ...s27, ok: false, note: 'stopped after 150 minutes' }] }), how);
    assert.deepEqual([cut.ok, cut.total, cut.bills.map(b => b.id), cut.note], [true, 2, ['oh-2027-hb1', 'oh-2027-hb2'], 'LegiScan filled in 1: 137: stopped after 150 minutes']);
    const down = await complete('OH', { ...site(), ok: false, note: 'timed out', total: 0, ids: [], bills: [], queue: [], sessions: [{ ...s27, bills: 0, ok: false, note: 'timed out' }] }, how);
    assert.deepEqual([down.ok, down.standIn, down.total, down.note], [true, true, 6, 'LegiScan stood in: timed out']);
    ops.length = 0; const fine = site({ sessions: [s27] });
    assert.equal(await complete('OH', fine, how), fine); assert.equal(ops.length, 0, 'a good night asks for nothing');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a stand-in\'s thinner record doesn\'t replace the site\'s, and the same action in other words isn\'t news', () => {
  const b = { id: 'hi-2027-sb5', st: 'HI', ses: '2027', num: 'SB 5', title: 'Nuclear study', stage: 'introduced', tier: 'core', seen: '2027-01-20', intro: '2027-01-21', sponsors: ['Lee'], last: { d: '2027-01-25', a: 'Referred to EIG.' }, acts: [{ d: '2027-01-25', a: 'Referred to EIG.' }, { d: '2027-01-21', a: 'Introduced.' }], topics: [], links: { page: 'https://capitol.hawaii.gov/x' } };
  const ls = (d, a, stage) => ({ ...b, ls: true, sponsors: [], intro: '', stage, last: { d, a }, acts: [{ d, a }], links: { page: 'https://legiscan.com/x' } });
  const night = (prev, bill, today, x = {}) => { const m = merge({ states: { HI: { at: today, ok: true, total: 9, texts: {}, sessions: [{ key: '2027', start: '2027-01-20', end: '2027-05-07' }], bills: [bill], queue: [{ id: b.id, p: 1, th: 't', from: 'summary' }], ...x } }, prev: { bills: [prev], changes: [], status: { HI: { last: '2027-01-20' } }, readings: {} }, today }); return { now: m.bills[0], news: m.events }; };
  const same = night(b, ls('2027-01-25', 'Referred to Energy and Intergovernmental Affairs', 'introduced'), '2027-01-26', { standIn: true });
  assert.deepEqual([same.news.length, same.now.sponsors, same.now.links.page, same.now.acts.length], [0, ['Lee'], b.links.page, 2]);
  const moved = night(b, ls('2027-01-28', 'Passed third reading', 'passed_one'), '2027-01-29', { standIn: true });
  assert.deepEqual([moved.news.length, moved.news[0].was, moved.now.stage, moved.now.last.a, moved.now.intro], [1, 'introduced', 'passed_one', 'Passed third reading', '2027-01-21']);
  const back = night(moved.now, { ...b, stage: 'passed_one', last: { d: '2027-01-28', a: 'Report adopted; Passed Third Reading.' }, acts: [{ d: '2027-01-28', a: 'Report adopted; Passed Third Reading.' }, ...b.acts] }, '2027-01-30');
  assert.deepEqual([back.news.length, back.now.acts[0].a], [0, 'Report adopted; Passed Third Reading.']);
  assert.deepEqual(diff([{ ...b, stage: 'died' }], [b], '2027-01-30'), [], 'out of died is a correction');
  // California's last session, seen for the first time after it ended
  const old = (stage, d) => ({ ...b, id: `ca-2025-${stage}`, ls: true, intro: '', seen: '2027-01-30', stage, last: { d, a: 'x' }, acts: [{ d, a: 'x' }] });
  assert.deepEqual(diff([b], [b, old('enacted', '2027-01-25'), old('died', '2026-08-31'), old('introduced', '2026-02-01'), old('prefiled', '2027-01-28')], '2027-01-30').map(e => [e.id, e.kind]), [['ca-2025-prefiled', 'new']]);
  // its full record arrives a night later, with that day's other actions
  const thin = old('introduced', '2027-01-25'), full = { ...thin, intro: '2026-02-01', acts: [{ d: '2027-01-25', a: 'Added Co-Sponsor' }, { d: '2027-01-25', a: 'X' }, { d: '2026-02-01', a: 'Filed' }] };
  assert.deepEqual(diff([thin], [full], '2027-01-30'), []);
});
