// One state's nightly pass, in a GitHub Actions job of its own:  node engine/scrape.mjs TX
//
// Runs Open States' scraper for each of the state's current sessions (in their published image, unchanged, at the
// speed they set for that legislature), downloads the text of every bill that is new or has a new version, and runs
// the keyword rules over all of it. Writes out/TX.json: every bill the rules caught, what Claude should read, the
// upcoming hearings, and how the pass went.
//
// cache/TX.json remembers which text versions were already scanned, so a night only downloads what changed. If it is
// lost, the next few nights scan everything again and nothing else is harmed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRAPER, NEEDS, REFUSES, CODES, aheadSession } from './states.mjs';
import { addDays, sha, sleep, todayUTC, readJson, writeJson, normNumber, daysBetween, tidy } from './util.mjs';
import { currentSessions, fromScrape, settleDrafts, toSession } from './bills.mjs';
import { isNuclear, route, scanText } from './rules.mjs';
import { excerpt, fetchText, room, signature, unmark, versions, TEXT_V } from './texts.mjs';
import { reread } from './queue.mjs';
import { LEGISCAN, SPARE, borrowTexts, viaLegiscan } from './legiscan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// California's image carries a database, because the legislature publishes its whole one every night.
const image = ST => (ST === 'CA' ? 'openstates/scrapers-california:latest' : 'openstates/scrapers:latest');
const MIN = 60e3;
const LIMITS = { scrape: Number(process.env.NB_SCRAPE_MIN || 150), events: Number(process.env.NB_EVENTS_MIN || 12), texts: Number(process.env.NB_TEXT_MIN || 90) };
// Where the text itself can't be downloaded (Virginia shows it only to a browser running its scripts, California
// turns away downloads), the legislature's own summary is read instead. California's covers the whole bill.
const NO_TEXT = new Set(['VA', 'CA']);

// A session that starts later may have nothing yet. These are what the scrapers say then. Anything else is a failure.
const NOT_OPEN = /no objects returned|\b404\b|KeyError|IndexError|not (yet )?(available|found)/i;

const DROPPED = /time(d )?out|ConnectionError|Connection aborted|reset by peer|temporar|Max retries|\b(429|50[0234])\b/i;

// The command for one state's scraper, through run.py. California's image has to start its own database first.
function command(ST, args, ahead) {
  if (ST === 'CA' && args[0] === 'bills') return [image(ST), ...args];
  return ['-v', `${HERE}:/engine:ro`, '-v', `${path.resolve('cache')}:/keep`, ...(ahead ? ['-e', `NB_SESSION=${JSON.stringify(ahead)}`] : []), '--entrypoint', 'python', image(ST), '/engine/run.py', ST.toLowerCase(), ...args];
}

const SESSIONS_PY = `import json,sys
from openstates.cli.update import get_jurisdiction
j,_=get_jurisdiction(sys.argv[1])
print("@@"+json.dumps({"scrapers":list(j.scrapers),"sessions":j.legislative_sessions},default=str))`;

function docker(args, { minutes = 5, name, log }) {
  return new Promise(resolve => {
    const p = spawn('docker', ['run', '--rm', '--name', name, ...args]);
    let out = '', timedOut = false;
    const sink = log ? fs.createWriteStream(log, { flags: 'a' }) : null;
    const take = d => { out = (out + d).slice(-400000); sink?.write(d); };
    p.stdout.on('data', take); p.stderr.on('data', take);
    const t = setTimeout(() => { timedOut = true; spawn('docker', ['kill', name]); }, minutes * MIN);
    p.on('error', e => { clearTimeout(t); resolve({ code: 127, out: String(e.message), timedOut }); });
    p.on('close', code => { clearTimeout(t); sink?.end(); resolve({ code, out, timedOut }); });
  });
}
const lastLine = out => tidy(out.split('\n').filter(l => /error|exception|not found|refused|timed out|\bHTTP\b/i.test(l)).pop() || out.trim().split('\n').pop() || '').slice(0, 240);

