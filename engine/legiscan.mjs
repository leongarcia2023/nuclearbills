// The few states whose own sites a scraper can't use: some give out their bills only with a key, Illinois turns away
// automated visits, and Pennsylvania's and Georgia's often don't answer GitHub's machines. LegiScan carries all of them.
// Virginia and California are scraped, but don't let their texts be downloaded, so LegiScan lends those (borrowTexts).
// Its free key allows 10,000 queries a month, so this spends them carefully:
//   - one query lists every bill in a session with its title, summary, status and last action
//   - a few full-text searches find the bills whose text mentions nuclear or the energy law around it
//   - a bill's full record and text (two more) are fetched only if it names nuclear, its text mentions it, or Claude
//     has already said it matters, and only when LegiScan says it changed
// The result has the same shape as a scraped state's, so nothing after this knows the difference.
import path from 'node:path';
import { sha, tidy, day, sleep, todayUTC, readJson, writeJson, fmtNumber, billId, daysBetween } from './util.mjs';
import { isNuclear, isResolution, route, scanText, topicsOf } from './rules.mjs';
import { excerpt, fetchText, room, signature, toText, unmark, versions, EXCERPT_V, LONG } from './texts.mjs';
import { reread } from './queue.mjs';

// Which states, how many queries each may spend a night, and when their next session runs. With LENDS that is 270 a night.
// Any other state whose site is down for the night, or didn't get through its list, gets SPARE queries: enough for the
// list and what mentions nuclear. dates: a session whose real dates differ from the calendar years LegiScan gives. Illinois'
// ends the day the next one is sworn in, and the last days in January are when it passes things.
export const LEGISCAN = {
  NY: { nightly: 60, start: '2027-01-06', end: '2028-12-31' }, IL: { nightly: 40, start: '2027-01-13', end: '2029-01-09', dates: { 2025: { start: '2025-01-08', end: '2027-01-12' } } },
  PA: { nightly: 30, start: '2027-01-05', end: '2028-11-30' }, IN: { nightly: 20, start: '2027-01-11', end: '2027-04-29' },
  AR: { nightly: 15, start: '2027-01-11', end: '2027-04-28' }, GA: { nightly: 15, start: '2027-01-11', end: '2028-04-04' },
  DC: { nightly: 10, start: '2027-01-02', end: '2028-12-31' },
};
export const LENDS = { VA: 40, CA: 25, FL: 15 };      // queries a night for texts the state's own site won't give
export const SPARE = 8;
// Two states' bills go by a shorter name at LegiScan: H0011 for Florida's HB 11.
const localNumber = (ST, number) => (ST === 'FL' || ST === 'NC' ? String(number).replace(/^([HS])0*(\d+)$/, '$1B $2') : number);

// Every night the first, and one of the others in turn.
export const NUCLEAR = 'nuclear OR reactor OR reactors OR uranium OR "radioactive waste" OR "fusion energy"';
export const ENERGY = ['"data center" OR "data centers" OR "large load"', '"integrated resource plan" OR "clean energy standard" OR "renewable portfolio standard"', '"power plant" OR "generating facility" OR "electric generation"', '"construction work in progress" OR "baseload" OR "dispatchable" OR "zero emission"'];

const STATUS = { 1: 'introduced', 2: 'passed_one', 3: 'passed_both', 4: 'enacted', 5: 'vetoed', 6: 'failed' };
const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const rows = o => (Array.isArray(o) ? o : Object.entries(o || {}).filter(([k, v]) => /^\d+$/.test(k) && v && typeof v === 'object').map(([, v]) => v));

export function client({ key, limit, get = fetch, gapMs = 250 }) {
  let used = 0;
  const call = async (op, params = {}) => {
    if (used >= limit) throw Object.assign(new Error('the night\u2019s LegiScan queries are used up'), { spent: true });
    const url = `https://api.legiscan.com/?${new URLSearchParams({ key, op, ...params })}`;
    let err;
    for (let i = 0; i < 3; i++) {
      used++;
      try {
        const res = await get(url, { headers: { 'user-agent': 'nuclearbills (leonmgarcia.com/nuclearbills)' }, signal: AbortSignal.timeout(60000) });
        await sleep(gapMs);
        if (res.status >= 500 || res.status === 429) { err = new Error(`LegiScan ${op}: HTTP ${res.status}`); await sleep(gapMs * 8 * (i + 1)); continue; }
        const j = await res.json();
        if (j.status !== 'OK') throw Object.assign(new Error(`LegiScan ${op}: ${tidy(j.alert?.message || 'not OK').slice(0, 160)}`), { fatal: true });
        return j;
      } catch (e) { if (e.fatal) throw e; err = e; await sleep(gapMs * 8 * (i + 1)); }
    }
    throw err;
  };
  return { call, used: () => used };
}

