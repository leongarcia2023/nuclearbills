// The night's second step: every state's results into one snapshot, with Claude's readings applied.
//   node engine/merge.mjs        reads out/*.json and data/, writes data/ and queue/
//   node engine/merge.mjs past   the same, when out/ holds finished sessions (past.mjs)
//
// data/bills.json     every tracked bill, one per line
// data/changes.json   what happened to them, the last 45 days
// data/status.json    when each state was last checked, and how it went
// data/readings.json  Claude's verdict on every bill it has read, including the ones it ruled out
// queue/              what is waiting to be read, for the reader (pushed to its own branch, not kept in history)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, STATES } from './states.mjs';
import { todayUTC, readJson, writeJson, writeLines, daysBetween, addDays } from './util.mjs';
import { diff, event, sortBills } from './bills.mjs';
import { similarity, LONG } from './texts.mjs';
import { TOPICS, route, titledBudget } from './rules.mjs';
import { reread, writeQueue, LAWS } from './queue.mjs';

export const KEEP_DAYS = 45;          // changes kept on the page
const KEEP_YEARS = 2;                 // how long a finished session's bills stay: through the second year after it began. Laws stay for good

export function load(dir = 'data') {
  return {
    bills: readJson(path.join(dir, 'bills.json'), []), changes: readJson(path.join(dir, 'changes.json'), []),
    status: readJson(path.join(dir, 'status.json'), {}), readings: readJson(path.join(dir, 'readings.json'), {}),
  };
}

// The part of a reading that the page shows.
const shown = r => ({ h: r.h || undefined, s: r.s || undefined, w: r.w || undefined, e: r.e, i: r.i || undefined, q: r.q || undefined, o: r.o?.length ? r.o : undefined, chs: r.chs?.length ? r.chs : undefined, c: r.c === 'low' ? 'low' : undefined, at: r.at, from: r.from === 'summary' ? 'summary' : undefined });

// A reading decides whether a bill is on the page. Without one, only a bill whose title or summary names nuclear is.
export function tierOf(item, reading) {
  if (reading) {
    if (reading.v === 'nuclear') return 'core';
    if (reading.v === 'affects') return reading.e === 'neutral' && reading.i === 1 && reading.c === 'low' ? null : 'indirect';      // a shrug isn't worth a reader's time
    // Worth showing while it can still turn out to matter. A law always can, if its title names nuclear or if a second
    // reader couldn't tell either. Any other unsure law gets that second reading first (reread in queue.mjs).
    if (reading.v === 'unsure') {
      if (item.p === 1) return ['vetoed', 'failed', 'died'].includes(item.stage) ? null : 'core';
      return reading.second && LAWS.includes(item.stage) ? 'indirect' : null;
    }
    return null;
  }
  return item.p === 1 ? 'core' : null;
}

// Does the bill need reading (again)? A new version whose wording is nearly the same keeps the reading it has.
export function needsReading(item, sig, reading) {
  if (!reading) return true;
  if (item.again && item.again === reread(reading, item.stage)) return true;      // its passages have been cut anew for this
  if (reading.th === item.th) return item.len > LONG && (reading.v !== 'no' || item.p <= 2) && (item.xv || 1) > (reading.xv || 1);      // the same text, but better passages from it
  if (item.diff && reading.v !== 'no') return true;      // an amendment, and Claude says what it changed
  if (reading.from === 'summary' && item.from === 'text') return reading.v !== 'no' || item.p <= 2;
  if (reading.from === 'text' && item.from === 'summary') return false;
  if (item.from === 'text' && reading.sig && sig && similarity(reading.sig, sig) >= 0.88 && (reading.nuc || 0) === (item.nuc || 0)) return false;
  return true;
}

// What the queue says of a bill. One that is read again was screened before, so it goes straight to a reader.
const waiting = (item, b, reading) => item && { ...item, ...(item.again ? { to: 'read' } : {}), ...(item.diff && reading?.h ? { to: 'read', was: { h: reading.h, s: reading.s } } : {}), st: b.st, num: b.num, title: b.title, desc: b.desc, stage: b.stage, res: b.res, sig: b.sig, last: b.last };

