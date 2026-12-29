// Takes in what the reading session wrote:  node engine/readings.mjs
//
// The session pushes one file, readings.json, on a branch named claude/readings-<date>. Nothing else on that branch
// is looked at and nothing on it is run. Every answer is checked again here before it reaches data/, and the branch
// is deleted once its answers are saved.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES } from './states.mjs';
import { day, todayUTC, daysBetween } from './util.mjs';
import { diff } from './bills.mjs';
import { load, save, applyReadings, addChanges } from './merge.mjs';
import { checkReading, quoted } from '../reader/reader.mjs';

const ID = new RegExp(`^(${CODES.join('|').toLowerCase()})-\\d{4}(s\\d+)?-[a-z0-9]{1,20}$`);
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 512e6, stdio: ['ignore', 'pipe', 'pipe'] });
const json = s => { try { return JSON.parse(s); } catch { return null; } };

// One answer from the branch, as it may be saved, or null.
export function accept(id, o, item) {
  if (!ID.test(id) || !o || typeof o !== 'object' || o.failed) return null;
  const same = item && item.th === o.th;
  const about = { th: String(o.th || '').slice(0, 40), from: o.from === 'summary' ? 'summary' : 'text', nuc: Number(o.nuc) || 0, sig: typeof o.sig === 'string' ? o.sig.slice(0, 600) : '', v: String(o.ver || '').slice(0, 80), ...(Number(o.xv) ? { xv: Number(o.xv) } : {}), ...(o.second === true ? { again: 'second' } : {}), ex: same ? item.ex : '', stage: item?.stage || (Array.isArray(o.o) ? 'enacted' : ''), ...(o.ch ? { diff: true } : {}) };
  if (!about.th) return null;
  const { reading } = checkReading(o, about);      // a quote that can't be found in the text is dropped
  return reading ? { ...reading, ...(o.by === 'triage' ? { by: 'triage' } : {}) } : null;
}

// The changes of the last few days, with what Claude has since said about those bills.
export function retell(changes, bills, today) {
  const byId = new Map(bills.map(b => [b.id, b]));
  return changes.map(e => {
    const r = byId.get(e.id)?.read;
    if (!r || daysBetween(e.on, today) > 3) return e;
    const c = e.text && r.chs?.[0]?.on >= e.on ? r.chs[0] : null;
    return { ...e, ...(c ? { ver: e.ver || e.text, text: `${e.ver || e.text}. ${c.s}` } : {}), tier: byId.get(e.id).tier, ...(r.h ? { h: r.h } : {}), ...(r.e ? { e: r.e } : {}), ...(r.i ? { i: r.i } : {}) };
  });
}

export function take(prev, answers, queue, records, today) {
  const items = [];
  let ok = 0, bad = 0;
  for (const [id, o] of Object.entries(answers || {})) {
    const item = queue?.items?.[id];
    const reading = accept(id, o, item);
    if (!reading) { bad++; continue; }
    ok++;
    // Read again from passages that leave out the one its answer rests on: a "no" says nothing about that one, so the
    // answer stays. A state budget is cut to the lines that name nuclear, and its tax on data centers isn't among them.
    const was = prev.readings[id];
    if (was?.redo && reading.v === 'no' && was.q && item?.ex && !quoted(was.q, item.ex)) {
      const { redo, ...kept } = was;
      prev.readings[id] = { ...kept, o: kept.o || [] };
      continue;
    }
    // what each new version changed, the latest first
    const { ch, ...rest } = reading, chs = [...(ch ? [{ on: today, v: reading.ver || '', s: ch }] : []), ...(prev.readings[id]?.chs || [])].slice(0, 6);
    prev.readings[id] = { ...rest, ...(chs.length ? { chs } : {}), at: today };
    items.push({ p: 2, ...item, id, rec: records?.[id] });
  }
  const bills = applyReadings({ prev, items, today });
  const events = diff(prev.bills, bills, today).map(e => ({ on: today, ...e }));
  return { ok, bad, bills, changes: retell(addChanges(prev.changes, events, today), bills, today) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const today = todayUTC();
  const heads = git('ls-remote', '--heads', 'origin', 'refs/heads/claude/readings*').trim().split('\n').filter(Boolean).map(l => l.split('\t')[1].replace('refs/heads/', '')).sort();
  if (!heads.length) { console.log('No readings waiting.'); process.exit(0); }
  let queue = null, records = null;
  try { git('fetch', '-q', '--depth', '1', 'origin', 'queue'); queue = json(git('show', 'FETCH_HEAD:queue.json')); records = json(git('show', 'FETCH_HEAD:records.json')); } catch { console.log('No queue branch.'); }
  const prev = load();
  let last = null;
  for (const b of heads) {
    let file = null;
    try { git('fetch', '-q', '--depth', '1', 'origin', b); file = json(git('show', 'FETCH_HEAD:readings.json')); } catch { /* an empty branch */ }
    if (!file?.readings) { console.log(`${b}: no readings.json`); continue; }
    const r = take(prev, file.readings, queue, records, today);
    console.log(`${b}: ${r.ok} answers taken, ${r.bad} not usable (read ${day(file.date) || '?'})`);
    prev.bills = r.bills; prev.changes = r.changes; last = r;
  }
  if (last) save({ bills: prev.bills, changes: prev.changes, status: prev.status, readings: prev.readings });
  if (process.env.GITHUB_ACTIONS && last) {
    git('config', 'user.name', 'github-actions[bot]'); git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
    git('add', 'data');
    let changed = true;
    try { git('diff', '--cached', '--quiet'); changed = false; } catch { /* there is something to commit */ }
    if (changed) { git('commit', '-qm', `Claude's readings, ${today}`); git('pull', '-q', '--rebase', 'origin', 'main'); git('push', '-q', 'origin', 'HEAD:main'); }
    for (const b of heads) { try { git('push', '-q', 'origin', '--delete', b); } catch (e) { console.log(`couldn't delete ${b}`); } }
  }
}
