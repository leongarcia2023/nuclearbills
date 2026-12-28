// One time: the exact words of the older laws that answer the two questions.
import fs from 'node:fs';
import { client, rows, textOf } from './legiscan.mjs';
const L = client({ key: process.env.LEGISCAN_API_KEY, limit: 45 });
const WANT = [
  ['SC', 'H3309', 2025, /58-27-27\d0\.|return on construction work in progress|annual(?:ly)? (?:adjust|report|fil)/gi], ['NJ', 'A4881', 2026, /surcharge|contract for differences|before (?:the )?commercial operation|payments?|credits?|megawatts|cost recovery|price/gi],
  ['MO', 'SB4', 2025, /construction work in progress/gi], ['MD', 'HB1035', 2025, /nuclear energy generation|zero.emission credit" means|commercial operation/gi], ['OH', 'HB308', 2024, /nuclear|green energy/gi], ['NE', 'LB84', 2021, /nuclear/gi], ['OK', 'SB1535', 2024, /nuclear/gi],
  ['KS', 'SB410', 2024, /nuclear/gi], ['UT', 'HB124', 2024, /nuclear|percent|30%/gi], ['ID', 'H591', 2018, /nuclear|exempt/gi], ['VA', 'HB2386', 2023, /nuclear|grant/gi], ['UT', 'HB241', 2024, /nuclear|clean energy/gi], ['ME', 'LD1868', 2025, /10%|nuclear/gi], ['CO', 'HB1040', 2025, /nuclear/gi],
];
const out = [];
for (const [state, bill, year, re] of WANT) {
  try {
    const sr = (await L.call('getSearch', { state, bill, year })).searchresult, r = rows(sr)[0];
    if (!r) { out.push({ state, bill, year, none: true }); continue; }
    const b = (await L.call('getBill', { id: r.bill_id })).bill, texts = [...(b.texts || [])].filter(t => t.doc_id).sort((p, q) => String(p.date).localeCompare(String(q.date)) || p.doc_id - q.doc_id), t = texts.at(-1);
    const text = String(await textOf(L, { id: t.doc_id, link: t.state_link || '' }).catch(() => '') || '').replace(/\s+/g, ' ');
    const cuts = []; let end = -1;
    for (const m of text.matchAll(re)) { const a = Math.max(0, m.index - 260), z = Math.min(text.length, m.index + 420); if (a < end) { cuts.at(-1)[1] = z; end = z; } else { cuts.push([a, z]); end = z; } }
    let used = 0; const best = [];
    for (const [a, z] of cuts) { if (used > 9000) break; const s = text.slice(a, Math.min(z, a + 2600)); used += s.length; best.push(s); }
    out.push({ state, bill: b.bill_number, year, status: b.status, title: b.title, last: b.history?.at(-1), page: b.state_link, url: b.url, text: t.state_link, doc: t.type, len: text.length, n: cuts.length, best });
  } catch (e) { out.push({ state, bill, year, err: e.message }); if (e.spent) break; }
}
fs.writeFileSync('older.json', JSON.stringify(out, null, 1));
console.log('WROTE', out.length, 'queries', L.used());