export function sessionOf(s, own) {
  const y = n(s.year_start), special = n(s.special) === 1, name = tidy(s.session_title || s.session_name || s.name);
  const known = special ? null : own?.dates?.[y] || (own?.start.startsWith(String(y)) ? own : null);
  const ord = (/(\d+)(?:st|nd|rd|th)/i.exec(`${s.session_tag} ${name}`) || [])[1] || 1;
  return { id: n(s.session_id), ident: String(s.session_id), key: special ? `${y}s${ord}` : String(y), name, start: known?.start || `${y}-01-01`, end: known?.end || `${n(s.year_end) || y}-12-31`, special, known: Boolean(known?.end) };
}

const stageFrom = (status, session, today, over) => {
  const st = STATUS[n(status)] || 'introduced';
  if (['introduced', 'passed_one'].includes(st) && over) return 'died';      // one that passed both can still be signed
  return st === 'introduced' && session.start > today ? 'prefiled' : st;
};

// The record from the list alone, and from the bill's own page.
export function fromList(ST, m, session, today, over) {
  const num = fmtNumber(localNumber(ST, m.number)), title = tidy(m.title), desc = tidy(m.description);
  const res = isResolution([], num);
  return {
    id: billId(ST.toLowerCase(), session.key, num), ls: true, st: ST, ses: session.key, num, title: title || desc, ...(desc && desc.toLowerCase() !== title.toLowerCase() ? { desc: desc.slice(0, 1200) } : {}), res: res || undefined,
    intro: '', last: m.last_action && day(m.last_action_date) <= today ? { d: day(m.last_action_date), a: tidy(m.last_action) } : null, stage: stageFrom(m.status, session, today, over), acts: m.last_action && day(m.last_action_date) <= today ? [{ d: day(m.last_action_date), a: tidy(m.last_action) }] : [],
    sponsors: [], links: { page: m.url || '' }, topics: topicsOf({ title, desc, resolution: res }),
  };
}
export function fromBill(ST, b, session, today, over) {
  const base = fromList(ST, { ...b, number: b.bill_number, last_action: '', url: b.state_link || b.url }, session, today, over);
  const acts = (b.history || []).map((h, i) => ({ d: day(h.date), a: tidy(h.action), c: /^H|^A/.test(h.chamber || '') ? 'H' : /^S/.test(h.chamber || '') ? 'S' : '', i })).filter(h => h.d && h.a && h.d <= today).sort((x, y) => (x.d === y.d ? x.i - y.i : x.d < y.d ? -1 : 1));
  const texts = [...(b.texts || [])].filter(t => t.doc_id).sort((x, y) => String(x.date).localeCompare(String(y.date)) || n(x.doc_id) - n(y.doc_id));
  const t = texts[texts.length - 1];
  const next = (b.calendar || []).filter(c => /hearing/i.test(c.type || '') && day(c.date) >= today).sort((x, y) => (`${x.date}${x.time}` < `${y.date}${y.time}` ? -1 : 1))[0];
  const sponsors = (b.sponsors || []).map(s => tidy(s.name)).filter(Boolean);
  const last = acts[acts.length - 1];
  return {
    doc: t ? { id: n(t.doc_id), note: tidy(t.type), date: day(t.date), link: t.state_link || '' } : null,
    rec: { ...base, intro: acts[0]?.d || '', last: last ? { d: last.d, a: last.a } : null, acts: acts.slice(-14).reverse().map(({ d, a, c }) => (c ? { d, a, c } : { d, a })), sponsors: sponsors.slice(0, 5), nsp: sponsors.length || undefined, committee: tidy(b.committee?.name) || undefined,
      links: { page: b.state_link || b.url || '', ...(t ? { text: t.state_link || t.url } : {}) }, ver: t ? { n: tidy(t.type), d: day(t.date) } : undefined,
      ...(next ? { hear: { at: `${day(next.date)}${/^\d\d:\d\d/.test(next.time || '') ? `T${next.time.slice(0, 5)}:00` : ''}`, ...(/^\d\d:\d\d/.test(next.time || '') ? {} : { day: true }), what: tidy(next.description || next.type).slice(0, 140), ...(tidy(next.location) ? { where: tidy(next.location).slice(0, 140) } : {}) } } : {}) },
  };
}