// Asked for a session it doesn't have yet, a legislature's site may answer with the last one's bills (Alaska's does).
export function lastSessions(raw, s) {
  const old = raw.filter(b => (b.actions || []).some(a => String(a.date).slice(0, 10) < addDays(s.start, -300)));
  return old.length > raw.length / 4;
}

const readDir = (dir, prefix) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => f.startsWith(prefix) && f.endsWith('.json')).map(f => readJson(path.join(dir, f))).filter(Boolean);

export async function pass(ST, { today = todayUTC(), work = path.resolve('work', ST), log = console.log, scraped = process.env.NB_SCRAPED || '', fetcher = fetchText, pauseMs = 20000, borrow = process.env.LEGISCAN_API_KEY ? { key: process.env.LEGISCAN_API_KEY } : null, leave = false, readings = readJson('data/readings.json', {}), sessions: only = process.env.NB_SESSIONS ? process.env.NB_SESSIONS.split(',') : null } = {}) {
  const st = ST.toLowerCase(), t0 = Date.now();
  fs.mkdirSync(work, { recursive: true }); fs.mkdirSync('cache', { recursive: true });
  const cache = { seen: {}, hits: {}, fail: {}, ...(readJson(path.join('cache', `${ST}.json`)) || {}) };
  if (cache.v !== TEXT_V) Object.assign(cache, { v: TEXT_V, seen: {}, fail: {}, lent: {} });
  const result = { st: ST, at: new Date().toISOString(), ok: false, note: '', sessions: [], bills: [], queue: [], hearings: {}, total: 0, texts: { read: 0, failed: 0, left: 0 } };

  const missing = (NEEDS[ST] || []).filter(k => !process.env[k]);
  if (missing.length && !scraped) return { ...result, waiting: missing, note: `needs ${missing.join(' and ')}` };

  // ---- sessions
  let list;
  if (scraped) list = readJson(path.join(scraped, 'sessions.json'))?.sessions || [];
  else {
    const r = await docker(['--entrypoint', 'python', image(ST), '-c', SESSIONS_PY, st], { minutes: 12, name: `nb-${st}-sessions` });
    const m = /@@(\{.*\})/.exec(r.out);
    if (!m) return { ...result, note: `couldn't list sessions: ${lastLine(r.out)}` };
    list = JSON.parse(m[1]).sessions;
  }
  const extra = aheadSession(ST), ahead = extra && !list.some(s => s.identifier === extra.identifier) ? extra : null;
  if (ahead && !scraped) list = [...list, ahead];
  // The newest session first: it is the one that moves, and a long list of last year's bills mustn't use up its time.
  // With leave, a regular session that has ended isn't scraped at all. LegiScan lists it in one query (complete, below).
  const chosen = (only ? list.filter(s => only.includes(s.identifier)).map(toSession) : currentSessions(list, today)).sort((a, b) => (a.start < b.start ? 1 : -1));
  const left = s => leave && !s.special && s.end && s.end < today;
  log(`${ST}: sessions ${chosen.map(s => s.ident).join(', ') || 'none current'}`);
  if (!chosen.length) return { ...result, ok: true, note: 'between sessions' };

  // ---- the scraper, a session at a time
  const env = (NEEDS[ST] || []).flatMap(k => ['-e', k]);
  let records = [];
  for (const s of chosen) {
    if (left(s)) { result.sessions.push({ ...s, bills: 0, ok: true, left: true, note: 'over' }); continue; }
    let dir, r = { code: 0, out: '', timedOut: false };
    const started = Date.now();
    if (scraped) dir = path.join(scraped, s.key);
    else {
      const label = s.key;
      dir = path.join(work, 'data', label, st);
      // Legislatures' sites drop out for a few minutes at a time. If it failed before collecting anything, try twice more.
      for (let go = 1; ; go++) {
        const left = Math.max(5, LIMITS.scrape - (Date.now() - t0) / MIN);
        r = await docker(['-v', `${work}:/w`, ...env, ...command(ST, [SCRAPER[ST] || 'bills', `session=${s.ident}`, '--scrape', '--datadir', `/w/data/${label}`, '--cachedir', '/w/cache'], s.ident === ahead?.identifier ? ahead : null)],
          { minutes: left, name: `nb-${st}-${label}-${go}`, log: path.join(work, `${label}.log`) });
        if (go === 3 || r.code === 0 || r.timedOut || !DROPPED.test(lastLine(r.out)) || readDir(dir, 'bill_').length || left < 20) break;
        log(`${ST} ${s.ident}: ${lastLine(r.out).slice(0, 120)}. Trying again in ${go * 2} minutes.`);
        await sleep(go * 2 * MIN);
      }
    }
    let raw = readDir(dir, 'bill_');
    if (s.ident === ahead?.identifier && lastSessions(raw, s)) raw = [];
    const early = s.start && daysBetween(s.start, today) <= 10;      // not begun, or in its first days
    const waiting = early && !raw.length && (r.code === 0 || NOT_OPEN.test(lastLine(r.out)) || (s.ident === ahead?.identifier && s.start > today));
    const over = !raw.length && s.end && s.end < today && NOT_OPEN.test(lastLine(r.out));      // ended, and its data is gone
    const ok = (r.code === 0 && raw.length > 0) || waiting || over;
    const note = over ? 'over' : waiting ? (s.start > today ? 'not open yet' : 'no bills yet') : ok ? '' : r.timedOut ? `stopped after ${Math.round((Date.now() - started) / MIN)} minutes` : raw.length ? `ended early: ${lastLine(r.out)}` : lastLine(r.out) || 'no bills found';
    result.sessions.push({ ...s, bills: raw.length, ok, ...(note ? { note } : {}) });
    log(`${ST} ${s.ident}: ${raw.length} bills in ${((Date.now() - started) / MIN).toFixed(1)} min${note ? ` (${note})` : ''}`);
    for (const b of raw) {
      try { records.push(fromScrape(b, { st: ST, session: s, today })); } catch (e) { log(`${ST}: skipped ${b.identifier}: ${e.message}`); }
    }
  }
  records = settleDrafts(records);
  result.sessions.sort((a, b) => (a.start < b.start ? -1 : 1));
  result.total = records.length; result.ids = records.map(r => r.id);
  result.ok = result.sessions.every(s => s.ok) && (records.length > 0 || result.sessions.every(s => /^((not open|no bills) yet|over)$/.test(s.note || '')));
  if (!result.ok) result.note = result.sessions.filter(s => !s.ok).map(s => `${s.ident}: ${s.note}`).join('; ');

  // ---- hearings
  if (!scraped && records.length) {
    const r = await docker(['-v', `${work}:/w`, ...env, ...command(ST, [ST === 'CA' ? 'events_web' : 'events', '--scrape', '--datadir', '/w/data/events', '--cachedir', '/w/cache'], ahead)], { minutes: LIMITS.events, name: `nb-${st}-events`, log: path.join(work, 'events.log') });
    if (r.code !== 0) log(`${ST}: hearings: ${r.timedOut ? 'stopped at the time limit' : lastLine(r.out)}`);
  }
  const hearings = hearingsOf(readDir(scraped ? path.join(scraped, 'events') : path.join(work, 'data', 'events', st), 'event_'), today);

  // ---- texts: everything not scanned yet, the likeliest first
  const vh = r => (r._v ? sha(`${r._v.url}|${r._v.note}|${r._v.date}`) : '');
  const todo = [], want = r => reread(readings[r.id], r.stage), anew = r => Boolean(want(r)) && cache.hits[r.id]?.again !== want(r);      // to be read again, from passages cut anew
  for (const r of records) {
    r._h = vh(r);
    if (!r._v || NO_TEXT.has(ST)) continue;
    // A live bill Claude has read, whose whole text wasn't kept: once more, so that its next version has something to be compared with.
    const had = cache.hits[r.id], bare = had?.from === 'text' && !had.gz && had.len > had.ex.length + 60 && ['prefiled', 'introduced', 'passed_one'].includes(r.stage) && ['nuclear', 'affects'].includes(readings[r.id]?.v);
    if (cache.seen[r.id] !== r._h || anew(r) || bare) todo.push({ r, rank: isNuclear(r.title, r.desc) ? 0 : route({ title: r.title, desc: r.desc }) ? 1 : 2 });
  }
  todo.sort((a, b) => a.rank - b.rank || (a.r.last?.d < b.r.last?.d ? 1 : -1));
  const stopAt = Date.now() + LIMITS.texts * MIN;
  const load = async r => {
    let err = '', dropped = false;
    for (const url of [r._v.url, ...r._v.alt].slice(0, 2)) {
      try {
        const text = await fetcher(url);
        if (text && text.length > 200) return { text };
        err = text === null ? 'unreadable format' : 'no text in the file';
      } catch (e) { err = tidy(e.cause?.code || e.message).slice(0, 80); dropped ||= !/^HTTP 4(?!08|29)/.test(err); }
    }
    return { err, dropped };
  };
  const scanned = (r, text) => {
    delete cache.fail[r.id];
    result.texts.read++;
    cache.seen[r.id] = r._h;
    const plain = unmark(text), scan = scanText(`${r.title}\n${plain}`);
    const way = route({ title: r.title, desc: r.desc, scan }), th = sha(plain.replace(/\s+/g, ' '));
    if (way) cache.hits[r.id] = { ...versions(cache.hits[r.id], th, plain, readings[r.id]), h: r._h, ...way, nuc: scan.nuc, snips: scan.snips, ex: excerpt(text, { maxChars: want(r) || way.to === 'read' || scan.nuc || scan.gen ? Math.max(9000, room(r.stage, plain.length, want(r) === 'second')) : 5000 }), ...(want(r) ? { again: want(r) } : {}), th, sig: signature(plain), len: plain.length, from: 'text', v: r._v.note };
    else delete cache.hits[r.id];
  };
  const failed = (r, err) => {
    result.texts.failed++; result.texts.error = `${err} (${r._v.url.slice(0, 120)})`;
    cache.fail[r.id] = (cache.fail[r.id] || 0) + 1;
    if (cache.fail[r.id] >= 3) { cache.seen[r.id] = r._h; delete cache.fail[r.id]; }   // give up on this version, use the summary
  };
  let streak = 0, blocked = false, done = 0;
  const again = [];
  for (const { r } of todo) {
    if (Date.now() > stopAt || blocked) break;
    done++;
    const { text, err, dropped } = await load(r);
    if (text) { streak = 0; scanned(r, text); continue; }
    if (++streak >= 12 && result.texts.read < 3) blocked = true;
    if (dropped) again.push({ r, err }); else failed(r, err);
  }
  // Some sites drop a download now and then. Ask once more for those, after a pause.
  if (again.length && !blocked) await sleep(pauseMs);
  for (const { r, err } of again) {
    const go = blocked || Date.now() > stopAt ? { err } : await load(r);
    if (go.text) scanned(r, go.text); else failed(r, go.err);
  }
  result.texts.left = todo.length - done;
  // Texts the site won't give (Virginia, California) or mostly fails to (Florida) are borrowed, for the bills that matter.
  const lacking = borrow && records.length ? records.filter(r => NO_TEXT.has(ST) || (r._v && cache.seen[r.id] !== r._h)) : [];
  if (NO_TEXT.has(ST) ? lacking.length : result.texts.failed >= 3 && lacking.length) {
    const lent = await borrowTexts(ST, lacking, { ...borrow, cache, today, log, anew, take: (r, text, note) => { r._v = { ...(r._v || {}), note }; scanned(r, text); }, wanted: r => route({ title: r.title, desc: r.desc, scan: scanText(`${r.title}. ${r._abs || ''}`), brief: true }) });
    if (NO_TEXT.has(ST)) result.texts = { ...result.texts, ...lent, read: result.texts.read };
    result.lent = lent.read > 0 || Object.keys(cache.lent || {}).length > 0;
  }
  if (blocked) result.texts.note = 'the site refused the downloads';

  // ---- what the rules caught, and what Claude should see
  const live = new Set(records.map(r => r.id));
  for (const r of records) {
    let hit = cache.hits[r.id];
    if (!hit || (hit.h !== r._h && cache.seen[r.id] === r._h)) {   // no text, or not scanned yet: the title and summary decide for now
      const full = r._abs || '';
      const s = scanText(`${r.title}. ${full}`);
      const way = route({ title: r.title, desc: r.desc, scan: s, brief: true });
      if (!way) { if (!hit) continue; } else {
        hit = { h: r._h, ...way, nuc: s.nuc, snips: s.snips, ex: excerpt(full, { maxChars: 7000 }) || r.title, th: sha(`${r.title}|${full}`), sig: full.length > 600 ? signature(full) : '', len: full.length, from: 'summary', v: r._v?.note || '' };
      }
    }
    const { _v, _h, _abs, ...rec } = r;
    const hear = hearings.get(normNumber(r.num));
    if (hear) rec.hear = hear;
    result.bills.push({ ...rec, sig: hit.sig || undefined, nuc: hit.nuc || undefined, src: hit.from });
    result.queue.push({ id: r.id, to: hit.to, p: hit.p, why: hit.why, th: hit.th, from: hit.from, v: hit.v, nuc: hit.nuc, snips: hit.snips, ex: hit.ex, len: hit.len, ...(hit.again ? { again: hit.again } : {}), ...(hit.diff ? { diff: hit.diff } : {}) });
  }
  const over = new Set(result.sessions.filter(s => s.left).map(s => s.key));      // LegiScan's list of these still uses the texts already scanned
  for (const k of ['seen', 'hits', 'fail']) for (const id of Object.keys(cache[k])) if (!live.has(id) && result.ok && !over.has(id.split('-')[1])) delete cache[k][id];
  writeJson(path.join('cache', `${ST}.json`), cache);
  result.minutes = Math.round((Date.now() - t0) / MIN);
  log(`${ST}: ${records.length} bills, ${result.texts.read} texts scanned (${result.texts.failed} failed, ${result.texts.left} left), ${result.bills.length} caught by the rules, ${hearings.size} bills with hearings ahead, ${result.minutes} min`);
  return result;
}