// On a night LegiScan stands in for a state's own site, its record is thinner and words every action its own way. So
// the record from the site stays, and only what has happened since is added.
const RANK = { prefiled: 0, introduced: 1, passed_one: 2, passed_both: 3, enacted: 4, vetoed: 4, failed: 4, died: 4 };
export function settle(p, b) {
  const { tier, seen, read, twins, kin, like, gone, ...old } = p;
  return { ...old, ...(RANK[b.stage] > RANK[p.stage] ? { stage: b.stage } : {}), ...(b.last?.d > (p.last?.d || '') ? { last: b.last, acts: [{ ...b.last, ls: true }, ...(p.acts || [])].slice(0, 14) } : {}), ...(b.hear ? { hear: b.hear } : {}) };
}

// Two runs can overlap, because one slow state holds up its whole run. A result never replaces a good one scraped
// after it. If the later pass failed, an earlier one that finished is still the best there is.
export const newest = (states, status) => Object.fromEntries(Object.entries(states).filter(([st, r]) => !((r.ok ? status[st]?.last : status[st]?.tried) > r.at)));

export function merge({ states, prev, today }) {
  const status = { ...prev.status };
  const readings = prev.readings;
  const before = new Map(prev.bills.map(b => [b.id, b]));
  const next = new Map();
  const queue = [];
  for (const st of CODES) {
    const r = states[st];
    const old = prev.bills.filter(b => b.st === st);
    const was = status[st] || {};
    if (!r) { old.forEach(b => next.set(b.id, b)); continue; }
    status[st] = {
      tried: r.at, ok: r.ok, ...(r.note ? { note: r.note } : {}), ...(r.waiting ? { waiting: r.waiting } : {}),
      last: r.ok ? r.at : was.last, bills: r.total || was.bills || 0, sessions: r.sessions?.length ? r.sessions.map(({ key, ident, name, start, end, special, bills, note }) => ({ key, ident, name, start, end, ...(special ? { special } : {}), bills, ...(note ? { note } : {}) })) : was.sessions || [],
      texts: r.texts, ...(r.minutes != null ? { min: r.minutes } : {}), ...(r.via ? { via: r.via } : {}), ...(r.filled ? { part: true } : {}), ...(r.lent ? { lent: true } : {}), ...(was.past ? { past: was.past } : {}),
    };
    const items = new Map((r.queue || []).map(q => [q.id, q]));
    // A two-year session in its last three weeks: whatever hasn't passed is about to die. Still worth reading is what the
    // look back keeps of a finished one: what names nuclear, what passed, and energy bills with nuclear in their text.
    const fading = new Set((r.sessions || []).filter(s => s.end && s.start && daysBetween(today, s.end) <= 21 && daysBetween(s.start, today) > 300).map(s => s.key));
    const past = (b, item) => fading.has(b.ses) && (item?.p ?? 9) > 1 && !['passed_both', 'enacted'].includes(b.stage) && !(item?.p <= 3 && item.nuc && route({ title: b.title, desc: b.desc || '' }));
    // On a state's first night everything is new to the tracker. An undated bill found then isn't called new.
    if (!was.last) for (const b of r.bills || []) if (!b.intro) b.first = true;
    const found = new Set();
    for (const x of r.bills || []) {
      const p = before.get(x.id), lean = x.ls && p && !p.ls;
      const b = lean ? settle(p, x) : x, reading = readings[b.id] && !readings[b.id].stale ? readings[b.id] : null, item = waiting(items.get(x.id), b, reading);
      if (!reading && past(b, item)) continue;
      if (item && needsReading(item, b.sig, reading) && !(lean && reading && item.from === 'summary')) queue.push(item);
      const tier = tierOf(item || { p: 1 }, reading);
      if (!tier) continue;
      found.add(b.id);
      const rec = { ...b, tier, seen: p?.seen || today, ...(p?.first && !b.intro ? { first: true } : {}) };
      if (reading) { rec.read = shown(reading); if (reading.t?.length) rec.topics = [...new Set([...(b.res ? ['resolution'] : []), ...reading.t])]; }
      if (rec.hear && rec.hear.at.slice(0, 10) < today) delete rec.hear;
      next.set(b.id, clean(rec));
    }
    // A bill that was here and wasn't scraped this time: a pass that ended early, or a session no longer current.
    const current = new Set((r.sessions || []).filter(s => s.note !== 'over').map(s => s.key));
    for (const b of old) {
      if (found.has(b.id) || next.has(b.id)) continue;
      if ((r.bills || []).some(x => x.drafts?.includes(b.id))) continue;                       // a draft, now filed as a bill
      const reading = readings[b.id];
      if (reading && tierOf({ p: 1 }, reading) === null) continue;                          // read since, and ruled out
      if (r.ok && !r.standIn && !r.filled?.includes(b.ses) && current.has(b.ses) && !(r.bills || []).some(x => x.id === b.id) && r.total > 0) {   // withdrawn, or renumbered
        if (daysBetween(b.gone || today, today) > 10) continue;
        next.set(b.id, { ...b, gone: b.gone || today }); continue;
      }
      if (b.stage !== 'enacted' && Number(today.slice(0, 4)) - Number(b.ses.slice(0, 4)) > KEEP_YEARS) continue;
      next.set(b.id, b.hear && b.hear.at.slice(0, 10) < today ? (({ hear, ...x }) => x)(b) : b);
    }
  }
  const bills = sortBills([...next.values()]);
  linkTwins(bills);
  const events = diff(prev.bills, bills, today).map(e => ({ on: today, ...e }));
  return { bills, status, queue, events };
}