// Passages to cut anew: a long bill's that were picked the old way, and those of a bill that is to be read again (want).
export const outdated = (c, want = '') => c?.hit?.from === 'text' && ((c.hit.len > LONG && (c.hit.xv || 1) < EXCERPT_V) || Boolean(want && c.hit.again !== want));

// A bill's text. Texas prints its budget only as a PDF, and LegiScan keeps the web page that says so.
export async function textOf(L, doc, pdf = fetchText) {
  const t = (await L.call('getBillText', { id: doc.id })).text || {};
  const text = t.doc ? await toText(Buffer.from(t.doc, 'base64'), String(t.mime || '').toLowerCase()).catch(() => null) : null;
  if (!/see\s+the PDF for the content/i.test(text || '') || !/\/html\/[^/]+\.htm$/.test(doc.link)) return text;
  return pdf(doc.link.replace('/html/', '/pdf/').replace(/\.htm$/, '.pdf'), { timeoutMs: 180000 }).catch(() => null);
}

// only: the keys of the sessions to cover, when the state's own site has given the rest.
export async function viaLegiscan(ST, { key, own = LEGISCAN[ST], only = null, today = todayUTC(), log = console.log, get, gapMs, cacheDir = 'cache', readings = readJson('data/readings.json', {}) } = {}) {
  const L = client({ key, limit: Number(process.env.NB_QUERIES) || own.nightly, get, gapMs });      // NB_QUERIES: a run by hand, with the month's leftovers
  const file = path.join(cacheDir, `${ST}.json`);
  const cache = { ls: {}, ...(readJson(file) || {}) };
  const result = { st: ST, at: new Date().toISOString(), ok: false, note: '', via: 'legiscan', sessions: [], bills: [], queue: [], hearings: {}, total: 0, texts: { read: 0, failed: 0, left: 0 } };
  const list = rows((await L.call('getSessionList', { state: ST })).sessions).filter(s => n(s.prior) !== 1 && n(s.year_end) >= n(today.slice(0, 4)) - 1);
  const wanted = [], live = new Set();
  for (const raw of list) {
    const session = sessionOf(raw, own);
    if (only && !only.includes(session.key)) continue;
    const over = session.end < today || (n(raw.sine_die) === 1 && !session.known);
    const all = rows((await L.call('getMasterList', { id: session.id })).masterlist).filter(m => m.bill_id != null);
    result.sessions.push({ ident: session.ident, key: session.key, name: session.name, start: session.start, end: session.end, special: session.special, bills: all.length, ok: true, ...(all.length ? {} : { note: session.start > today ? 'not open yet' : 'no bills yet' }) });
    // adjourned some time ago (Indiana's 2026 session): nothing in it moves any more
    const moved = all.map(m => day(m.last_action_date)).filter(d => d && d <= today).sort().pop();
    if (over && daysBetween(!session.known && n(raw.sine_die) === 1 && moved ? moved : session.end, today) > 45) { result.sessions.at(-1).note = 'over'; continue; }
    result.total += all.length;
    if (!all.length) continue;
    // whose text mentions it
    const hits = new Set(cache.ls[`hits-${session.key}`] || []);
    for (const q of [NUCLEAR, ENERGY[Math.floor(Date.parse(today) / 864e5) % ENERGY.length]]) {
      const sr = (await L.call('getSearchRaw', { id: session.id, query: q })).searchresult || {};
      for (const r of rows(sr.results || sr)) if (q === NUCLEAR) hits.add(n(r.bill_id)); else hits.add(-n(r.bill_id));
    }
    cache.ls[`hits-${session.key}`] = [...hits];
    for (const m of all) {
      const rec = fromList(ST, m, session, today, over);
      live.add(rec.id);
      const desc = tidy(m.description), named = isNuclear(rec.title, desc);      // all of it: Illinois' summaries run long
      const way = named ? { to: 'read', p: 1, why: 'its title or summary names nuclear' } : hits.has(n(m.bill_id)) ? { to: 'read', p: 2, why: 'its text mentions nuclear' } : route({ title: rec.title, desc }) || (hits.has(-n(m.bill_id)) ? { to: 'triage', p: 4, why: 'its text is about electric power' } : null);
      const want = reread(readings[rec.id], rec.stage);
      if (way) wanted.push({ m, rec, way, want, session, over, matters: way.p <= 2 || Boolean(want) || ['nuclear', 'affects', 'unsure'].includes(readings[rec.id]?.v) });
    }
  }
  if (!only && own.start > today && !result.sessions.some(s => !s.special && s.key === own.start.slice(0, 4))) result.sessions.push({ ident: '', key: own.start.slice(0, 4), name: `${own.start.slice(0, 4)} session`, start: own.start, end: own.end, bills: 0, ok: true, note: 'not open yet' });
  // the full record and text, for the ones that matter, likeliest first, until the night's queries run out
  const dead = w => Number(['died', 'failed', 'vetoed'].includes(w.rec.stage));
  wanted.sort((a, b) => dead(a) - dead(b) || a.way.p - b.way.p || (String(a.m.last_action_date) < String(b.m.last_action_date) ? 1 : -1));
  let spent = false;
  for (const w of wanted) {
    const id = w.rec.id;
    let c = cache.ls[id];
    if (w.matters && !spent && (c?.hash !== w.m.change_hash || (outdated(c, w.want) && (w.want || !dead(w))))) {
      try {
        const got = fromBill(ST, (await L.call('getBill', { id: w.m.bill_id })).bill, w.session, today, w.over);
        const next = { hash: w.m.change_hash, rec: got.rec, doc: got.doc?.id || 0, hit: c?.hit };
        if (got.doc && (got.doc.id !== c?.doc || outdated(c, w.want))) {
          const text = await textOf(L, got.doc);
          if (text && text.length > 200) {
            const plain = unmark(text), scan = scanText(`${got.rec.title}\n${plain}`), th = sha(plain.replace(/\s+/g, ' '));
            next.hit = { ...versions(c?.hit, th, plain, readings[id]), nuc: scan.nuc, snips: scan.snips, ex: excerpt(text, { maxChars: Math.max(9000, room(w.rec.stage, plain.length, w.want === 'second')) }), ...(w.want ? { again: w.want } : {}), xv: EXCERPT_V, th, sig: signature(plain), len: plain.length, from: 'text', v: got.doc.note };
            result.texts.read++;
          } else { result.texts.failed++; result.texts.error = `no text in LegiScan's copy of ${w.rec.num}`; next.doc = 0; }
        }
        c = cache.ls[id] = next;
      } catch (e) { if (!e.spent) { result.texts.failed++; result.texts.error = tidy(e.message).slice(0, 160); } spent ||= e.spent; if (!e.spent && e.fatal && /key|limit/i.test(e.message)) spent = true; }
    }
    if (w.matters && c?.hash !== w.m.change_hash) result.texts.left++;
    const rec = c?.rec ? { ...c.rec, stage: w.rec.stage, ...(w.rec.last && (!c.rec.last || w.rec.last.d > c.rec.last.d) ? { last: w.rec.last } : {}) } : w.rec;
    const full = `${rec.title}. ${tidy(w.m.description) || rec.desc || ''}`, s = c?.hit || cache.hits?.[id] ? null : scanText(full);
    const hit = c?.hit || cache.hits?.[id] || { nuc: s.nuc, snips: s.snips, ex: excerpt(full, { maxChars: 7000 }), th: sha(full), sig: '', len: full.length, from: 'summary', v: '' };
    if (rec.hear && rec.hear.at.slice(0, 10) < today) delete rec.hear;
    result.bills.push({ ...rec, ...(hit.sig ? { sig: hit.sig } : {}), nuc: hit.nuc || undefined, src: hit.from });
    result.queue.push({ id: rec.id, ...w.way, th: hit.th, from: hit.from, v: hit.v, nuc: hit.nuc, snips: hit.snips, ex: hit.ex, len: hit.len, ...(hit.xv ? { xv: hit.xv } : {}), ...(hit.again ? { again: hit.again } : {}), ...(hit.diff ? { diff: hit.diff } : {}) });
  }
  for (const id of Object.keys(cache.ls)) if (/^[a-z]{2}-/.test(id) && !live.has(id)) delete cache.ls[id];
  writeJson(file, cache);
  result.ok = true; result.queries = L.used(); result.ids = [...live];
  log(`${ST}: ${result.total} bills by way of LegiScan, ${result.bills.length} caught, ${result.texts.read} texts, ${L.used()} queries`);
  return result;
}

