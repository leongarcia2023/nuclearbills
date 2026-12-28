// The sessions that are over. Most legislatures sit for a few months, so for much of the year a state's last session
// says more about it than the next one. This goes back to January 2025, by way of LegiScan (look-back.yml, by hand and
// once a month for late signatures):
//   node engine/past.mjs            every state
//   node engine/past.mjs WI MN      only these
// Of a finished session it keeps less than the nightly pass does of a live one: every bill whose title or summary names
// nuclear, and among those that passed, the ones whose text mentions it or whose summary touches the energy law around it.
// The state budget's text is always looked through, in case LegiScan's search missed it (it has only a stub of Texas's).
// Of the ones that died, it also takes energy bills whose text mentions nuclear, DEAD more for each state every time it runs.
// Of a session that began before 2025 and ended after (New Jersey's), only what has been signed since January 2025.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES } from './states.mjs';
import { sha, tidy, day, todayUTC, readJson, writeJson, daysBetween } from './util.mjs';
import { isNuclear, route, scanText, titledBudget } from './rules.mjs';
import { excerpt, room, signature, unmark, EXCERPT_V } from './texts.mjs';
import { client, rows, sessionOf, fromList, fromBill, outdated, textOf, NUCLEAR, ENERGY } from './legiscan.mjs';
import { reread } from './queue.mjs';

export const SINCE = 2025;
export const DEAD = 12;
// Where the calendar LegiScan gives is wrong in a way that matters. Massachusetts passes bills in informal sessions up
// to the day the next legislature is sworn in.
const DATES = { MA: { 2025: { start: '2025-01-01', end: '2027-01-05' } } };
const n = v => Number(v) || 0;

