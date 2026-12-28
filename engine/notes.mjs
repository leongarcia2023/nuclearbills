// What the tracker knows that no bill says:  node engine/notes.mjs
//
//   data/decisions.json   what utility commissions, governors and state agencies decided about nuclear
//   data/programs.json    state programs, with whether each is taking applications and when that was last checked
//   data/answers.json     the same three answers for every state, where each comes from, and who has checked it
//
// Sessions add to these with reader/log.mjs, which pushes one file, notes.json, on a branch named claude/notes-<time>.
// Nothing else on that branch is looked at and nothing on it is run. Everything is checked again here.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CODES } from './states.mjs';
import { day, tidy, todayUTC, readJson, writeLines } from './util.mjs';

export const FILES = { decisions: 'data/decisions.json', programs: 'data/programs.json', answers: 'data/answers.json' };
export const BODIES = ['commission', 'governor', 'agency', 'court'];
export const KINDS = ['grant', 'loan', 'tax', 'recovery', 'power', 'training'];
export const OPEN = ['open', 'soon', 'closed', 'rolling', 'none', 'unclear'];
export const ANSWERS = { build: ['yes', 'limits', 'no'], early: ['customers', 'state', 'both', 'advance', 'barred', 'none'], clean: ['yes', 'partly', 'no', 'none'] };
const EFFECTS = ['helps', 'hurts', 'mixed', 'neutral'];

const words = s => new Set(tidy(s).toLowerCase().match(/[a-z0-9]{3,}/g) || []);
export const alike = (a, b) => { const x = words(a), y = words(b), n = [...x].filter(w => y.has(w)).length; return n / Math.max(1, Math.min(x.size, y.size)); };
const link = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' && /\./.test(x.hostname) && !x.username ? x.href.slice(0, 400) : ''; } catch { return ''; } };
const text = (x, k, max, bad, need = true) => { const s = tidy(x[k]).replace(/\s*\u2014\s*/g, ', ').replace(/<[^>]*>/g, ''); if (!s && need) bad.push(`"${k}" is missing`); if (s.length > max) bad.push(`"${k}" is ${s.length} characters, and the most is ${max}`); return s; };
const pickOne = (x, k, list, bad) => { if (!list.includes(x[k])) bad.push(`"${k}" must be one of ${list.join(', ')}`); return x[k]; };
// a day, or for a decision the month alone when that is all the source gives
const when = (x, k, today, bad, month = false) => { const d = String(x[k] ?? ''), ok = /^\d{4}-\d\d-\d\d$/.test(d) || (month && /^\d{4}-\d\d$/.test(d)); if (!ok || Number.isNaN(Date.parse(d))) { bad.push(`"${k}" must be a date such as 2026-12-28`); return ''; } if (d > today) bad.push(`"${k}" is in the future`); return d; };
const state = (x, bad) => { if (!CODES.includes(x.st)) bad.push('"st" must be a state\u2019s two letters'); return x.st; };

export function checkDecision(x = {}, today = todayUTC()) {
  const bad = [];
  const v = { st: state(x, bad), d: when(x, 'd', today, bad, true), k: pickOne(x, 'k', BODIES, bad), who: text(x, 'who', 90, bad), h: text(x, 'h', 120, bad), s: text(x, 's', 420, bad), e: pickOne(x, 'e', EFFECTS, bad), dk: text(x, 'dk', 60, bad, false), src: text(x, 'src', 80, bad), url: link(x.url) };
  if (!v.url) bad.push('"url" must be the https address of the page that says so');
  if (v.d && v.d < '2023-01-01') bad.push('only decisions since 2023');
  return { bad, value: { ...Object.fromEntries(Object.entries(v).filter(([, y]) => y)), on: day(x.on) || today } };
}

export function checkProgram(x = {}, today = todayUTC()) {
  const bad = [], bill = /^[a-z]{2}-\d{4}(s\d+)?-[a-z0-9]{1,20}$/.test(x.bill || '') ? x.bill : '';
  // whether it is open can be left out of a program that is new here, until someone has looked at the agency's page
  const v = { st: state(x, bad), bill, n: text(x, 'n', 90, bad), is: x.is || bill ? pickOne(x, 'is', OPEN, bad) : '', until: x.until ? day(x.until) : '', note: text(x, 'note', 200, bad, false), url: link(x.url), src: text(x, 'src', 80, bad, false), on: when({ on: x.on || today }, 'on', today, bad) };
  if (!v.url) bad.push('"url" must be the https address of the agency\u2019s own page');
  if (x.until && !v.until) bad.push('"until" must be a date such as 2026-12-28');
  if (x.bill && !bill) bad.push('"bill" must be a bill\u2019s id on the tracker, such as tx-2025-hb14');
  // a program from an older law has no bill here, so it says for itself what it is
  if (!bill) Object.assign(v, { k: pickOne(x, 'k', KINDS, bad), who: text(x, 'who', 170, bad), pay: text(x, 'pay', 230, bad), back: text(x, 'back', 280, bad, false), by: text(x, 'by', 110, bad), law: text(x, 'law', 60, bad, false), lawUrl: x.lawUrl ? link(x.lawUrl) : '' });
  return { bad, value: Object.fromEntries(Object.entries(v).filter(([, y]) => y)) };
}

