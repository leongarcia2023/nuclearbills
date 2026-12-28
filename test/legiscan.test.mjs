import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { viaLegiscan, LEGISCAN } from '../engine/legiscan.mjs';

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
  const night = Object.values(LEGISCAN).reduce((t, s) => t + s.nightly, 0);
  assert.ok(night * 31 < 10000, String(night * 31));
});
