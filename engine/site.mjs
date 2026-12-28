// Builds the published site:  node engine/site.mjs        (data/ and site/ in, _site/ out)
//
//   index.html, assets/      the page, as it is in site/
//   data/bills.json          every tracked bill, what the page loads
//   data/changes.json        what happened to them, the last 45 days
//   states/                  every state side by side: what it allows, offers and has decided
//   data/states.json         what that page loads
//   state-offers.csv, state-answers.csv    the same as spreadsheets
//   nuclear-bills.csv        the same bills as a spreadsheet
//   feed.xml, feeds/tx.xml   new bills and movement as RSS, all states and each one
//   hearings.ics             upcoming hearings, for a calendar app to subscribe to
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATES, CODES } from './states.mjs';
import { SITE, WORKER, REPO } from './config.mjs';
import { todayUTC, writeJson, daysBetween, addDays, day, sha } from './util.mjs';
import { load } from './merge.mjs';
import { TOPICS } from './rules.mjs';
import { profiles } from './profiles.mjs';
import { loadNotes } from './notes.mjs';

const LABEL = { prefiled: 'Prefiled', introduced: 'Introduced', passed_one: 'Passed one chamber', passed_both: 'Passed both chambers', enacted: 'Enacted', vetoed: 'Vetoed', failed: 'Failed', died: 'Died at adjournment' };
export const stageLabel = b => (b.stage === 'enacted' && b.res ? 'Adopted' : LABEL[b.stage] || b.stage);
const EFFECT = { helps: 'Helps nuclear', hurts: 'Hurts nuclear', mixed: 'Cuts both ways', neutral: 'Neutral' };
const xml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

// How a state's coverage stands, for the page's table: what is checked, when, and what is missing.
export function coverage(status, bills, today) {
  const out = {};
  for (const st of CODES) {
    const s = status[st] || {};
    const sessions = (s.sessions || []).map(({ key, name, start, end, special, bills: n, note }) => ({ key, name, start, end, ...(special ? { special } : {}), bills: n, ...(note ? { note } : {}) }));
    const open = sessions.filter(x => !/^((not open|no bills) yet|over)$/.test(x.note || ''));
    const next = sessions.filter(x => x.start > today).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
    const last = day(s.last);
    // a two-year session still under way, where nothing since 2025 has finished
    const regular = [...sessions, ...Object.values(s.past || {})].filter(x => !x.special && x.bills > 40), runs = regular.some(x => x.end < today) ? '' : regular.filter(x => x.start <= today).map(x => x.end).sort()[0];
    let is = 'on';
    if (s.waiting || (!last && !s.ok)) is = 'off';                                  // never read yet
    else if (last && daysBetween(last, today) > 3) is = 'late';
    else if (!s.bills) is = 'soon';                                                 // checked every night, nothing filed yet
    const why = is !== 'off' ? '' : s.waiting ? 'key' : /\b(403|401|refused|forbidden)\b/i.test(s.note || '') ? 'blocked' : 'down';
    out[st] = { is, ...(why ? { why } : {}), ...(s.via ? { via: s.via } : {}), ...(s.part ? { part: true } : {}), ...(s.lent ? { lent: true } : {}), ...(last ? { last } : {}), bills: s.bills || 0, sessions: open.length ? sessions : sessions.slice(0, 2), ...(next ? { opens: next.start } : {}), ...(runs ? { runs } : {}), ...(s.past ? { past: Object.entries(s.past).map(([key, x]) => ({ key, name: x.name, years: span(x), bills: x.bills, ...(x.special ? { special: true } : {}), ...(x.laws ? { laws: true } : {}) })) } : {}), tracked: bills.filter(b => b.st === st).length };
  }
  return out;
}