export function checkAnswer(x = {}, today = todayUTC()) {
  const bad = [], st = state(x, bad), q = pickOne(x, 'q', Object.keys(ANSWERS), bad);
  const v = { a: ANSWERS[q] ? pickOne(x, 'a', ANSWERS[q], bad) : '', s: text(x, 's', 300, bad), src: (Array.isArray(x.src) ? x.src : []).map(y => ({ n: tidy(y?.n).slice(0, 70), u: link(y?.u) })).filter(y => y.n && y.u).slice(0, 3), on: when({ on: x.on || today }, 'on', today, bad), by: text(x, 'by', 60, bad, false) };
  if (!v.src.length) bad.push('"src" must name at least one source, as [{"n": "SB 57 (2026)", "u": "https://..."}]');
  return { bad, st, q, value: Object.fromEntries(Object.entries(v).filter(([, y]) => y && y.length !== 0)) };
}

// The same decision told twice, by another paper or on another day, is one decision.
export const sameDecision = (a, b) => a.st === b.st && ((a.dk && a.dk === b.dk && a.d === b.d) || (Math.abs(Date.parse(a.d) - Date.parse(b.d)) <= (a.d.length + b.d.length < 20 ? 31 : 7) * 864e5 && a.k === b.k && (a.url === b.url || alike(a.h, b.h) >= 0.6)));
export const sameProgram = (a, b) => a.st === b.st && (a.bill || '') === (b.bill || '') && alike(a.n, b.n) >= 0.75;

// prev and notes both have the three parts. Returns what prev becomes, and what was turned away with the reason.
export function merge(prev, notes = {}, today = todayUTC()) {
  const next = { decisions: [...(prev.decisions || [])], programs: [...(prev.programs || [])], answers: structuredClone(prev.answers || {}) }, refused = [];
  let taken = 0;
  for (const x of (Array.isArray(notes.decisions) ? notes.decisions : []).slice(0, 40)) {
    const { bad, value } = checkDecision(x, today);
    if (bad.length) { refused.push([`${x?.st} ${x?.h || ''}`.trim(), bad]); continue; }
    const at = next.decisions.findIndex(y => sameDecision(y, value));
    if (at >= 0) next.decisions[at] = { ...next.decisions[at], ...value, on: next.decisions[at].on }; else next.decisions.push(value);
    taken++;
  }
  for (const x of (Array.isArray(notes.programs) ? notes.programs : []).slice(0, 200)) {
    const { bad, value } = checkProgram(x, today);
    if (bad.length) { refused.push([`${x?.st} ${x?.n || ''}`.trim(), bad]); continue; }
    const at = next.programs.findIndex(y => sameProgram(y, value));
    if (at >= 0) next.programs[at] = value.bill ? value : { ...value, lawUrl: value.lawUrl || next.programs[at].lawUrl }; else next.programs.push(value);
    taken++;
  }
  for (const x of (Array.isArray(notes.answers) ? notes.answers : []).slice(0, 200)) {
    const { bad, st, q, value } = checkAnswer(x, today);
    if (bad.length) { refused.push([`${x?.st} ${x?.q || ''}`.trim(), bad]); continue; }
    // what a person has checked is never written over by Claude
    if (next.answers[st]?.[q]?.by && !value.by) { refused.push([`${st} ${q}`, [`${next.answers[st][q].by} has checked this one`]]); continue; }
    (next.answers[st] ||= {})[q] = value;
    taken++;
  }
  next.decisions.sort((a, b) => (a.d === b.d ? (a.st < b.st ? -1 : 1) : a.d < b.d ? 1 : -1));
  next.programs.sort((a, b) => (a.st === b.st ? (a.n < b.n ? -1 : 1) : a.st < b.st ? -1 : 1));
  next.answers = Object.fromEntries(CODES.filter(c => next.answers[c]).map(c => [c, next.answers[c]]));
  return { next, taken, refused };
}

export const loadNotes = () => ({ decisions: readJson(FILES.decisions, []), programs: readJson(FILES.programs, []), answers: readJson(FILES.answers, {}) });
export function saveNotes(d) { for (const k of Object.keys(FILES)) writeLines(FILES[k], d[k]); }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] });
  const heads = git('ls-remote', '--heads', 'origin', 'refs/heads/claude/notes*').trim().split('\n').filter(Boolean).map(l => l.split('\t')[1].replace('refs/heads/', '')).sort();
  if (!heads.length) { console.log('No notes waiting.'); process.exit(0); }
  let d = loadNotes(), any = 0;
  for (const b of heads) {
    let file = null;
    try { git('fetch', '-q', '--depth', '1', 'origin', b); file = JSON.parse(git('show', 'FETCH_HEAD:notes.json')); } catch { console.log(`${b}: no notes.json`); continue; }
    const r = merge(d, file);
    d = r.next; any += r.taken;
    console.log(`${b}: ${r.taken} taken${r.refused.map(([w, why]) => `\n  turned away: ${w.slice(0, 80)} (${why.join('; ')})`).join('')}`);
  }
  if (any) saveNotes(d);
  if (process.env.GITHUB_ACTIONS) {
    git('config', 'user.name', 'github-actions[bot]'); git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
    git('add', 'data');
    let changed = true;
    try { git('diff', '--cached', '--quiet'); changed = false; } catch { /* there is something to commit */ }
    if (changed) { git('commit', '-qm', `Decisions, programs and answers, ${todayUTC()}`); git('pull', '-q', '--rebase', 'origin', 'main'); git('push', '-q', 'origin', 'HEAD:main'); }
    for (const b of heads) { try { git('push', '-q', 'origin', '--delete', b); } catch { console.log(`couldn't delete ${b}`); } }
  }
}
