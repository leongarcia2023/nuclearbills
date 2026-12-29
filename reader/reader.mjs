// One night's reading, a step at a time: cuts what is waiting into batches, checks the answers that come back, sends
// the bad ones round again, and keeps the good ones in readings.json. tonight.mjs is the command that drives it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAWS } from '../engine/queue.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TRIAGE_PACK = 45, READ_CHARS = 52000, READ_MAX = 9, SHORT_CHARS = 20000, SHORT_MAX = 18, TRIES = 3;      // more to a batch when all there is of them is a summary
const TOPICS = new Set(['moratorium', 'advanced', 'siting', 'utilities', 'standards', 'funding', 'workforce', 'studies', 'fuel', 'waste', 'plants', 'loads', 'fusion', 'safety', 'general']);
const json = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const squash = s => String(s || '').toLowerCase().replace(/[\u2018\u2019\u201c\u201d'"`]/g, '').replace(/[\u2010-\u2015-]/g, ' ').replace(/[^a-z0-9$%.]+/g, ' ').trim();

// An answer file's JSON, whatever the model wrapped it in.
export function parse(text) {
  const t = String(text).trim().replace(/^```(json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch { /* look for it inside */ }
  const a = t.search(/[[{]/), b = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

const tidy = (s, max) => {
  let t = String(s || '').replace(/\{[+-]|[+-]\}/g, '').replace(/\s+/g, ' ').replace(/<[^>]*>/g, '').replace(/\bhttps?:\/\/\S+/g, '').trim();
  t = t.replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/;\s+/g, '. ').replace(/\. ([a-z])/g, (m, c) => `. ${c.toUpperCase()}`);
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '...' : t;
};

// The page's readers see the bill, not the passages the reader was given. A model that forgets says it less directly.
const outward = s => s
  .replace(/\b(although|though|but|and) the (?:passages?|excerpts?|summary|text)(?: shown| given| provided| here)? (?:do|does) not (?:clearly |fully )?(?:say|show|specify|state|make clear|clarify|indicate|define)(?: exactly| clearly| clear)?\b(?= (?:how|whether|if|what|which|who|when))/gi, '$1 it is unclear')
  .replace(/\bthe (?:passages?|excerpts?|summary|text)(?: shown| given| provided| here)? (?:do|does) not (?:clearly |fully )?(?:say|show|specify|state|make clear|clarify|indicate)(?: exactly| clearly| clear)?\b(?= (?:how|whether|if|what|which|who|when))/gi, (m, at, all) => (at === 0 || /[.] $/.test(all.slice(0, at)) ? 'It is unclear' : 'it is unclear'))
  .replace(/\bthe (?:passages?|excerpts?) (?:indicate|show|suggest|say)s?(?: that)? ([a-z])/gi, (m, c, at, all) => (at === 0 || /[.] $/.test(all.slice(0, at)) ? c.toUpperCase() : c));

// The amounts in an answer have to be in the text, as $25,000,000, as $25 million or in words.
const ONES = ' one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
export function inWords(n) {
  const under = k => [k >= 100 ? `${ONES[Math.floor(k / 100)]} hundred` : '', k % 100 < 20 ? ONES[k % 100] : `${TENS[Math.floor((k % 100) / 10)]} ${ONES[k % 10]}`].join(' ');
  return [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [1, '']].map(([u, name]) => { const k = Math.floor(n / u) % 1000; return k ? `${under(k)} ${name}` : ''; }).join(' ').replace(/\s+/g, ' ').trim();
}
export function strays(said, text) {
  const hay = ` ${squash(text)} `.replace(/(\d) (?=\d{3}\b)/g, '$1'), out = [];
  for (const [all, num, unit] of String(said).matchAll(/\$ ?([\d,]+(?:\.\d+)?)(?: (million|billion|thousand))?/gi)) {
    const big = { thousand: 1e3, million: 1e6, billion: 1e9 }[unit?.toLowerCase()] || 1, v = Math.round(Number(num.replace(/,/g, '')) * big * 100) / 100;
    const forms = [String(v), ...['million', 'billion', 'thousand'].map((u, i) => `${v / [1e6, 1e9, 1e3][i]} ${u}`), ...(Number.isInteger(v) ? [inWords(v)] : [])];
    if (v && !forms.some(f => new RegExp(`(^|[^\\d.])${f.replace(/\./g, '\\.')}(?![\\d]|\\.\\d)`).test(hay))) out.push(all);
  }
  for (const [all, num] of String(said).matchAll(/\b(\d+(?:\.\d+)?) ?(?:%|percent)/gi)) if (![`${num}%`, `${num} %`, `${num} percent`, `${num} per cent`, ...(Number.isInteger(+num) ? [`${inWords(+num)} percent`] : [])].some(f => hay.includes(` ${f}`))) out.push(all);
  return out;
}
const KINDS = new Set(['grant', 'loan', 'tax', 'recovery', 'power', 'training']);
// What a law offers a company, one entry for each program or right.
function offersOf(o, item) {
  const out = [], bad = [];
  for (const x of (Array.isArray(o) ? o : []).slice(0, 5)) {
    if (!x || !KINDS.has(x.k)) continue;
    const n = tidy(x.n, 90).replace(/\.$/, ''), who = tidy(x.who, 170), pay = tidy(x.pay, 230), back = tidy(x.back, 280), by = tidy(x.by, 110).replace(/\.$/, '');
    if (n.length < 4 || pay.length < 6) continue;
    const gone = item.ex ? strays(`${pay} ${back}`, item.ex) : [];
    if (gone.length) { bad.push(...gone); continue; }
    out.push({ k: x.k, n, ...(who ? { who } : {}), pay, ...(back ? { back } : {}), ...(by ? { by } : {}), ...(/^20\d\d-\d\d-\d\d$/.test(x.end) ? { end: x.end } : {}) });
  }
  return { out, bad };
}

// One bill's answer, checked. Returns { ok, reading } or { error }.
// Is every part of a quote in the text? Parts are joined by "..." where Claude left something out.
export function quoted(q, text) {
  const hay = squash(text), parts = String(q || '').split(/\s*(?:\[\.\.\.\]|\.\.\.|\u2026)\s*/).map(squash).filter(x => x.length > 8);
  return parts.length > 0 && parts.every(p => hay.includes(p));
}

export function checkReading(o, item) {
  if (!o || typeof o !== 'object') return { error: 'no answer' };
  const v = String(o.v || '').toLowerCase();
  if (!['nuclear', 'affects', 'no', 'unsure'].includes(v)) return { error: `"v" is ${JSON.stringify(o.v)}` };
  const c = ['high', 'medium', 'low'].includes(o.c) ? o.c : 'medium';
  const base = { v, c, th: item.th, from: item.from, nuc: item.nuc || 0, ...(item.sig ? { sig: item.sig } : {}), ...(item.v ? { ver: item.v } : {}), ...(item.xv ? { xv: item.xv } : {}), ...(item.again === 'second' ? { second: true } : {}) };
  if (v === 'no' || (v === 'unsure' && !o.s)) return { reading: base };
  const h = tidy(o.h, 110).replace(/\.$/, ''), s = outward(tidy(o.s, 520)), w = outward(tidy(o.w, 320));
  if (h.length < 8 || s.length < 20) return { error: '"h" or "s" is missing' };
  if (!['helps', 'hurts', 'mixed', 'neutral'].includes(o.e)) return { error: `"e" is ${JSON.stringify(o.e)}` };
  const i = Number(o.i);
  if (![1, 2, 3].includes(i)) return { error: `"i" is ${JSON.stringify(o.i)}` };
  const t = [...new Set((Array.isArray(o.t) ? o.t : []).filter(x => TOPICS.has(x)))].slice(0, 4);
  let q = String(o.q || '').replace(/\{[+-]|[+-]\}/g, '').replace(/\s+/g, ' ').trim().replace(/^["\u201c]|["\u201d]$/g, '');
  let quoteError = '';
  if (q && item.from === 'text') {
    if (!quoted(q, item.ex)) { quoteError = 'the quote is not in the text'; q = ''; }
  } else if (item.from !== 'text') q = '';
  const offers = LAWS.includes(item.stage) && item.from === 'text' ? offersOf(o.o, item) : null;
  if (offers?.bad.length && !quoteError) quoteError = `${offers.bad.slice(0, 3).join(' and ')} in "o" is not in the text`;
  const ch = item.diff ? tidy(o.ch, 260) || 'Nothing that matters to nuclear power changed.' : '';
  return { reading: { ...base, h, s, ...(w ? { w } : {}), e: o.e, i, t: t.length ? t : ['general'], ...(q ? { q: q.slice(0, 260) } : {}), ...(offers ? { o: offers.out } : {}), ...(ch ? { ch } : {}) }, quoteError };
}

const billBlock = b => [
  `=== id: ${b.id}`, `${b.st} ${b.num} (${b.stage.replace('_', ' ')}${b.res ? ', a resolution' : ''}${b.v ? `, ${b.v}` : ''})`, `Title: ${b.title}`,
  ...(b.desc && b.from === 'text' ? [`Official summary: ${b.desc.slice(0, 700)}`] : []), `Flagged because ${b.why}.`, b.from === 'text' ? 'Text:' : 'No text available, only the title and official summary:', b.ex, '',
  ...(b.diff && b.was ? [`An earlier version was read before, and described like this: "${b.was.h}. ${b.was.s}"`, 'What is different in this version:', ...b.diff.list.map(x => (x.was && x.now ? `Reworded, from: ${x.was}\n          to: ${x.now}` : x.now ? `New: ${x.now}` : `Gone: ${x.was}`)), ...(b.diff.more ? [`(${b.diff.more} other sentences also changed.)`] : []), ''] : []),
].join('\n');
const triageBlock = b => [`=== id: ${b.id}`, `${b.st} ${b.num}: ${b.title.slice(0, 300)}`, ...(b.desc && b.from !== 'text' ? [`Summary: ${b.desc.slice(0, 500)}`] : []), ...(b.snips || []).map(s => `- "${s}"`), ''].join('\n');

function packs(ids, items) {
  const out = [];
  let cur = [], size = 0;
  for (const id of ids) {
    const n = billBlock(items[id]).length;
    if (cur.length && (size + n > READ_CHARS || (cur.length >= READ_MAX && (size + n > SHORT_CHARS || cur.length >= SHORT_MAX)))) { out.push(cur); cur = []; size = 0; }
    cur.push(id); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

export function next(dir) {
  const q = json(path.join(dir, 'queue.json'), null);
  if (!q) throw new Error('queue.json is missing');
  const S = json(path.join(dir, 'state.json'), { triage: {}, readings: {}, tries: {}, batches: {}, notes: {} });
  const file = (...p) => path.join(dir, ...p);
  const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

  // take in the answers that have arrived
  for (const [name, b] of Object.entries(S.batches)) {
    const f = file('answers', `${name}.json`);
    if (b.done || !fs.existsSync(f)) continue;
    const got = parse(fs.readFileSync(f, 'utf8'));
    const again = [];
    for (const id of b.ids) {
      const it = q.items[id];
      if (b.kind === 'triage') {
        const v = got && !Array.isArray(got) ? got[id] : undefined;
        if (v === 1 || v === 0 || v === '1' || v === '0' || v === true || v === false) S.triage[id] = Number(v); else again.push(id);
      } else {
        const o = Array.isArray(got) ? got.find(x => x && x.id === id) : got && got[id];
        const r = checkReading(o, it);
        if (r.reading && !(r.quoteError && (S.tries[id] || 0) < 1)) S.readings[id] = r.reading;
        else { again.push(id); S.notes[id] = r.quoteError || r.error; }
      }
    }
    b.done = true;
    for (const id of again) {
      S.tries[id] = (S.tries[id] || 0) + 1;
      if (S.tries[id] >= TRIES) { if (b.kind === 'triage') S.triage[id] = 1; else S.readings[id] = { v: 'unsure', c: 'low', th: it0(q, id).th, from: it0(q, id).from, failed: true }; }
    }
  }

  // batches still to hand out
  const open = [];
  const issue = (kind, ids, body, head) => {
    const name = `${kind}-${String(Object.keys(S.batches).filter(n => n.startsWith(kind)).length + 1).padStart(2, '0')}`;
    put(file('batches', `${name}.md`), `${head}\n\n${body}`);
    S.batches[name] = { kind, ids, done: false };
    open.push(name);
  };
  for (const [name, b] of Object.entries(S.batches)) if (!b.done) open.push(name);
  const inFlight = new Set(Object.values(S.batches).filter(b => !b.done).flatMap(b => b.ids));
  const todoT = q.triage.filter(id => S.triage[id] === undefined && !inFlight.has(id));
  const [tHead, rHead, sHead] = ['triage.md', 'read.md', 'second.md'].map(f => fs.readFileSync(path.join(HERE, f), 'utf8').trim());
  for (let i = 0; i < todoT.length; i += TRIAGE_PACK) { const ids = todoT.slice(i, i + TRIAGE_PACK); issue('triage', ids, ids.map(id => triageBlock(q.items[id])).join('\n'), tHead); }
  if (!open.length) {
    const ids = [...q.read, ...q.triage.filter(id => S.triage[id] === 1)].filter(id => !S.readings[id] && !inFlight.has(id));
    const hand = (kind, some, head) => { for (const p of packs(some, q.items)) issue(kind, p, p.map(id => billBlock(q.items[id]) + (S.notes[id] ? `(Your last answer for this bill was sent back: ${S.notes[id]}.)\n` : '')).join('\n'), head); };
    const hard = id => q.items[id].again === 'second';      // laws the first reader couldn't judge, for a stronger model
    hand('read', ids.filter(id => !hard(id)), rHead); hand('second', ids.filter(hard), `${rHead}\n\n${sHead}`);
  }
  put(file('state.json'), JSON.stringify(S));
  // what has been accepted so far, so a session that has to stop early still leaves its work behind
  const readings = { ...S.readings };
  for (const id of q.triage) if (S.triage[id] === 0) readings[id] = { v: 'no', c: 'medium', by: 'triage', th: q.items[id].th, from: q.items[id].from, nuc: q.items[id].nuc || 0, ...(q.items[id].sig ? { sig: q.items[id].sig } : {}) };
  put(file('readings.json'), JSON.stringify({ date: q.date, done: !open.length, readings }));
  fs.mkdirSync(file('answers'), { recursive: true });
  return { open: open.map(n => ({ name: n, kind: S.batches[n].kind, bills: S.batches[n].ids.length, batch: file('batches', `${n}.md`), answer: file('answers', `${n}.json`) })), done: !open.length, q, S, readings };
}
const it0 = (q, id) => q.items[id] || {};

// Has nobody scraped since yesterday? GitHub now and then starts a scheduled run hours late, or not at all.
export function missed(status, now = Date.now()) {
  const last = Object.values(status || {}).map(s => s.tried || '').sort().pop();
  return !last || now - Date.parse(last) > 15 * 3600e3;
}
