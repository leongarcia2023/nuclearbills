// One time: laws from before 2025 that bear on who pays a reactor's early costs, on whether nuclear counts as clean, and on money for reactors.
import fs from 'node:fs';
import { client, rows, textOf } from './legiscan.mjs';
import { CODES } from './states.mjs';
const L = client({ key: process.env.LEGISCAN_API_KEY, limit: 900 });
const found = new Map(), why = (r, q) => { if (r.state === 'US' || String(r.last_action_date) >= '2025-01-01') return; const x = found.get(r.bill_id) || { ...r, q: [] }; if (!x.q.includes(q)) x.q.push(q); found.set(r.bill_id, x); };
const CLEAN = '("clean energy" OR "carbon-free" OR "carbon free" OR "zero-carbon" OR "zero carbon" OR "zero-emission" OR "clean electricity" OR "green energy" OR "carbon neutral" OR "nonemitting" OR "non-emitting")';
async function search(state, query, tag, pages = 8) {
  for (let page = 1; page <= pages; page++) {
    const sr = (await L.call('getSearch', { state, query: `${query} AND status:passed`, year: 1, page })).searchresult, r = rows(sr);
    r.forEach(x => why(x, tag));
    if (page === 1) console.log('SEARCH', state, tag, sr.summary?.count);
    if (page >= Number(sr.summary?.page_total || 0)) break;
  }
}
const go = (st, q, tag, pages) => search(st, q, tag, pages).catch(e => { if (e.spent) throw e; console.log('SEARCH FAILED', st, q.slice(0, 60), e.message); });
await go('ALL', 'nuclear AND "construction work in progress"', 'early');
for (const p of ['early site permit', 'preconstruction costs', 'pre-construction costs', 'project development costs', 'combined operating license', 'advance recovery', 'baseload generating']) await go('ALL', `nuclear AND "${p}"`, 'early', 3);
for (const p of ['small modular reactor', 'small modular reactors', 'small modular nuclear', 'advanced nuclear', 'advanced reactor', 'advanced reactors', 'microreactor', 'nuclear energy development', 'nuclear power plant construction']) await go('ALL', `"${p}"`, 'new', 3);
for (const st of CODES) for (const p of ['"clean energy"', '("carbon-free" OR "zero-carbon")']) await go(st, `nuclear AND ${p}`, 'clean', 1);
// the clean energy laws themselves, some of which never say nuclear
const KNOWN = { CA: ['SB100 2018'], CO: ['SB236 2019'], CT: ['SB10 2022', 'HB5202 2022'], IL: ['SB2408 2021', 'HB2473 2023'], MA: ['S9 2021'], MD: ['SB528 2022'], ME: ['LD1494 2019'], MI: ['SB271 2023'], MN: ['SF4 2023', 'HF7 2023'], MT: ['HB273 2021'], NC: ['H951 2021', 'S678 2023'], NM: ['SB489 2019'], NV: ['SB358 2019'], NY: ['S06599 2019'], OR: ['HB2021 2021'], VA: ['SB851 2020', 'SB454 2024', 'HB1491 2024'], WA: ['SB5116 2019'], WV: ['SB4 2022'], KY: ['SB11 2017', 'SB198 2024'], WI: ['AB384 2015'], IN: ['SB271 2022', 'SB176 2023'], WY: ['HB0131 2022'], AK: ['SB177 2022'], NE: ['LB1100 2022'], TN: ['HB946 2023', 'SB2091 2024'], UT: ['HB0241 2024'], ID: ['H0096 2023'], OH: ['HB308 2023', 'HB33 2023'], MO: ['HB1804 2024'], GA: ['SB31 2009'], NH: ['HB543 2022'], RI: ['H7585 2024'] };
for (const [st, list] of Object.entries(KNOWN)) for (const x of list) {
  const [bill, year] = x.split(' ');
  try { const sr = (await L.call('getSearch', { state: st, bill, year })).searchresult, r = rows(sr); if (r[0]) { r[0].state = r[0].state || st; why(r[0], 'known'); } else console.log('NONE', st, x); } catch (e) { console.log('KNOWN', st, x, e.message); }
}
console.log('FOUND', found.size, 'queries', L.used());
const all = [...found.values()].filter(x => !/resolution/i.test(x.title.slice(0, 30)) && !/^(?:H?S?C?J?M?R|HM|SM|HJR|SJR|HCR|SCR|HR|SR|ACR|AR|SCM|HCM|HJM|SJM)\d/.test(x.bill_number));
// likeliest first: named ones, then the ones two searches agree on, then newest
all.sort((a, b) => Number(b.q.includes('known')) - Number(a.q.includes('known')) || b.q.length - a.q.length || (a.last_action_date < b.last_action_date ? 1 : -1));
const NUKE = /\bnuclear\b(?! (?:medicine|family|material safety|weapon|incident|attack|density))/i;
const CL = /clean(?:er)? (?:energy|electric|power|resource|generation|firm)|carbon[- ]free|zero[- ]carbon|zero[- ]emission|non-?emitting|green energy|carbon neutral|renewable energy/i;
const EA = /construction work in progress|pre-?construction|early site permit|project development costs|before (?:the )?(?:plant|facility|unit)[^.]{0,40}(?:operation|service)|combined (?:operating )?license|cost recovery|recover[^.]{0,80}costs?|allowance for funds used/i;
const MO = /\bgrants?\b|\bloans?\b|appropriat|tax credit|exempt|fund\b/i;
const out = [];
for (const x of all) {
  if (L.used() > 860) { console.log('STOPPED at', out.length); break; }
  try {
    const b = (await L.call('getBill', { id: x.bill_id })).bill;
    if (Number(b.status) !== 4 && !x.q.includes('known')) continue;
    const t = [...(b.texts || [])].filter(t => t.doc_id).sort((p, q) => String(p.date).localeCompare(String(q.date)) || p.doc_id - q.doc_id).pop();
    const text = t ? await textOf(L, { id: t.doc_id, link: t.state_link || '' }).catch(() => '') : '';
    const paras = String(text || '').replace(/[ \t]+/g, ' ').split(/\n\s*\n|(?<=[.;])\s*\n/).map(p => p.replace(/\s+/g, ' ').trim()).filter(p => p.length > 25);
    const pick = [];
    paras.forEach((p, i) => {
      const near = `${paras[i - 1] || ''} ${p} ${paras[i + 1] || ''}`, n = NUKE.test(p);
      let s = 0;
      if (n && CL.test(p)) s += /\bmeans\b|includ|defin|eligib|qualif/i.test(near) ? 6 : 3;
      if (n && EA.test(p)) s += 6; else if (n && EA.test(near)) s += 3;
      if (n && MO.test(p)) s += 3;
      if (n && /not (?:be )?(?:construct|approv|issue)|moratorium|repeal/i.test(p)) s += 2;
      if (!n && CL.test(p) && /\bmeans\b/i.test(p)) s += 3;
      if (s) pick.push([s, i, p]);
    });
    pick.sort((a, c) => c[0] - a[0] || a[1] - c[1]);
    const best = []; let used = 0;
    for (const [s, i, p] of pick) { const c = p.length > 900 ? (() => { const at = Math.max(0, p.search(NUKE) - 350); return `${at ? '... ' : ''}${p.slice(at, at + 900)} ...`; })() : p; if (used + c.length > 2600) continue; used += c.length; best.push([i, s, c]); if (best.length >= 6) break; }
    out.push({ st: b.state, num: b.bill_number, yr: b.session?.year_start, ye: b.session?.year_end, status: b.status, title: b.title, desc: String(b.description || '').slice(0, 300), last: `${b.history?.at(-1)?.date} ${b.history?.at(-1)?.action}`.slice(0, 120), url: b.url, page: b.state_link, text: t?.state_link || '', len: String(text || '').length, q: x.q, top: pick[0]?.[0] || 0, best: best.sort((a, c) => a[0] - c[0]).map(([, s, c]) => [s, c]) });
  } catch (e) { if (e.spent) break; console.log('ERR', x.state, x.bill_number, e.message); }
}
fs.writeFileSync('older.json', JSON.stringify(out, null, 1));
console.log('WROTE', out.length, 'queries', L.used());
