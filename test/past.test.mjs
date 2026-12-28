import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { lookBack, DEAD } from '../engine/past.mjs';
import { addPast, merge } from '../engine/merge.mjs';

const law = `SECTION 1. ${'The commission shall adopt rules for the siting of an advanced nuclear reactor. '.repeat(8)}`;
const passing = `SECTION 1. ${'Hospitals shall report the use of nuclear medicine to the department. '.repeat(8)}`;
const SESSIONS = [{ session_id: 9, year_start: 2027, year_end: 2028 }, { session_id: 5, year_start: 2025, year_end: 2026, sine_die: 1, session_title: '2025-2026 Regular Session' }, { session_id: 3, year_start: 2023, year_end: 2024, sine_die: 1 }];
function fake(ops, sessions = SESSIONS, more = {}) {
  const bills = {
    1: { bill_id: 1, number: 'AB1', change_hash: 'a', title: 'Nuclear power siting study', status: 4, last_action: 'Act 11', last_action_date: '2025-07-01' },
    2: { bill_id: 2, number: 'AB2', change_hash: 'b', title: 'Moratorium on nuclear reactors', status: 1, last_action: 'Failed to pass', last_action_date: '2026-03-20' },
    3: { bill_id: 3, number: 'AB3', change_hash: 'c', title: 'Utility law changes', status: 4, last_action: 'Act 12', last_action_date: '2025-07-02' },
    4: { bill_id: 4, number: 'AB4', change_hash: 'd', title: 'Hospital reports', status: 4, last_action: 'Act 13', last_action_date: '2025-07-03' },
    5: { bill_id: 5, number: 'AB5', change_hash: 'e', title: 'Data centers and their electric service', status: 4, last_action: 'Act 14', last_action_date: '2025-07-04' },
    6: { bill_id: 6, number: 'AB6', change_hash: 'f', title: 'Data centers and their electric service', status: 1, last_action: 'Failed', last_action_date: '2026-03-20' },
    7: { bill_id: 7, number: 'AB7', change_hash: 'g', title: 'Barber licenses', status: 4, last_action: 'Act 15', last_action_date: '2025-07-05' },
    ...more,
  };
  const texts = { 1: law, 3: law, 4: passing };
  return async url => {
    const q = Object.fromEntries(new URL(url).searchParams), ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) });
    ops.push(q.op);
    if (q.op === 'getSessionList') return ok({ sessions });
    if (q.op === 'getMasterList') return ok({ masterlist: { session: {}, ...Object.fromEntries(Object.values(bills).map((b, i) => [i, b])) } });
    if (q.op === 'getSearchRaw') return ok({ searchresult: { results: /nuclear/.test(q.query) ? [1, 2, 3, 4, ...Object.values(more).filter(b => b.hit).map(b => b.bill_id)].map(bill_id => ({ bill_id })) : [] } });
    if (q.op === 'getBill') { const b = bills[q.id]; return ok({ bill: { ...b, bill_number: b.number, history: [{ date: '2025-02-01', action: 'Introduced', chamber: 'A' }, { date: b.last_action_date, action: b.last_action, chamber: 'A' }], texts: [{ doc_id: Number(q.id) * 10, date: '2025-07-01', type: 'Enrolled' }], sponsors: [{ name: 'Lee' }] } }); }
    if (q.op === 'getBillText') return ok({ text: { mime: 'text/html', doc: Buffer.from(`<html><body><p>${texts[Number(q.id) / 10] || more[Number(q.id) / 10]?.hit}</p></body></html>`).toString('base64') } });
    throw new Error(q.op);
  };
}