// Finished sessions, from past.mjs. None of it is news, so there are no events, and nothing else about a state changes.
export function addPast({ states, prev, today }) {
  const bills = new Map(prev.bills.map(b => [b.id, b])), status = { ...prev.status }, queue = [];
  for (const [st, r] of Object.entries(states)) {
    status[st] = { ...status[st], past: { ...status[st]?.past, ...Object.fromEntries((r.sessions || []).map(({ key, ...s }) => [key, s])) } };
    const items = new Map((r.queue || []).map(q => [q.id, q]));
    for (const x of r.bills || []) {
      const p = bills.get(x.id), b = x.ls && p && !p.ls ? settle(p, x) : x, item = waiting(items.get(b.id), b);
      const reading = prev.readings[b.id] && !prev.readings[b.id].stale ? prev.readings[b.id] : null;
      if (item && needsReading(item, b.sig, reading)) queue.push(item);
      const tier = tierOf(item || { p: 1 }, reading);
      if (!tier) { bills.delete(b.id); continue; }
      const rec = { ...b, tier, seen: p?.seen || today };
      if (reading) { rec.read = shown(reading); if (reading.t?.length) rec.topics = [...new Set([...(b.res ? ['resolution'] : []), ...reading.t])]; }
      bills.set(b.id, clean(rec));
    }
  }
  const all = sortBills([...bills.values()]);
  linkTwins(all);
  return { bills: all, status, queue };
}

const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