// A bill whose session is over says so, with the years it sat. Whatever hadn't passed by then has died.
const span = s => { const a = s.start.slice(0, 4), b = s.end.slice(0, 4); return s.years || `${a}${b > a ? `-${b.slice(2)}` : ''}${s.special ? ' special' : ''}`; };
export function aged(b, status, today) {
  const s = status[b.st]?.past?.[b.ses] || (status[b.st]?.sessions || []).find(x => x.key === b.ses);
  if (s && !(s.end && s.end < today)) return b;
  return { ...b, old: true, yrs: s ? span(s) : b.ses.slice(0, 4), ...(['prefiled', 'introduced', 'passed_one'].includes(b.stage) ? { stage: 'died' } : {}) };
}

// A bill carried into its legislature's second year is listed in both. The later record has the whole story.
export function once(bills) {
  const at = new Map(bills.map(b => [`${b.st} ${b.num} ${b.ses}`, b]));
  return bills.filter(b => { const next = /^\d{4}$/.test(b.ses) && at.get(`${b.st} ${b.num} ${Number(b.ses) + 1}`); return !next || next.title.toLowerCase() !== b.title.toLowerCase(); });
}

// What the page needs of a bill, and no more.
export function slim(b) {
  const { sig, nuc, src, ls, gone, ver, twins, kin, like, ...x } = b;
  return { ...x, acts: (b.acts || []).slice(0, 10), ...(ver?.n ? { ver: ver.n } : {}), ...(twins?.length ? { twins: twins.slice(0, 6) } : {}), ...(kin?.length ? { kin: kin.slice(0, 6) } : {}), ...(like?.length ? { like: like.slice(0, 8) } : {}) };
}