test('a finished session gives every bill that names nuclear, and of the laws those that touch it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbp-')), ops = [], how = { key: 'k', today: '2026-12-28', status: {}, get: fake(ops), gapMs: 0, cacheDir: dir, log() {} };
  try {
    const r = await lookBack('WI', how);
    assert.deepEqual(r.sessions, [{ key: '2025', name: '2025-2026 Regular Session', start: '2025-01-01', end: '2026-03-20', years: '2025-26', bills: 7 }]);
    assert.deepEqual(r.queue.map(q => [q.id, q.to, q.p, q.from]), [['wi-2025-ab1', 'read', 1, 'text'], ['wi-2025-ab2', 'read', 1, 'summary'], ['wi-2025-ab3', 'read', 2, 'text'], ['wi-2025-ab5', 'triage', 4, 'summary']]);
    assert.deepEqual(r.bills.map(b => [b.num, b.stage]), [['AB 1', 'enacted'], ['AB 2', 'died'], ['AB 3', 'enacted'], ['AB 5', 'enacted']]);
    ops.length = 0; await lookBack('WI', how);
    assert.deepEqual([...new Set(ops)], ['getSessionList', 'getMasterList', 'getSearchRaw'], 'unchanged laws aren\'t fetched twice');
    assert.deepEqual((await lookBack('WI', { ...how, status: { WI: { sessions: [{ key: '2025', bills: 7 }] } } })).bills, [], 'the nightly pass still has it');

    const nightly = { tried: '2026-12-28T05:10:00Z', last: '2026-12-28T05:10:00Z', ok: true, sessions: [{ key: '2027', start: '2027-01-04', end: '2028-03-31', bills: 0, note: 'not open yet' }] };
    const prev = { bills: [], changes: [], status: { WI: nightly }, readings: { 'wi-2025-ab5': { v: 'affects', e: 'mixed', i: 2, h: 'Sets power rates for data centers', th: r.queue[3].th, from: 'summary' } } };
    const m = addPast({ states: { WI: r }, prev, today: '2026-12-28' });
    assert.deepEqual(m.bills.map(b => `${b.num} ${b.tier}`).sort(), ['AB 1 core', 'AB 2 core', 'AB 5 indirect']);      // AB 3 waits for a reading
    assert.deepEqual([m.queue.length, m.status.WI.past['2025'].bills, m.status.WI.sessions.length], [3, 7, 1]);
    // the next nightly pass keeps them, with no news about them
    const next = merge({ states: { WI: { at: '2026-12-29T05:10:00Z', ok: true, total: 0, texts: {}, sessions: nightly.sessions, bills: [], queue: [] } }, prev: { ...prev, ...m }, today: '2026-12-29' });
    assert.deepEqual([next.bills.length, next.bills.some(b => b.gone), next.events.length, Object.keys(next.status.WI.past)], [3, false, 0, ['2025']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a session LegiScan calls over doesn\'t lose its bills to the nightly pass', () => {
  const b = { id: 'in-2026-hb7', st: 'IN', ses: '2026', num: 'HB 7', title: 'Nuclear plants', stage: 'enacted', tier: 'core', ls: true, seen: '2026-12-28', last: { d: '2026-03-10', a: 'Signed' }, acts: [], topics: [], links: {} };
  const m = merge({ states: { IN: { at: '2026-12-29T05:10:00Z', ok: true, total: 174, texts: {}, sessions: [{ key: '2027', bills: 174 }, { key: '2026', bills: 935, note: 'over' }], bills: [], queue: [] } }, prev: { bills: [b], changes: [], status: {}, readings: {} }, today: '2026-12-29' });
  assert.deepEqual(m.bills.map(x => x.gone), [undefined]);
});

test('of a session that began before 2025, only what was signed since', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbp-'));
  const sessions = [{ session_id: 8, year_start: 2026, year_end: 2027 }, { session_id: 4, year_start: 2024, year_end: 2025, sine_die: 1, session_title: '2024-2025 Regular Session' }];
  const more = { 8: { bill_id: 8, number: 'AB8', change_hash: 'h', title: 'Nuclear plant assessments', status: 4, last_action: 'Act 3', last_action_date: '2024-06-01' } };
  try {
    const r = await lookBack('NJ', { key: 'k', today: '2026-12-28', status: { NJ: { sessions: [{ key: '2026', bills: 9 }] } }, get: fake([], sessions, more), gapMs: 0, cacheDir: dir, log() {} });
    assert.deepEqual(r.sessions.map(s => [s.key, s.years, s.laws]), [['2024', '2024-25', true]]);
    assert.deepEqual(r.bills.map(b => b.num), ['AB 1', 'AB 3', 'AB 5'], 'not the one signed in 2024, nor the ones that died');
    // and a law outlasts the years that a dead bill is kept
    const prev = { bills: r.bills.map(b => ({ ...b, tier: 'core', seen: '2026-12-28' })).concat({ ...r.bills[0], id: 'nj-2024-ab2', stage: 'died', tier: 'core', seen: '2026-12-28' }), changes: [], status: {}, readings: {} };
    const m = merge({ states: { NJ: { at: '2027-01-05T05:10:00Z', ok: true, total: 9, texts: {}, sessions: [{ key: '2026', bills: 9 }], bills: [], queue: [] } }, prev, today: '2027-01-05' });
    assert.deepEqual(m.bills.map(b => b.id).sort(), ['nj-2024-ab1', 'nj-2024-ab3', 'nj-2024-ab5']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a dead energy bill that counts nuclear only in its text is found too, a few at a time', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbp-')), ops = [];
  const more = Object.fromEntries(Array.from({ length: DEAD + 2 }, (_, i) => [20 + i, { bill_id: 20 + i, number: `SB${20 + i}`, change_hash: `x${i}`, title: `Renewable portfolio standard ${i}`, status: 1, last_action: 'Died in committee', last_action_date: `2026-02-${String(i + 1).padStart(2, '0')}`, hit: `SECTION 1. ${'A utility shall meet the standard with wind, solar, hydroelectric or nuclear generation. '.repeat(6)}` }]));
  more[50] = { bill_id: 50, number: 'SB50', change_hash: 'z', title: 'Hospital licensing', status: 1, last_action: 'Died in committee', last_action_date: '2026-02-20', hit: passing };
  const how = { key: 'k', today: '2026-12-28', status: {}, readings: {}, get: fake(ops, undefined, more), gapMs: 0, cacheDir: dir, log() {} };
  try {
    const found = r => r.queue.filter(q => /^wi-2025-sb/.test(q.id)).map(q => q.id);
    const one = await lookBack('WI', how);
    assert.equal(found(one).length, DEAD);
    assert.ok(found(one).includes(`wi-2025-sb${20 + DEAD + 1}`) && !found(one).includes('wi-2025-sb20') && !found(one).includes('wi-2025-sb50'), 'the latest first, and only those about energy');
    assert.deepEqual([one.later, one.queue.find(q => q.id === 'wi-2025-sb30').from, one.queue.find(q => q.id === 'wi-2025-sb30').to], [2, 'text', 'read']);
    assert.equal(found(await lookBack('WI', how)).length, DEAD + 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('in a session about to end, the nightly pass still reads what a look back would keep', () => {
  const bill = (n, title, stage) => ({ id: `ny-2025-s${n}`, st: 'NY', ses: '2025', num: `S ${n}`, title, stage, ls: true, last: { d: '2026-06-04', a: 'Referred' }, acts: [], topics: [], links: {} });
  const item = (n, p, nuc) => ({ id: `ny-2025-s${n}`, to: 'read', p, why: 'x', th: `t${n}`, from: 'text', nuc, ex: 'x', len: 900 });
  const bills = [bill(1, 'Nuclear plant siting', 'died'), bill(2, 'Clean energy standard for electric utilities', 'died'), bill(3, 'Hospital licensing', 'died'), bill(4, 'Data centers and electric utilities', 'died'), bill(5, 'Data centers and electric utilities', 'enacted')];
  const queue = [item(1, 1, 4), item(2, 2, 3), item(3, 2, 3), item(4, 4, 0), item(5, 4, 0)];
  const m = merge({ states: { NY: { at: '2026-12-28T05:10:00Z', ok: true, total: 5, texts: {}, sessions: [{ key: '2025', bills: 5, start: '2025-01-01', end: '2026-12-31' }], bills, queue } }, prev: { bills: [], changes: [], status: {}, readings: {} }, today: '2026-12-28' });
  assert.deepEqual(m.queue.map(q => q.num), ['S 1', 'S 2', 'S 5']);
});

test('a bill marked to be read again is fetched and cut anew, once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbp-')), ops = [], readings = {}, how = { key: 'k', today: '2026-12-28', status: {}, readings, get: fake(ops), gapMs: 0, cacheDir: dir, log() {} };
  const run = async () => { ops.length = 0; const r = await lookBack('WI', how); return [ops.filter(o => o === 'getBillText').length, r.queue.find(q => q.id === 'wi-2025-ab3').again]; };
  try {
    assert.deepEqual(await run(), [3, undefined]);
    readings['wi-2025-ab3'] = { v: 'no', c: 'medium', from: 'text', redo: true };
    assert.deepEqual(await run(), [1, 'redo']);
    assert.deepEqual(await run(), [0, 'redo'], 'the new passages wait for their reader');
    readings['wi-2025-ab3'] = { v: 'unsure', c: 'low', from: 'text' };
    assert.deepEqual(await run(), [1, 'second']);
    // LegiScan fails: the passages it had stay
    const get = how.get; readings['wi-2025-ab3'] = { v: 'no', from: 'text', redo: true };
    how.get = async url => (/op=getBillText/.test(url) ? { status: 200, json: async () => ({ status: 'OK', text: {} }) } : get(url));
    const r = await lookBack('WI', how), q = r.queue.find(x => x.id === 'wi-2025-ab3');
    assert.deepEqual([q.from, q.again, r.bills.find(b => b.id === q.id).src], ['text', 'second', 'text']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the state budget is looked through though the search doesn\'t name it, and Texas\'s comes from its PDF', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbp-')), asked = [];
  const line = i => `To agency ${i} from the general revenue fund ..... $${i + 1},500,000.`, pages = extra => Array.from({ length: 500 }, (_, i) => (i === 150 ? extra : line(i))).join('\n');
  const more = {
    20: { bill_id: 20, number: 'SB1', change_hash: 'x', title: 'General Appropriations Bill.', status: 4, last_action: 'Effective on 9/1/25', last_action_date: '2025-06-22', text: 'The HTML and Word versions of this bill are not available. Please see the PDF for the content of this bill. For additional information, consult the Legislative Budget Board\'s website.' },
    21: { bill_id: 21, number: 'HB9', change_hash: 'y', title: 'Budget Bill.', status: 4, last_action: 'Signed', last_action_date: '2025-06-22', text: pages('For roads and clean energy standards ..... $5.') },
    22: { bill_id: 22, number: 'HB10', change_hash: 'z', title: 'Budget Bill.', status: 1, last_action: 'Failed', last_action_date: '2025-06-01', text: pages('nuclear') },
  };
  const base = fake([], SESSIONS, more), get = async url => {
    const q = Object.fromEntries(new URL(url).searchParams), ok = o => ({ status: 200, json: async () => ({ status: 'OK', ...o }) });
    if (q.op === 'getBill' && more[q.id]) { const b = more[q.id]; return ok({ bill: { ...b, bill_number: b.number, history: [{ date: '2025-01-22', action: 'Filed', chamber: 'S' }], texts: [{ doc_id: Number(q.id) * 10, date: '2025-06-22', type: 'Enrolled', state_link: 'https://capitol.texas.gov/tlodocs/89R/billtext/html/SB00001F.htm' }], sponsors: [] } }); }
    if (q.op === 'getBillText' && more[Number(q.id) / 10]) return ok({ text: { mime: 'text/html', doc: Buffer.from(`<p>${more[Number(q.id) / 10].text}</p>`).toString('base64') } });
    return base(url);
  };
  const pdf = async url => { asked.push(url); return pages('For the Advanced Nuclear Energy Workforce Development Program ..... $2,000,000.'); };
  try {
    const r = await lookBack('TX', { key: 'k', today: '2026-12-28', status: {}, readings: {}, get, pdf, gapMs: 0, cacheDir: dir, log() {} });
    assert.deepEqual(asked, ['https://capitol.texas.gov/tlodocs/89R/billtext/pdf/SB00001F.pdf']);
    const q = r.queue.filter(x => /sb1$|hb9$|hb10$/.test(x.id));
    assert.deepEqual(q.map(x => [x.id, x.to, x.p]), [['tx-2025-sb1', 'read', 2]], 'a budget that never names nuclear goes no further');
    assert.match(q[0].ex, /Advanced Nuclear Energy Workforce Development Program ..... \$2,000,000/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
