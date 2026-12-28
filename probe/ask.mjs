// Temporary. Prints the texts of some state budgets and other missed bills, and whether LegiScan's list and search show them.
import zlib from 'node:zlib';
import { client, rows, NUCLEAR } from '../engine/legiscan.mjs';
import { toText } from '../engine/texts.mjs';
import { isNuclear, route } from '../engine/rules.mjs';
const L = client({ key: process.env.LEGISCAN_API_KEY, limit: 110 }), n = Number, out = {};
const WANT = { TN: { 2025: ['HB1409'] }, NY: { 2025: ['S03004'] }, TX: { 2025: ['SB1'] }, WA: { 2025: ['SB5998'] }, KS: { 2025: ['HB2513'] }, MO: { 2026: ['HB2017', 'HB2578'] }, NM: { 2026: ['HB2'] }, UT: { 2025: ['HCR009'], 2026: ['HB0003'] }, VA: { 2025: ['HB1600'], 2026: ['HB369'] }, CA: { 2025: ['SB101', 'AB2476'] }, MI: { 2025: ['SB0878'] }, NJ: { 2024: ['A5517'] }, IN: { 2026: ['SB0277'] } };
const norm = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]+)0+(\d)/, '$1$2');
for (const [ST, years] of Object.entries(WANT)) {
  const list = rows((await L.call('getSessionList', { state: ST })).sessions);
  for (const [y, nums] of Object.entries(years)) {
    const s = list.find(x => n(x.year_start) === n(y) && !n(x.special)) || list.find(x => n(x.year_start) <= n(y) && n(x.year_end) >= n(y) && !n(x.special));
    if (!s) { console.log('>>', ST, y, 'no session'); continue; }
    const all = rows((await L.call('getMasterList', { id: s.session_id })).masterlist).filter(m => m.bill_id != null);
    const sr = (await L.call('getSearchRaw', { id: s.session_id, query: NUCLEAR })).searchresult || {}, hits = new Set(rows(sr.results || sr).map(r => n(r.bill_id)));
    console.log('>>', ST, y, s.session_title || s.session_name, all.length, 'bills,', hits.size, 'hits', JSON.stringify(sr.summary || {}).slice(0, 200));
    for (const num of nums) {
      const m = all.find(x => norm(x.number) === norm(num));
      if (!m) { console.log('>>  ', num, 'not in the list'); continue; }
      const t = await (async () => { try { const b = (await L.call('getBill', { id: m.bill_id })).bill, d = [...(b.texts || [])].filter(x => x.doc_id).sort((a, c) => String(a.date).localeCompare(String(c.date)) || n(a.doc_id) - n(c.doc_id)).pop(); if (!d) return null; const g = (await L.call('getBillText', { id: d.doc_id })).text || {}; return await toText(Buffer.from(g.doc, 'base64'), String(g.mime || '').toLowerCase()); } catch (e) { return `ERROR ${e.message}`; } })();
      out[`${ST}-${y}-${norm(num)}`.toLowerCase()] = t;
      console.log('>>  ', num, JSON.stringify({ status: m.status, title: m.title, desc: String(m.description).slice(0, 160), last: m.last_action, hit: hits.has(n(m.bill_id)), named: isNuclear(m.title, m.description), way: route({ title: m.title, desc: m.description })?.why || null, len: t?.length }));
    }
  }
}
const b = zlib.gzipSync(JSON.stringify(out), { level: 9 }).toString('base64');
console.log('queries', L.used(), 'size', b.length);
for (let i = 0; i < b.length; i += 4000) console.log('@@' + b.slice(i, i + 4000));