// Bill number -> its next hearing.
export function hearingsOf(events, today) {
  const out = new Map();
  for (const e of events) {
    const at = String(e.start_date || '');
    if (!/^\d{4}-\d{2}-\d{2}/.test(at) || at.slice(0, 10) < today || daysBetween(today, at.slice(0, 10)) > 60) continue;
    if (/cancel/i.test(`${e.status} ${e.name}`)) continue;
    const loc = tidy(typeof e.location === 'string' ? e.location : e.location?.name);
    const url = (e.sources || []).map(s => s.url).find(u => /^https?:/.test(u || '')) || '';
    for (const item of e.agenda || []) {
      for (const rel of item.related_entities || []) {
        if (rel.entity_type !== 'bill' || !rel.name) continue;
        const k = normNumber(rel.name);
        const cur = out.get(k);
        if (!cur || at < cur.at) out.set(k, { at: at.slice(0, 19), ...(e.all_day || !/T/.test(at) ? { day: true } : {}), what: tidy(e.name).slice(0, 140), ...(loc && !/^(unknown|tbd|see agenda)$/i.test(loc) ? { where: loc.slice(0, 140) } : {}), ...(url ? { url } : {}) });
      }
    }
  }
  return out;
}

// What the state's own site didn't give tonight, from LegiScan: everything if it couldn't be reached, the rest if the
// scraper ran out of time or was cut off, and any regular session that is over. r is null for a state that has no
// other way in.
export async function complete(ST, r, { key, today = todayUTC(), status = readJson('data/status.json', {}), log = console.log, ...how }) {
  const none = !(r?.ok || r?.total), gaps = none ? null : r.sessions.filter(s => s.left || !s.ok).map(s => s.key);
  if (gaps && !gaps.length) return r;
  const listed = r ? (r.sessions.length ? r.sessions : status[ST]?.sessions || []).filter(s => !s.special && s.start && s.end) : [];
  const next = listed.filter(s => s.end >= today).sort((a, b) => (a.start < b.start ? 1 : -1))[0], year = today.slice(0, 4);
  const set = LEGISCAN[ST] || { nightly: SPARE, start: next?.start || `${year}-01-01`, end: next?.end || `${year}-12-31` };
  const own = { ...set, dates: { ...Object.fromEntries(listed.map(s => [s.key, { start: s.start, end: s.end }])), ...set.dates } };
  let ls;
  try { ls = await viaLegiscan(ST, { key, own, only: gaps, today, log, ...how }); } catch (e) {
    if (!r) throw e;
    log(`${ST}: LegiScan couldn't help: ${tidy(e.message).slice(0, 160)}`); return r;
  }
  if (none) return r ? { ...ls, standIn: true, note: `LegiScan stood in: ${r.note}`.slice(0, 300) } : ls;
  const had = new Set(r.ids), more = new Set(ls.ids.filter(id => !had.has(id)));
  const sessions = r.sessions.map(({ left, ...s }) => {
    if (!gaps.includes(s.key)) return s;
    const got = ls.sessions.find(x => x.key === s.key && !x.special && x.note !== 'over'), { note, ...rest } = s;
    return got?.bills ? { ...rest, ok: true, bills: Math.max(s.bills, got.bills) } : s;
  });
  const ok = sessions.every(s => s.ok);
  return { ...r, ok, sessions, total: r.total + more.size, bills: [...r.bills, ...ls.bills.filter(b => more.has(b.id))], queue: [...r.queue, ...ls.queue.filter(q => more.has(q.id))],
    note: r.note ? `${ok ? `LegiScan filled in ${more.size}` : 'incomplete'}: ${r.note}`.slice(0, 300) : '', ...(more.size ? { filled: gaps } : {}), texts: { ...r.texts, read: r.texts.read + ls.texts.read, left: r.texts.left + ls.texts.left } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ST = String(process.argv[2] || '').toUpperCase();
  if (!CODES.includes(ST)) { console.error('Which state? node engine/scrape.mjs TX'); process.exit(2); }
  let r;
  const key = process.env.LEGISCAN_API_KEY;
  const nobody = (NEEDS[ST] || []).some(k => !process.env[k]) || REFUSES.includes(ST);      // no way in but LegiScan
  try {
    r = nobody && key && LEGISCAN[ST] ? null : await pass(ST, { leave: Boolean(key) });
    if (key) r = await complete(ST, r, { key });
  } catch (e) { console.error(e); r = { st: ST, at: new Date().toISOString(), ok: false, note: `crashed: ${tidy(e.message).slice(0, 200)}`, sessions: [], bills: [], queue: [], hearings: {}, total: 0, texts: { read: 0, failed: 0, left: 0 } }; }
  delete r.ids;
  writeJson(path.join('out', `${ST}.json`), r);
  console.log(`${ST}: ${r.ok ? 'ok' : 'NOT OK'} ${r.note || ''}`);
}