const cell = v => { let s = String(v ?? '').replace(/\s+/g, ' ').trim(); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const sheet = rows => '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

export function csv(bills) {
  const cols = ['State', 'Bill', 'Session', 'About', 'What it does', 'Effect on nuclear', 'Weight (1 to 3)', 'Official title', 'Status', 'Introduced', 'Last action date', 'Last action', 'Next hearing', 'Hearing', 'Topics', 'Sponsors', 'Committee', 'Why it matters', 'Page on the tracker', "Legislature's page", 'Text'];
  const topic = Object.fromEntries(TOPICS.map(t => [t.id, t.label]));
  const rows = bills.map(b => [STATES[b.st], b.num, b.ses, b.tier === 'core' ? 'Nuclear' : 'Affects nuclear', b.read?.h, EFFECT[b.read?.e], b.read?.i, b.title, stageLabel(b), b.intro, b.last?.d, b.last?.a, b.hear?.at?.slice(0, 16).replace('T', ' '), b.hear?.what, (b.topics || []).map(t => topic[t] || t).join(', '), (b.sponsors || []).join(', '), b.committee, b.read?.w, `${SITE}#${b.id}`, b.links?.page, b.links?.text]);
  return sheet([cols, ...rows]);
}

const KIND = { grant: 'Grant', loan: 'Loan', tax: 'Tax break', recovery: 'Cost recovery', power: 'Power contract', training: 'Training and research' };
const OPEN = { open: 'Open', soon: 'Announced, not open yet', closed: 'Closed', rolling: 'Open all year', none: 'No application date yet', unclear: 'Unclear' };
export function offersCsv(p) {
  return sheet([['State', 'Kind', 'Offer', 'Who qualifies', 'How much', 'What it asks in return', 'Who runs it', 'Ends', 'Law', 'Applications', 'Deadline or opening date', 'Checked', 'Agency page'],
    ...Object.values(p.states).flatMap(s => s.offers.map(o => [s.name, KIND[o.k], o.n, o.who, o.pay, o.back, o.by, o.end, o.bills ? o.bills.map(id => `${p.bills[id]?.num || id}${p.bills[id]?.yr ? ` (${p.bills[id].yr})` : ''}`).join(', ') : o.law, OPEN[o.open?.is], o.open?.until, o.open?.on, o.open?.url || o.url]))]);
}
export function answersCsv(p) {
  const say = { build: { yes: 'No state ban', limits: 'Only on conditions', no: 'Not now' }, early: { both: 'Customers and the state', customers: 'Utility customers', state: 'The state', advance: 'Nobody, but the terms can be fixed first', barred: 'Not customers, for a new plant', none: 'No law found' }, clean: { yes: 'Yes', partly: 'In part', no: 'No', none: 'No law found' } };
  const ask = { build: 'Can you build a new reactor?', early: 'Who can pay for a reactor before it runs?', clean: 'Does nuclear count as clean energy?' };
  return sheet([['State', 'Question', 'Answer', 'In a sentence', 'Sources', 'Checked by', 'Date'], ...Object.values(p.states).flatMap(s => Object.keys(ask).filter(q => s[q]).map(q => [s.name, ask[q], say[q][s[q].a], s[q].s, (s[q].src || []).map(x => `${x.n}: ${x.u}`).join(' | '), s[q].by || 'nobody yet', s[q].on]))]);
}

const what = e => {
  if (e.kind === 'new') return 'New bill';
  if (e.stage === 'enacted' && e.was) return e.res ? 'Adopted' : 'Signed into law';
  if (e.was) return stageLabel(e);
  if (e.hear) return 'Hearing set';
  return e.acts?.length ? 'New action' : e.text ? 'New text' : 'Updated';
};

export function rss(changes, { title, self, about, now }) {
  const items = changes.slice(0, 200).map(e => {
    const lines = [e.h ? e.title : '', e.ver && e.text ? `New text: ${e.text}` : '', EFFECT[e.e] && e.e !== 'neutral' ? EFFECT[e.e] + '.' : '', e.hear ? `Hearing ${e.hear.at.slice(0, 10)}: ${e.hear.what}.` : '', ...(e.acts || []).slice(0, 4).map(a => `${a.d}: ${a.a}`)].filter(Boolean);
    return `<item><title>${xml(`${e.st} ${e.num}, ${what(e)}: ${e.h || e.title}`.slice(0, 280))}</title><link>${xml(`${SITE}#${e.id}`)}</link><guid isPermaLink="false">${xml(`${e.on}-${e.id}-${e.kind}-${sha(JSON.stringify([e.acts, e.was, e.hear, e.text]), 6)}`)}</guid><pubDate>${new Date(e.on + 'T12:00:00Z').toUTCString()}</pubDate><category>${xml(STATES[e.st])}</category><description>${xml(lines.map(l => xml(l)).join('<br>'))}</description></item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${xml(title)}</title><link>${SITE}</link><description>${xml(about)}</description><language>en-us</language><lastBuildDate>${new Date(now).toUTCString()}</lastBuildDate><atom:link href="${xml(self)}" rel="self" type="application/rss+xml"/>\n${items.join('\n')}\n</channel></rss>\n`;
}

// Hearings as a calendar. Times are the committee's own local time, so they are written without a zone.
export function ics(bills, now) {
  const t = s => String(s).replace(/([\\;,])/g, '\\$1').replace(/\s+/g, ' ');
  const fold = l => { const out = []; let s = l; while (Buffer.byteLength(s) > 73) { let n = 73; while (Buffer.byteLength(s.slice(0, n)) > 73) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n); } out.push(s); return out.join('\r\n'); };
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d+/g, '');
  const events = bills.filter(b => b.hear).flatMap(b => {
    const d = b.hear.at.slice(0, 10).replace(/-/g, ''), clock = /T(\d\d):(\d\d)/.exec(b.hear.at);
    const timed = clock && !b.hear.day && clock[1] !== '00';
    const end = timed ? `${d}T${String(Math.min(23, Number(clock[1]) + 1)).padStart(2, '0')}${clock[2]}00` : addDays(b.hear.at.slice(0, 10), 1).replace(/-/g, '');
    return ['BEGIN:VEVENT', `UID:${b.id}-${d}@leonmgarcia.com`, `DTSTAMP:${stamp}`, timed ? `DTSTART:${d}T${clock[1]}${clock[2]}00` : `DTSTART;VALUE=DATE:${d}`, timed ? `DTEND:${end}` : `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${t(`${b.st} ${b.num} hearing: ${b.read?.h || b.title}`.slice(0, 200))}`, ...(b.hear.where ? [`LOCATION:${t(b.hear.where)}`] : []), `DESCRIPTION:${t(`${b.hear.what}. ${b.title}`.slice(0, 600))}`, `URL:${SITE}#${b.id}`, 'END:VEVENT'];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//leonmgarcia.com//State Nuclear Bills//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:State nuclear bill hearings', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H', ...events, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

export function build({ out = '_site', data = load(), today = todayUTC(), now = Date.now(), src = 'site' } = {}) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(src, out, { recursive: true });
  // the pages' own file names carry a stamp of their contents, so a change is never hidden by a browser's cache
  const icon = /<link rel="icon"[^\n]*/.exec(fs.readFileSync(path.join(out, 'index.html'), 'utf8'))?.[0] || '';
  for (const page of ['index.html', 'states/index.html']) {
    const file = path.join(out, page);
    let html = fs.readFileSync(file, 'utf8').replaceAll(' %WORKER%', WORKER ? ` ${WORKER}` : '').replaceAll('%API%', WORKER).replaceAll('%REPO%', REPO).replaceAll('%ICON%', icon);
    html = html.replace(/(assets\/[\w.-]+\.(?:css|js))\b/g, f => `${f}?v=${sha(fs.readFileSync(path.join(out, f)), 8)}`).replace(/<!--(?!\[)[\s\S]*?-->\s*/g, '');
    fs.writeFileSync(file, html);
  }
  const bills = once(data.bills.filter(b => !b.gone)).map(b => aged(b, data.status, today));
  const changes = data.changes.filter(e => e.on >= addDays(today, -45));
  const newest = CODES.map(c => data.status[c]?.tried || '').sort().pop() || new Date(now).toISOString();
  const read = Object.values(data.readings).filter(r => r.by !== 'triage').length;
  const p = profiles({ bills, readings: data.readings, ...(data.notes || loadNotes()), today });
  writeJson(path.join(out, 'data/bills.json'), { date: today, checked: newest, topics: TOPICS.map(({ id, label }) => ({ id, label })), states: coverage(data.status, bills, today), law: Object.fromEntries(Object.entries(p.states).filter(([, x]) => x.build && x.build.a !== 'yes').map(([st, x]) => [st, x.build.s])), read, screened: Object.keys(data.readings).length, bills: bills.map(slim) });
  writeJson(path.join(out, 'data/states.json'), { date: today, ...p });
  fs.writeFileSync(path.join(out, 'state-offers.csv'), offersCsv(p));
  fs.writeFileSync(path.join(out, 'state-answers.csv'), answersCsv(p));
  // The page lists a new bill under the day it was filed, which can be before the day it was found.
  const intro = new Map(bills.map(b => [b.id, b.intro]));
  const shown = changes.map(e => { const d = e.kind === 'new' && intro.get(e.id); return d && d < e.on ? { ...e, on: d, found: e.on } : e; }).filter(e => e.on >= addDays(today, -45)).sort((a, b) => (a.on === b.on ? 0 : a.on < b.on ? 1 : -1));
  writeJson(path.join(out, 'data/changes.json'), shown);
  fs.writeFileSync(path.join(out, 'nuclear-bills.csv'), csv(bills));
  const about = 'New state bills on nuclear power, and what happens to them. Checked every night.';
  fs.writeFileSync(path.join(out, 'feed.xml'), rss(changes, { title: 'State Nuclear Bills', self: `${SITE}feed.xml`, about, now }));
  fs.mkdirSync(path.join(out, 'feeds'), { recursive: true });
  for (const c of CODES) fs.writeFileSync(path.join(out, 'feeds', `${c.toLowerCase()}.xml`), rss(changes.filter(e => e.st === c), { title: `State Nuclear Bills: ${STATES[c]}`, self: `${SITE}feeds/${c.toLowerCase()}.xml`, about, now }));
  fs.writeFileSync(path.join(out, 'hearings.ics'), ics(bills, now));
  return { bills: bills.length, changes: changes.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { const r = build(); console.log(`${r.bills} bills, ${r.changes} changes`); }
