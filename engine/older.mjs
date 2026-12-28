// One time: the exact words of the older laws that answer the two questions.
import fs from 'node:fs';
import { client, rows, textOf } from './legiscan.mjs';
const L = client({ key: process.env.LEGISCAN_API_KEY, limit: 95 });
const WANT = [
  ['CA', 'SB100', 2018, /zero-carbon/gi], ['CO', 'SB236', 2019, /clean energy resource|nuclear/gi], ['CT', 'SB10', 2022, /zero.carbon|nuclear/gi], ['IL', 'SB2408', 2021, /"clean energy"|carbon-free energy resource|nuclear/gi],
  ['MA', 'S2967', 2024, /nuclear/gi], ['MD', 'SB516', 2019, /nuclear/gi], ['MI', 'SB271', 2023, /"clean energy system"|clean energy portfolio|nuclear/gi], ['MN', 'HF7', 2023, /carbon-free|nuclear/gi], ['NC', 'H951', 2021, /nuclear|carbon neutral/gi],
  ['NM', 'SB489', 2019, /zero carbon resource/gi], ['NV', 'SB358', 2019, /zero carbon/gi], ['NY', 'S06599', 2019, /zero emissions|zero-emission/gi], ['OR', 'HB2021', 2021, /nonemitting|nuclear/gi], ['VA', 'SB851', 2020, /zero.carbon electricity|carbon.free|"zero/gi],
  ['WA', 'SB5116', 2019, /nonemitting electric generation" means|nuclear/gi], ['TN', 'HB946', 2023, /nuclear/gi], ['UT', 'HB241', 2024, /nuclear|clean energy system/gi], ['VT', 'H289', 2024, /nuclear/gi], ['RI', 'H7277', 2022, /nuclear/gi],
  ['VA', 'SB454', 2024, /80 percent|project development costs" means|shall not exceed|annual/gi], ['VA', 'HB1491', 2024, /80 percent|\$125|shall not exceed|project development costs" means/gi], ['WY', 'HB131', 2022, /cost recovery|recover/gi], ['IN', 'SB271', 2022, /construction work in progress|nuclear/gi],
  ['KY', 'SB11', 2017, /nuclear/gi], ['WV', 'SB4', 2022, /nuclear/gi], ['WI', 'AB384', 2016, /nuclear/gi], ['MT', 'HB273', 2021, /nuclear/gi], ['IL', 'HB2473', 2023, /nuclear/gi], ['AK', 'SB177', 2022, /nuclear|microreactor/gi], ['ND', 'HB1221', 2011, /prudence|recover/gi], ['FL', 'H1645', 2024, /nuclear/gi], ['MO', 'SB4', 2025, /construction work in progress|nuclear/gi],
  ['NE', 'LB84', 2021, /nuclear/gi], ['OK', 'SB1535', 2024, /nuclear/gi], ['OH', 'HB308', 2024, /nuclear|green energy/gi], ['SC', 'H3309', 2025, /nuclear[^.]{0,200}(?:cost|rate)|recover/gi],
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
    for (const [a, z] of cuts) { if (used > 4200) break; const s = text.slice(a, Math.min(z, a + 1500)); used += s.length; best.push(s); }
    out.push({ state, bill: b.bill_number, year, status: b.status, title: b.title, last: b.history?.at(-1), page: b.state_link, url: b.url, text: t.state_link, doc: t.type, len: text.length, n: cuts.length, best });
  } catch (e) { out.push({ state, bill, year, err: e.message }); if (e.spent) break; }
}
fs.writeFileSync('older.json', JSON.stringify(out, null, 1));
console.log('WROTE', out.length, 'queries', L.used());
