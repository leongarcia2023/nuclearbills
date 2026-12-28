import test from 'node:test';
import assert from 'node:assert/strict';
import { worker, linkToken } from './helpers.mjs';

const INDEX = { 'tx-2027-hb14': 'TX HB 14', 'va-2027-sb12': 'VA SB 12', 'ny-2027-a5678': 'NY A 5678' };
const ev = (id, num, kind, stage, acts, x = {}) => ({ id, st: id.slice(0, 2).toUpperCase(), num, kind, stage, tier: 'core', title: `Relating to ${num}.`, acts, page: `https://legislature.example/${id}`, ...x });
const nodash = m => assert.doesNotMatch(m.subject + m.text + m.html.replace(/style="[^"]*"/g, ''), /[\u2013\u2014]/);
async function join(w, email, bills, states = [], frequency = 'daily') {
  const r = await w.site('/api/subscribe', { email, bills, states, frequency });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return (await w.site('/api/confirm', { token: linkToken((await w.outbox()).at(-1).text, 'confirm') })).data;
}

test('sign-up, confirmation, changes, the morning email, unsubscribing', async () => {
  const w = await worker();
  try {
    assert.deepEqual((await w.call('GET', '/api/health')).data, { ok: true, email: true, published: null });
    assert.equal((await w.call('POST', '/internal/publish', { date: '2026-12-01' })).status, 401);
    assert.equal((await w.call('POST', '/internal/publish', { date: '2026-12-01' }, { authorization: 'Bearer nope' })).status, 401);
    assert.equal((await w.internal('/internal/publish', { date: '2026-12-01', events: [], index: INDEX })).data.ok, true);

    assert.equal((await w.call('POST', '/api/subscribe', { email: 'a@example.com', bills: ['tx-2027-hb14'] })).status, 403, 'only from the site');
    assert.equal((await w.site('/api/subscribe', { email: 'not an email', bills: ['tx-2027-hb14'] })).status, 400);
    assert.equal((await w.site('/api/subscribe', { email: 'a@example.com', bills: ['tx-2027-hb999', "x'; DROP TABLE follows"] })).status, 400, 'unknown bills are dropped');
    assert.equal((await w.site('/api/subscribe', { email: 'bot@example.com', bills: ['tx-2027-hb14'], website: 'http://spam' })).data.ok, true);
    assert.equal((await w.outbox()).length, 0, 'the hidden field sends nothing');
    assert.equal((await w.site('/api/subscribe', { email: 'Reader@Example.com', bills: ['tx-2027-hb14', 'va-2027-sb12'], states: ['tx', 'ZZ'] })).status, 200);
    const [mail] = await w.outbox();
    assert.equal(mail.to_addr, 'reader@example.com');
    assert.match(mail.text, /TX HB 14 and VA SB 12/);
    assert.match(mail.text, /new nuclear bills and new nuclear laws in Texas/);
    nodash(mail);
    const token = linkToken(mail.text, 'confirm');
    const c = await w.site('/api/confirm', { token });
    assert.deepEqual([c.data.bills, c.data.states, c.data.email], [['tx-2027-hb14', 'va-2027-sb12'], ['TX'], 'r*****@example.com']);
    assert.equal((await w.site('/api/confirm', { token })).status, 410, 'a link works once');
    const manage = c.data.token;
    assert.equal((await w.site('/api/manage', { token: manage.replace(/.$/, manage.endsWith('A') ? 'B' : 'A') })).status, 403);
    const upd = await w.site('/api/manage', { token: manage, action: 'update', bills: ['tx-2027-hb14', 'ny-2027-a5678'], states: ['TX'] });
    assert.deepEqual(upd.data.bills, ['ny-2027-a5678', 'tx-2027-hb14']);

    await w.internal('/internal/publish', { date: '2026-12-02', index: INDEX, events: [
      ev('tx-2027-hb14', 'HB 14', 'update', 'introduced', [{ d: '2026-12-01', a: 'Referred to State Affairs' }], { h: 'Creates a state fund for new reactors', e: 'helps', i: 3, hear: { at: '2027-01-20T13:30:00', what: 'House State Affairs', where: 'Room 140' } }),
      ev('ny-2027-a5678', 'A 5678', 'update', 'passed_one', [{ d: '2026-12-01', a: 'Passed assembly' }], { was: 'introduced' }),
      ev('tx-2027-hb99', 'HB 99', 'new', 'prefiled', [{ d: '2026-12-01', a: 'Filed' }], { h: 'Bars data centers from buying nuclear power', e: 'hurts', i: 2 }),
      ev('tx-2027-sb5', 'SB 5', 'update', 'enacted', [{ d: '2026-12-01', a: 'Signed by the Governor' }], { was: 'passed_both' }),
      ev('or-2027-hb1', 'HB 1', 'new', 'introduced', [{ d: '2026-12-01', a: 'Filed' }]),
      { id: 'bad id', st: 'TX', kind: 'new' },
    ] });
    assert.deepEqual((await w.internal('/internal/digest', { date: '2026-12-02', cursor: 0 })).data, { next: null, sent: 1 });
    const d = (await w.outbox()).at(-1);
    assert.equal(d.subject, 'Nuclear bills: 2 moved, 1 new, 1 signed into law');
    assert.match(d.text, /TX HB 14 {2}\(Introduced\)\nCreates a state fund for new reactors \(helps nuclear\)\nTitle: Relating to HB 14\.\nHearing Jan 20 at 1:30 PM: House State Affairs, Room 140/);
    assert.match(d.text, /NY A 5678 {2}\(Passed one chamber, was introduced\)/);
    assert.match(d.text, /SIGNED INTO LAW\n\nTX SB 5/);
    assert.match(d.text, /NEW BILLS ABOUT NUCLEAR\n\nTX HB 99/);
    assert.match(d.text, /nuclearbills\/#tx-2027-hb14/);
    assert.doesNotMatch(d.text, /OR HB 1/);
    nodash(d);
    assert.equal((await w.internal('/internal/digest', { date: '2026-12-02' })).data.sent, 0, 'nothing twice');

    const t = linkToken(d.text, 'manage');
    assert.equal((await w.call('POST', `/api/unsubscribe?t=${t}`, 'List-Unsubscribe=One-Click')).status, 200);
    assert.equal((await w.site('/api/manage', { token: t })).data.status, 'unsubscribed');
    const r = await w.call('GET', `/api/unsubscribe?t=${t}`);
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location'), /\?manage=.+&unsubscribe=1$/);
  } finally { await w.close(); }
});

test('watching every state, weekly mail on Mondays, and nothing lost when a morning is missed', async () => {
  const w = await worker();
  try {
    await w.internal('/internal/publish', { date: '2026-12-01', index: INDEX, events: [ev('tx-2027-hb14', 'HB 14', 'update', 'introduced', [{ d: '2026-11-30', a: 'Old news' }])] });
    await join(w, 'everywhere@example.com', [], ['US']);
    await join(w, 'weekly@example.com', ['tx-2027-hb14'], [], 'weekly');
    await w.internal('/internal/publish', { date: '2026-12-02', events: [ev('or-2027-hb1', 'HB 1', 'new', 'introduced', [{ d: '2026-12-01', a: 'Filed' }]), ev('tx-2027-hb14', 'HB 14', 'update', 'introduced', [{ d: '2026-12-02', a: 'Referred to State Affairs' }])] });
    // no digest on the 2nd: the run failed. The 3rd's email carries both days.
    await w.internal('/internal/publish', { date: '2026-12-03', events: [ev('ut-2027-hb110', 'HB 110', 'new', 'introduced', [{ d: '2026-12-02', a: 'Numbered' }])] });
    assert.equal((await w.internal('/internal/digest', { date: '2026-12-03' })).data.sent, 1);
    const all = (await w.outbox()).at(-1);
    assert.equal(all.subject, '2 new nuclear bills in Oregon and Utah');
    assert.doesNotMatch(all.text, /Old news/);
    // A data center bill is new, but not a nuclear bill. It gets one line under its state.
    await w.internal('/internal/publish', { date: '2026-12-05', events: [
      ev('sc-2027-h3255', 'H 3255', 'new', 'prefiled', [{ d: '2026-12-04', a: 'Prefiled' }], { tier: 'indirect', h: 'Requires large data centers to procure clean energy, with nuclear counted', e: 'helps', i: 3 }),
      ev('sc-2027-h3316', 'H 3316', 'new', 'passed_one', [{ d: '2026-12-04', a: 'Passed' }], { tier: 'indirect', h: 'Pauses incentives for new data centers', e: 'hurts', i: 2 }),
      ev('sc-2027-h3685', 'H 3685', 'new', 'prefiled', [{ d: '2026-12-04', a: 'Prefiled' }], { tier: 'indirect', h: 'Restricts drone flights', e: 'helps', i: 1 }),
      ev('ut-2027-hb111', 'HB 111', 'new', 'prefiled', [{ d: '2026-12-04', a: 'Numbered' }], { h: 'Creates a reactor siting office', e: 'helps', i: 3 }),
    ] });
    assert.equal((await w.internal('/internal/digest', { date: '2026-12-05' })).data.sent, 1);
    const both = (await w.outbox()).at(-1);
    assert.equal(both.subject, '1 new nuclear bill and 3 that affect nuclear');
    assert.match(both.text, /NEW BILLS ABOUT NUCLEAR\n\nUT HB 111 {2}\(Prefiled\)\nCreates a reactor siting office/);
    assert.match(both.text, /NEW BILLS THAT AFFECT NUCLEAR\n\nSouth Carolina\n {2}H 3255: Requires large data centers to procure clean energy, with nuclear counted \(helps nuclear\)\n {2}\S+#sc-2027-h3255\n {2}H 3316: Pauses incentives for new data centers \(hurts nuclear, passed one chamber\)/);
    assert.match(both.text, /1 more with little at stake is on the tracker: https/);
    assert.doesNotMatch(both.text, /Title: Relating to H 3255|drone flights/);
    nodash(both);
    await w.internal('/internal/publish', { date: '2026-12-06', events: [ev('sc-2027-h3999', 'H 3999', 'new', 'prefiled', [{ d: '2026-12-05', a: 'Prefiled' }], { tier: 'indirect', h: 'Names a bridge near a plant', e: 'neutral', i: 1 })] });
    assert.equal((await w.internal('/internal/digest', { date: '2026-12-06' })).data.sent, 0, 'no email for that alone');
    await w.internal('/internal/publish', { date: '2026-12-04', events: [ev('tx-2027-hb14', 'HB 14', 'update', 'passed_one', [{ d: '2026-12-03', a: 'Passed the House' }], { was: 'introduced' })] });
    assert.equal((await w.internal('/internal/digest', { date: '2026-12-07' })).data.sent, 1);
    const week = (await w.outbox()).at(-1);
    assert.equal(week.to_addr, 'weekly@example.com');
    assert.match(week.subject, /^This week: TX HB 14: Passed the House/);
    assert.match(week.text, /Passed one chamber, was introduced/);
    assert.match(week.text, /Dec 3: Passed the House\nDec 2: Referred to State Affairs/);
    // A mistake corrected between the night's run and the morning's email never reaches anyone.
    const real = ev('mo-2027-sb601', 'SB 601', 'new', 'prefiled', [{ d: '2026-12-08', a: 'Prefiled' }]), wrong = ev('ca-2025-sb80', 'SB 80', 'new', 'enacted', [{ d: '2025-10-01', a: 'Chaptered' }]);
    await w.internal('/internal/publish', { date: '2026-12-08', events: [real, wrong] });
    await w.internal('/internal/publish', { date: '2026-12-08', events: [real] });
    assert.equal((await w.internal('/internal/digest', { date: '2026-12-08' })).data.sent, 1);
    assert.equal((await w.outbox()).at(-1).subject, 'New nuclear bill in Missouri: Relating to SB 601.');
  } finally { await w.close(); }
});

test('limits, and the page being told when email is off', async () => {
  const w = await worker();
  try {
    await w.internal('/internal/publish', { date: '2026-12-01', events: [], index: INDEX });
    for (let i = 0; i < 3; i++) assert.equal((await w.site('/api/subscribe', { email: 'same@example.com', bills: ['tx-2027-hb14'] })).status, 200);
    assert.equal((await w.site('/api/subscribe', { email: 'same@example.com', bills: ['tx-2027-hb14'] })).status, 429, 'three links an address a day');
    for (let i = 0; i < 6; i++) await w.site('/api/subscribe', { email: `x${i}@example.com`, bills: ['tx-2027-hb14'] });
    assert.equal((await w.site('/api/subscribe', { email: 'y@example.com', bills: ['tx-2027-hb14'] })).status, 429, 'ten a connection an hour');
  } finally { await w.close(); }
  const off = await worker({ EMAIL_MODE: '' });
  try {
    assert.equal((await off.call('GET', '/api/health')).data.email, false);
    assert.equal((await off.site('/api/subscribe', { email: 'a@example.com', bills: ['tx-2027-hb14'] })).status, 503);
    assert.equal((await off.internal('/internal/digest', { date: '2026-12-02' })).data.skipped, 'no RESEND_API_KEY');
  } finally { await off.close(); }
});