// Two bills in one legislature that share most of their wording can be the same bill, as a companion in the other chamber
// is. Or they reprint the same long section of law, each with a change of its own: Virginia's HB 1175 and HB 503 share 94%
// of their words and have nothing to do with each other, and HB 369 and HB 565 even have the same title. So two of three
// have to agree: the titles, the wording, and what Claude says they do. In December 2026 that sorted all 148 pairs rightly
// but one, two years' budgets, which are never the same bill.
const PLAIN = /^(the|and|for|relating|act|bill|concerning|certain|provides?|provisions|with|that|other|state)$/;
const plainWords = s => new Set((String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(w => !PLAIN.test(w)));
function alike(a, b) {
  const x = plainWords(a), y = plainWords(b), n = [...x].filter(w => y.has(w)).length;
  return n ? n / (x.size + y.size - n) : 0;
}
const sameBill = (a, b, s) => [alike(a.title, b.title) >= 0.6, s >= 0.85, alike(a.read?.h, b.read?.h) >= 0.4 || alike(a.read?.q, b.read?.q) >= 0.7].filter(Boolean).length > 1;
const yearOf = b => (b.intro || b.last?.d || '').slice(0, 4);

// Near-copies: the same bill (twins), a change to the same law (kin). In another state it's language on the move,
// model legislation or one legislature borrowing another's law, which is worth knowing early. A borrowed bill gets
// rewritten on the way, so it takes far less to count: New York's A 10027 shares 19% of its wording with Texas's HB 14 and
// has every definition in it. Of all the pairs read by December 2026, the seven above 10% each shared whole sentences.
// Below that it was a stock definition or nothing. The closest come first.
const TWIN = 0.72, LIKE = 0.1;
export function linkTwins(bills) {
  const withSig = bills.filter(b => b.sig), like = new Map();
  for (const b of bills) { delete b.twins; delete b.kin; delete b.like; }
  const add = (a, b, s) => like.set(a, [...(like.get(a) || []), { id: b.id, s }]);
  for (let i = 0; i < withSig.length; i++) {
    for (let j = i + 1; j < withSig.length; j++) {
      const a = withSig[i], b = withSig[j];
      if (a.st === b.st && a.ses !== b.ses) continue;
      const s = similarity(a.sig, b.sig);
      if (a.st !== b.st) { if (s >= LIKE) { add(a, b, s); add(b, a, s); } continue; }
      if (s < TWIN || (titledBudget(a.title) && yearOf(a) !== yearOf(b))) continue;
      const kind = sameBill(a, b, s) ? 'twins' : 'kin';
      (a[kind] ||= []).push(b.id); (b[kind] ||= []).push(a.id);
    }
  }
  for (const [b, found] of like) b.like = found.sort((x, y) => y.s - x.s).map(x => x.id);
}

// Applying a night's readings to the snapshot, without a new scrape.
export function applyReadings({ prev, items, today }) {
  const byId = new Map(prev.bills.map(b => [b.id, b]));
  for (const it of items) {
    const reading = prev.readings[it.id];
    if (!reading) continue;
    const tier = tierOf(it, reading);
    const b = byId.get(it.id) || it.rec;
    if (!tier) { byId.delete(it.id); continue; }
    if (!b) continue;
    const rec = { ...b, tier, seen: b.seen || today, read: shown(reading) };
    if (reading.t?.length) rec.topics = [...new Set([...(b.res ? ['resolution'] : []), ...reading.t])];
    byId.set(it.id, clean(rec));
  }
  const bills = sortBills([...byId.values()]);
  linkTwins(bills);
  return bills;
}

export function save({ bills, changes, status, readings }, dir = 'data') {
  writeLines(path.join(dir, 'bills.json'), bills);
  writeLines(path.join(dir, 'changes.json'), changes);
  writeJson(path.join(dir, 'status.json'), status, true);
  writeLines(path.join(dir, 'readings.json'), readings);
  writeJson(path.join(dir, 'topics.json'), TOPICS.map(({ id, label }) => ({ id, label })), true);
}

// Two passes on one day fold into one event per bill.
export function addChanges(old, events, today) {
  const out = old.filter(e => e.on >= addDays(today, -KEEP_DAYS));
  for (const e of events) {
    const same = out.find(x => x.on === e.on && x.id === e.id);
    if (!same) { out.push(e); continue; }
    const seen = new Set((same.acts || []).map(a => a.d + a.a));
    Object.assign(same, { ...e, kind: same.kind === 'new' ? 'new' : e.kind, was: same.was || e.was, acts: [...(e.acts || []).filter(a => !seen.has(a.d + a.a)), ...(same.acts || [])].slice(0, 8) });
    if (!same.was) delete same.was;
  }
  return out.sort((a, b) => (a.on === b.on ? (a.id < b.id ? -1 : 1) : a.on < b.on ? 1 : -1));
}

// A run that covers only some states, or in which one fails, must not push the other states' unread bills off the list.
// Nor may a session that has dropped off its state's list, with whatever in it was still waiting.
export function carry(before, states, queue, readings) {
  const have = new Set(queue.map(q => q.id));
  const covered = q => states[q.st]?.ok && (states[q.st].sessions || []).some(s => s.key === q.id.split('-')[1] && s.note !== 'over');
  return Object.values(before?.items || {}).filter(q => !have.has(q.id) && !covered(q) && needsReading(q, q.sig, readings[q.id] && !readings[q.id].stale ? readings[q.id] : null));
}
function lastQueue() {
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  try { git('fetch', '-q', '--depth', '1', 'origin', 'queue'); return { queue: JSON.parse(git('show', 'FETCH_HEAD:queue.json')), records: JSON.parse(git('show', 'FETCH_HEAD:records.json')) }; } catch { return {}; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const today = todayUTC();
  const all = {};
  for (const f of fs.existsSync('out') ? fs.readdirSync('out') : []) if (/^[A-Z]{2}\.json$/.test(f)) all[f.slice(0, 2)] = readJson(path.join('out', f));
  const prev = load();
  if (process.argv[2] === 'past') {
    const r = addPast({ states: all, prev, today });
    save({ bills: r.bills, changes: prev.changes, status: r.status, readings: prev.readings });
    const before = lastQueue(), kept = carry(before.queue, {}, r.queue, prev.readings);
    const w = writeQueue([...r.queue, ...kept], { ...before.records, ...Object.fromEntries(Object.values(all).flatMap(s => (s.bills || []).map(b => [b.id, b]))) }, today);
    console.log(`${Object.keys(all).length} states looked back on. ${prev.bills.length} bills before, ${r.bills.length} now. ${w.read} to read, ${w.triage} to screen, ${w.waiting} waiting.`);
    process.exit(0);
  }
  const states = newest(all, prev.status);
  const late = Object.keys(all).filter(st => !states[st]);
  if (late.length) console.log(`Left out, because a later pass is already saved: ${late.join(', ')}\n`);
  const { bills, status, queue, events } = merge({ states, prev, today });
  if (prev.bills.length >= 40 && bills.length < prev.bills.length * 0.6 && !process.env.NB_ALLOW_DROP) {
    console.error(`Refusing to publish ${bills.length} bills against ${prev.bills.length} last time.`); process.exit(1);
  }
  save({ bills, changes: addChanges(prev.changes, events, today), status, readings: prev.readings });
  const before = lastQueue(), kept = carry(before.queue, states, queue, prev.readings);
  writeQueue([...queue, ...kept], { ...before.records, ...Object.fromEntries(Object.values(states).flatMap(s => (s.bills || []).map(b => [b.id, b]))) }, today);
  const ok = Object.values(states).filter(s => s.ok).length;
  const lines = [
    `## ${today}`, '', `${ok} of ${Object.keys(states).length} states finished. ${Object.values(states).reduce((n, s) => n + (s.total || 0), 0).toLocaleString('en-US')} bills scraped, ${Object.values(states).reduce((n, s) => n + (s.texts?.read || 0), 0).toLocaleString('en-US')} new texts scanned, ${bills.length} tracked, ${queue.length + kept.length} waiting to be read${kept.length ? ` (${kept.length} from before)` : ''}, ${events.length} changes.`, '',
    '| State | Bills | Texts | Left | Caught | |', '| --- | ---: | ---: | ---: | ---: | --- |',
    ...CODES.map(c => { const s = states[c]; return s ? `| ${STATES[c]} | ${s.total || 0} | ${s.texts?.read || 0} | ${s.texts?.left || 0} | ${(s.bills || []).length} | ${s.ok ? s.note || '' : `**${s.note || 'failed'}**`}${s.texts?.failed ? ` ${s.texts.failed} texts failed: ${s.texts.error}` : ''} |` : `| ${STATES[c]} | | | | | no result |`; }),
  ];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
