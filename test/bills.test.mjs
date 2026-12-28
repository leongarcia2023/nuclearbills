import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionKey, currentSessions, fromScrape, stageOf, diff, settleDrafts } from '../engine/bills.mjs';
import { aheadSession, AHEAD, CODES } from '../engine/states.mjs';
import { lastSessions } from '../engine/scrape.mjs';
import { scraped, TX } from './helpers.mjs';

test('every session gets its own key, whatever the state calls it', () => {
  const k = (identifier, start_date, classification = 'special') => sessionKey({ identifier, start_date, classification, name: classification === 'special' ? 'Special Session' : 'Regular Session' });
  assert.equal(k('90R', '2027-01-12', 'primary'), '2027');
  assert.equal(k('133', '2026-12-02', 'primary'), '2027', 'Maine opens in December for the next year');
  assert.deepEqual([k('20262E', '2026-12-02'), k('20263E', '2026-12-09')], ['2026s2', '2026s3']);
  assert.deepEqual([k('891', '2025-07-21'), k('892', '2025-08-15')], ['2025s1', '2025s2']);
  assert.deepEqual([k('2026D', '2026-04-20'), k('2026E', '2026-06-01')], ['2026s4', '2026s5']);
  assert.deepEqual([k('2025S1', '2025-10-01'), k('2025S2', '2025-11-10')], ['2025s1', '2025s2']);
  assert.equal(k('2024S1', '2024-12-12', undefined), '2024s1');
});

test('which sessions to scrape: under way, just over, or opening soon', () => {
  const list = [
    { identifier: 'old', start_date: '2025-01-01', end_date: '2025-05-01' }, { identifier: 'just over', start_date: '2025-01-07', end_date: '2026-11-30' },
    { identifier: 'now', start_date: '2026-01-13', end_date: '2027-12-31' }, { identifier: 'soon', start_date: '2027-01-12', end_date: '2027-05-31' }, { identifier: 'far', start_date: '2027-09-01', end_date: '2027-10-01' },
  ];
  assert.deepEqual(currentSessions(list, '2026-12-28').map(s => s.ident), ['just over', 'now', 'soon']);
});

test('the sessions supplied ahead of Open States are whole', () => {
  for (const st of Object.keys(AHEAD)) {
    const s = aheadSession(st);
    assert.ok(CODES.includes(st) && s.identifier && s._scraped_name && s.name, st);
    assert.match(s.start_date, /^2027-\d\d-\d\d$/); assert.ok(s.end_date > s.start_date, st);
    assert.equal(sessionKey(s), '2027', st);
  }
  assert.equal(aheadSession('TX'), undefined);
});

test('a scraped bill becomes a record', () => {
  const b = fromScrape(scraped({ abstracts: [{ abstract: 'Creates a grant program for reactors.' }] }), { st: 'TX', session: TX, today: '2026-12-28' });
  assert.equal(b.id, 'tx-2027-hb14');
  assert.equal(b.num, 'HB 14');
  assert.equal(b.stage, 'prefiled');
  assert.equal(b.links.text, 'https://capitol.example/HB14I.pdf');
  assert.deepEqual(b.sponsors, ['Harris']);
  assert.ok(b.topics.includes('funding'));
  assert.equal(b.desc, 'Creates a grant program for reactors.');
});

test('where a bill stands', () => {
  const s = { start: '2027-01-12', end: '2027-05-31' };
  const at = (acts, o = {}) => stageOf(acts.map(([d, a, k = [], c = '']) => ({ d, a, k, c })), { session: s, today: '2027-03-01', ...o });
  assert.equal(at([['2027-01-20', 'Read first time', ['introduction'], 'H']]), 'introduced');
  assert.equal(at([['2027-02-01', 'Passed House', ['passage'], 'H']]), 'passed_one');
  assert.equal(at([['2027-02-01', 'Passed House', ['passage'], 'H'], ['2027-02-20', 'Passed Senate', ['passage'], 'S']]), 'passed_both');
  assert.equal(at([['2027-02-01', 'Passed House', ['passage'], 'H'], ['2027-02-20', 'Passed Senate', ['passage'], 'S'], ['2027-02-28', 'Signed by the Governor', ['executive-signature']]]), 'enacted');
  assert.equal(at([['2027-02-01', 'Passed House', ['passage'], 'H'], ['2027-02-20', 'Passed Senate', ['passage'], 'S'], ['2027-02-28', 'Sent to the Governor', ['executive-receipt']]]), 'passed_both');
  assert.equal(at([['2027-02-28', 'Vetoed', ['executive-veto']]]), 'vetoed');
  assert.equal(at([['2027-01-20', 'Read first time', ['introduction'], 'H']], { today: '2027-06-15' }), 'died');
  assert.equal(at([['2027-02-01', 'Adopted by the House', ['passage'], 'H']], { resolution: true }), 'passed_one');
});