export async function lookBack(ST, { key, limit = 500, today = todayUTC(), status = readJson('data/status.json', {}), readings = readJson('data/readings.json', {}), log = console.log, get, gapMs, cacheDir = 'cache', pdf } = {}) {
  const L = client({ key, limit, get, gapMs });
  const file = path.join(cacheDir, `past-${ST}.json`), old = readJson(file) || {}, cache = {};
  const nightly = new Set((status[ST]?.sessions || []).filter(s => s.bills && s.note !== 'over').map(s => s.key));
  const out = { st: ST, at: new Date().toISOString(), sessions: [], bills: [], queue: [], texts: { read: 0, failed: 0, left: 0 } };
  const list = rows((await L.call('getSessionList', { state: ST })).sessions).filter(s => n(s.year_end) >= SINCE && n(s.year_start) <= n(today.slice(0, 4)));
  const want = [];
  for (const raw of list) {
    const session = sessionOf(raw, { start: '', dates: DATES[ST] });
    if (nightly.has(session.key) || session.start > today) continue;
    const all = rows((await L.call('getMasterList', { id: session.id })).masterlist).filter(m => m.bill_id != null);
    if (!all.length) continue;
    const moved = all.map(m => day(m.last_action_date)).filter(d => d && d <= today).sort().pop() || session.start;
    // over: LegiScan says so, its last year is, or nothing in it has moved for two months
    const over = session.known ? session.end < today : n(raw.sine_die) === 1 || session.end < today || daysBetween(moved, today) > 60;
    const years = `${n(raw.year_start)}${n(raw.year_end) > n(raw.year_start) ? `-${String(raw.year_end).slice(2)}` : ''}${session.special ? ' special' : ''}`;
    const early = n(raw.year_start) < SINCE;
    out.sessions.push({ key: session.key, name: session.name, start: session.start, end: over && moved < session.end ? moved : session.end, years, bills: all.length, ...(session.special ? { special: true } : {}), ...(early ? { laws: true } : {}) });
    const find = async q => new Set(rows((({ searchresult: r }) => r?.results || r)(await L.call('getSearchRaw', { id: session.id, query: q }))).map(r => n(r.bill_id)));
    const nuclear = await find(NUCLEAR), power = new Set([...await find(ENERGY[0]), ...await find(ENERGY[1])]);
    for (const m of all) {
      const rec = fromList(ST, m, session, today, over), desc = tidy(m.description);
      const passed = ['enacted', 'passed_both'].includes(rec.stage) || (!over && rec.stage === 'passed_one');
      if (early && (rec.stage !== 'enacted' || day(m.last_action_date) < `${SINCE}-01-01`)) continue;
      const named = isNuclear(rec.title, desc), hit = nuclear.has(n(m.bill_id));
      const way = named ? { to: 'read', p: 1, why: 'its title or summary names nuclear' } : !passed ? (hit && route({ title: rec.title, desc }) ? { to: 'triage', p: 3, why: 'its text mentions nuclear', dead: true } : null)
        : hit ? { to: 'triage', p: 3, why: 'its text mentions nuclear' } : route({ title: rec.title, desc }) || (power.has(n(m.bill_id)) ? { to: 'triage', p: 4, why: 'its text is about electric power' } : null);
      // the budget goes no further unless its text turns out to name nuclear
      const budget = !way && passed && titledBudget(rec.title) ? { to: 'read', p: 2, why: 'it is the state budget', budget: true } : null;
      // a law Claude found to matter, or couldn't judge, from its summary alone gets its text the next time round
      const open = readings[rec.id]?.from === 'summary' && ['nuclear', 'affects', 'unsure'].includes(readings[rec.id].v), anew = reread(readings[rec.id], rec.stage);
      if (way || budget) want.push({ m, rec, desc, way: way || budget, anew, session, over, text: Boolean(way?.dead || budget || anew) || (passed && (named || hit || open)) });
    }
  }
  want.sort((a, b) => a.way.p - b.way.p || (a.way.dead ? 1 : 0) - (b.way.dead ? 1 : 0) || (a.way.dead ? (a.m.last_action_date < b.m.last_action_date ? 1 : a.m.last_action_date > b.m.last_action_date ? -1 : 0) : 0) || (a.rec.id < b.rec.id ? -1 : 1));
  let spent = false, dead = 0;
  for (const w of want) {
    const id = w.rec.id;
    let c = old[id];
    if (w.way.dead) {
      if (!c && (spent || dead >= DEAD)) { out.later = (out.later || 0) + 1; continue; }
      if (!c) dead++;
      delete w.way.dead;
    }
    if (w.text && !spent && (c?.hash !== w.m.change_hash || outdated(c, w.anew))) {
      const had = c?.hit && { doc: c.doc, hit: c.hit };
      try {
        const got = fromBill(ST, (await L.call('getBill', { id: w.m.bill_id })).bill, w.session, today, w.over);
        c = { hash: w.m.change_hash, rec: got.rec, doc: got.doc?.id || 0, hit: c?.doc === got.doc?.id && !outdated(c, w.anew) ? c?.hit : undefined };
        if (got.doc && !c.hit) {
          const text = await textOf(L, got.doc, pdf);
          if (text && text.length > 200) {
            const plain = unmark(text), scan = scanText(`${got.rec.title}\n${plain}`);
            c.hit = { nuc: scan.nuc, snips: scan.snips, ex: excerpt(text, { maxChars: room(w.rec.stage, plain.length, w.anew === 'second'), head: 600 }), ...(w.anew ? { again: w.anew } : {}), xv: EXCERPT_V, th: sha(plain.replace(/\s+/g, ' ')), sig: signature(plain), len: plain.length, from: 'text', v: got.doc.note, way: route({ title: got.rec.title, desc: w.desc, scan }) };
            out.texts.read++;
          } else { out.texts.failed++; out.texts.error = `no text in LegiScan's copy of ${w.rec.num}`; }
        }
        if (!c.hit && had?.doc === c.doc) c.hit = had.hit;      // the old passages are better than none
      } catch (e) { if (e.spent) spent = true; else { out.texts.failed++; out.texts.error = tidy(e.message).slice(0, 160); if (e.fatal && /key|limit/i.test(e.message)) spent = true; } }
    }
    if (c) cache[id] = c;
    if (w.text && !c?.hit) out.texts.left++;
    // once the text is here it says better than the search does whether nuclear is really in it
    const way = w.way.p === 1 ? w.way : c?.hit ? c.hit.way || (readings[id] ? w.way : null) : w.way.budget ? null : w.way;
    if (!way) continue;
    const rec = c?.rec ? { ...c.rec, stage: w.rec.stage } : w.rec;
    const full = `${rec.title}. ${w.desc}`, s = c?.hit ? null : scanText(full);
    const hit = c?.hit || { nuc: s.nuc, snips: s.snips, ex: full.slice(0, 2400), th: sha(full), sig: '', len: full.length, from: 'summary', v: '' };
    out.bills.push({ ...rec, ...(rec.intro ? {} : { first: true }), ...(hit.sig ? { sig: hit.sig } : {}), nuc: hit.nuc || undefined, src: hit.from });
    out.queue.push({ id, ...way, th: hit.th, from: hit.from, v: hit.v, nuc: hit.nuc, snips: hit.snips, ex: hit.ex, len: hit.len, ...(hit.xv ? { xv: hit.xv } : {}), ...(hit.again ? { again: hit.again } : {}) });
  }
  writeJson(file, cache);
  out.queries = L.used();
  log(`${ST}: ${out.sessions.map(s => `${s.years} ${s.bills} bills`).join(', ') || 'nothing to look back on'}. ${out.bills.length} kept, ${out.texts.read} texts${out.texts.left ? `, ${out.texts.left} without one` : ''}${out.later ? `, ${out.later} dead ones for next time` : ''}, ${out.queries} queries`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv.slice(2).join(',').toUpperCase().split(/[\s,]+/).filter(Boolean), todo = CODES.filter(c => !only.length || only.includes(c));
  const key = process.env.LEGISCAN_API_KEY;
  if (!key) { console.error('This needs LEGISCAN_API_KEY.'); process.exit(2); }
  let failed = 0, queries = 0;
  await Promise.all([1, 2, 3].map(async () => {
    for (let ST; (ST = todo.shift());) {
      try { const r = await lookBack(ST, { key }); queries += r.queries; writeJson(path.join('out', `${ST}.json`), r); } catch (e) { failed++; console.log(`${ST}: FAILED ${tidy(e.message).slice(0, 200)}`); }
    }
  }));
  console.log(`${queries} queries${failed ? `, ${failed} states failed` : ''}`);
  if (failed > 5) process.exit(1);
}