// The texts of a scraped state's bills that its own site won't let anyone download. wanted(record) says which bills
// matter by their summary. LegiScan's full-text search adds those whose text mentions nuclear and whose summary doesn't.
// Calls take(record, text, note) for each new text, and for a bill that anew(record) says to read again.
export async function borrowTexts(ST, records, { key, wanted, take, anew = () => false, cache, today = todayUTC(), log = console.log, get, gapMs, nightly = LENDS[ST] || SPARE } = {}) {
  const L = client({ key, limit: nightly, get, gapMs });
  const lent = (cache.lent ||= {});
  const loose = id => (ST === 'FL' ? id.replace(/-([hs])[a-z]*(\d+)$/, '-$1$2') : id);      // LegiScan doesn't say whether Florida's H 11 is a bill or a resolution
  const byId = new Map(records.map(r => [loose(r.id), r]));
  const year = Math.max(...records.map(r => n(r.ses.slice(0, 4))));
  const out = { read: 0, failed: 0, left: 0 };
  let spent = false;
  try {
    // Virginia carries bills over from the even year, and numbers straight on through the odd one
    const list = rows((await L.call('getSessionList', { state: ST })).sessions).filter(s => n(s.special) !== 1 && n(s.year_start) <= year && n(s.year_start) >= year - (ST === 'VA' ? 1 : 0)).sort((a, b) => n(b.year_start) - n(a.year_start));
    const found = new Map(), nuclear = new Set();
    for (const raw of list) {
      const all = rows((await L.call('getMasterList', { id: n(raw.session_id) })).masterlist).filter(m => m.bill_id != null);
      const sr = all.length ? (await L.call('getSearchRaw', { id: n(raw.session_id), query: NUCLEAR })).searchresult || {} : {};
      for (const r of rows(sr.results || sr)) nuclear.add(n(r.bill_id));
      for (const m of all) { const id = loose(billId(ST.toLowerCase(), String(year), fmtNumber(m.number))); if (byId.has(id) && !found.has(id)) found.set(id, m); }
    }
    const todo = [...found].map(([id, m]) => ({ r: byId.get(id), m, hit: nuclear.has(n(m.bill_id)) })).filter(x => anew(x.r) || ((x.hit || wanted(x.r)) && lent[x.r.id]?.hash !== x.m.change_hash))
      .sort((a, b) => Number(b.hit) - Number(a.hit) || (String(a.m.last_action_date) < String(b.m.last_action_date) ? 1 : -1));
    for (const { r, m } of todo) {
      if (spent) { out.left++; continue; }
      try {
        const doc = [...((await L.call('getBill', { id: m.bill_id })).bill.texts || [])].filter(t => t.doc_id).sort((x, y) => String(x.date).localeCompare(String(y.date)) || n(x.doc_id) - n(y.doc_id)).pop();
        if (doc && (anew(r) || lent[r.id]?.doc !== n(doc.doc_id))) {
          const text = await textOf(L, { id: n(doc.doc_id), link: doc.state_link || '' });
          if (text && text.length > 200) { take(r, text, tidy(doc.type)); out.read++; } else { out.failed++; out.error = `no text in LegiScan's copy of ${r.num}`; }
        }
        lent[r.id] = { hash: m.change_hash, doc: n(doc?.doc_id) };
      } catch (e) { if (e.spent) { spent = true; out.left++; } else { out.failed++; out.error = tidy(e.message).slice(0, 160); if (e.fatal && /key|limit/i.test(e.message)) spent = true; } }
    }
  } catch (e) { out.error = tidy(e.message).slice(0, 160); }
  for (const id of Object.keys(lent)) if (!byId.has(loose(id))) delete lent[id];
  log(`${ST}: borrowed ${out.read} texts from LegiScan${out.left ? `, ${out.left} left for another night` : ''}, ${L.used()} queries${out.error ? ` (${out.error})` : ''}`);
  return out;
}