test('what changed overnight', () => {
  const base = { id: 'tx-2027-hb14', st: 'TX', ses: '2027', num: 'HB 14', title: 'T', stage: 'introduced', tier: 'core', intro: '2027-01-14', last: { d: '2027-01-14', a: 'Read first time' }, acts: [{ d: '2027-01-14', a: 'Read first time' }], links: { page: 'p', text: 't1' }, ver: { n: 'Introduced', d: '' } };
  const next = { ...base, stage: 'passed_one', last: { d: '2027-02-02', a: 'Passed' }, acts: [{ d: '2027-02-02', a: 'Passed' }, ...base.acts], links: { page: 'p', text: 't2' }, ver: { n: 'Engrossed', d: '' }, hear: { at: '2027-02-10T09:00:00', what: 'Senate Energy' } };
  const [e] = diff([base], [next], '2027-02-03');
  assert.deepEqual([e.kind, e.was, e.text, e.acts.length, e.hear.what], ['update', 'introduced', 'Engrossed', 1, 'Senate Energy']);
  assert.equal(diff([base], [base], '2027-02-03').length, 0);
  assert.equal(diff([], [base], '2027-02-03').length, 0, 'the first snapshot is not news');
  assert.equal(diff([next], [next, { ...base, id: 'tx-2027-hb15', intro: '2027-02-01' }], '2027-02-03')[0].kind, 'new');
  assert.equal(diff([next], [next, { ...base, id: 'tx-2027-hb16', intro: '2026-11-10' }], '2027-02-03').length, 0, 'an old bill found late is not announced as new');
});

test('a committee draft gives way to the bill it became', () => {
  const r = (num, title) => ({ id: `wy-2027-${num.toLowerCase().replace(/\W/g, '')}`, num, title, ses: '2027' });
  const out = settleDrafts([r('27LSO-0181', 'Utilities-electricity service exemptions.'), r('SF 11', 'Utilities-electricity service exemptions'), r('27LSO-0359', 'Electrical generation tax.')]);
  assert.deepEqual(out.map(x => x.num), ['SF 11', '27LSO-0359']);
  assert.deepEqual(out[0].drafts, ['wy-2027-27lso0181']);
});

test('a Montana bill remembers the draft it replaced', () => {
  const s = { ident: '2027', key: '2027', name: '2027 Regular Session', start: '2027-01-04', end: '2027-05-01' };
  const b = fromScrape(scraped({ legislative_session: '2027', identifier: 'HB 45', related_bills: [{ identifier: 'LC 123', legislative_session: '2027', relation_type: 'replaces' }, { identifier: 'SB 9', legislative_session: '2027', relation_type: 'companion' }] }), { st: 'MT', session: s, today: '2027-01-08' });
  assert.deepEqual(b.drafts, ['mt-2027-lc123']);
  assert.equal(fromScrape(scraped({ legislative_session: '2027', identifier: 'LC 77' }), { st: 'MT', session: s, today: '2027-01-08' }).drafts, undefined);
});

test('a bill with no actions yet is dated by its text, and a holdover is not called prefiled', () => {
  const s = { ident: '2027', key: '2027', name: '2027', start: '2027-01-13', end: '2027-02-27' };
  const b = fromScrape(scraped({ actions: [], versions: [{ note: 'HJ323', date: '2026-12-23', links: [{ url: 'https://x.example/t' }] }] }), { st: 'VA', session: s, today: '2026-12-28' });
  assert.deepEqual([b.intro, b.last, b.stage], ['2026-12-23', { d: '2026-12-23', a: 'Filed' }, 'prefiled']);
  const old = fromScrape(scraped({ actions: [{ date: '2026-01-12', description: 'Prefiled', classification: ['filing'], organization_id: '' }, { date: '2026-02-12', description: 'Continued to next session', classification: [], organization_id: '' }] }), { st: 'VA', session: s, today: '2026-12-28' });
  assert.equal(old.stage, 'introduced');
  assert.equal(diff([b], [b, { ...b, id: 'wy-2027-27lso1', intro: '', first: true }], '2026-12-28').length, 0);
});

test('what is listed for a coming day has not happened yet', () => {
  const s = { ident: '2027', key: '2027', name: '2027 Regular Session', start: '2027-02-01', end: '2027-05-28' };
  const act = (date, description) => ({ date, description, classification: [], organization_id: '~{"classification": "upper"}' });
  const ok = { legislative_session: '2027', identifier: 'SB 110', versions: [], actions: [act('2027-02-01', 'First Reading'), act('2027-02-01', 'Authored by Senator Burns')] };
  const early = fromScrape(scraped(ok), { st: 'OK', session: s, today: '2026-12-28' });
  assert.deepEqual([early.stage, early.intro, early.acts.length], ['prefiled', '', 0]);
  const later = fromScrape(scraped(ok), { st: 'OK', session: s, today: '2027-02-02' });
  assert.deepEqual([later.stage, later.intro, later.last.a], ['introduced', '2027-02-01', 'Authored by Senator Burns']);
});

test('last session\'s bills are not taken for the next one\'s', () => {
  const s = { start: '2027-01-19' }, b = date => ({ actions: [{ date }] });
  assert.equal(lastSessions([b('2025-01-22'), b('2026-02-01'), b('2025-03-03')], s), true);
  assert.equal(lastSessions([b('2027-01-08'), b('2026-12-31'), { actions: [] }], s), false);
  assert.equal(lastSessions([], s), false);
});
