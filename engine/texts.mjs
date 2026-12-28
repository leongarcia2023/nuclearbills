// Bill texts: download one from the legislature's own site, turn it into plain text, cut it down to the passages
// worth reading, and fingerprint it so near-copies in other states can be found.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { LAWS } from './queue.mjs';
import { isBudget } from './rules.mjs';
import { sleep } from './util.mjs';

// Raise this when the way texts are read changes, or the keyword rules do: every state then scans its bills again, once.
export const TEXT_V = 3;
const UA = 'Mozilla/5.0 (compatible; nuclearbills/2.0; +https://leonmgarcia.com/nuclearbills/)';
const lastHit = new Map();

// One request at a time to any one host, with a gap between them.
async function polite(url, gapMs) {
  const host = new URL(url).host;
  const wait = (lastHit.get(host) || 0) + gapMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}

// The newest version of a bill, and the link to read it by.
// PDFs before web pages, which often wrap the text in the site's own menus. Texas is the other way round: its web
// version is the bare bill, and its PDFs stretch every line until the words come out in the wrong order.
const RANK = t => (/pdf/i.test(t) ? 0 : /html/i.test(t) ? 1 : /xml/i.test(t) ? 3 : /word|officedocument|rtf/i.test(t) ? 4 : 2);
export function newestVersion(bill, { htmlFirst = false } = {}) {
  const versions = (bill.versions || []).filter(v => (v.links || []).some(l => /^https?:\/\//.test(l.url || '')));
  if (!versions.length) return null;
  const best = versions.map((v, i) => ({ v, i })).sort((a, b) => String(a.v.date || '').localeCompare(String(b.v.date || '')) || a.i - b.i).pop().v;
  const rank = l => (htmlFirst && /html/i.test(l.media_type || l.url) ? -1 : RANK(l.media_type || l.url));
  const links = best.links.filter(l => /^https?:\/\//.test(l.url || '')).sort((a, b) => rank(a) - rank(b));
  return { url: links[0].url, alt: links.slice(1).map(l => l.url), note: String(best.note || '').replace(/\s+/g, ' ').trim().slice(0, 80), date: String(best.date || '').slice(0, 10) };
}

export async function fetchText(url, { timeoutMs = 45000, maxBytes = 30e6, gapMs = 700 } = {}) {
  await polite(url, gapMs);
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/pdf,text/html,text/plain;q=0.9,*/*;q=0.5' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error(`too large (${buf.length} bytes)`);
  return toText(buf, (res.headers.get('content-type') || '').toLowerCase());
}

export async function toText(buf, type = '') {
  if (type.includes('pdf') || buf.subarray(0, 5).toString('latin1') === '%PDF-') return cleanLines(await pdfToText(buf));
  if (buf.subarray(0, 2).toString('latin1') === 'PK') return cleanLines(await docxToText(buf));
  const start = buf.subarray(0, 600).toString('latin1');
  const text = decode(buf, type, start);
  if (/^\s*\{\\rtf/.test(start)) return cleanLines(rtfToText(text));
  if (type.includes('html') || type.includes('xml') || /^\s*(\ufeff)?<(!doctype|html|\?xml|body|div|p|table)/i.test(start)) return htmlToText(text);
  if (type.startsWith('text/')) return cleanLines(text);
  return null;
}

function decode(buf, type, start) {
  const cs = (/charset=["']?([\w-]+)/i.exec(type) || /charset=["']?([\w-]+)/i.exec(start) || [])[1] || 'utf-8';
  try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
}

function run(cmd, args, name) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    const out = [];
    p.stdout.on('data', d => out.push(d));
    p.on('error', e => reject(new Error(`${name}: ${e.message}`)));
    p.on('close', code => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(`${name} exited ${code}`))));
  });
}
async function viaFile(buf, ext, fn) {
  const file = path.join(os.tmpdir(), `nb-${process.pid}-${crypto.randomBytes(6).toString('hex')}.${ext}`);
  fs.writeFileSync(file, buf);
  try { return await fn(file); } finally { fs.rmSync(file, { force: true }); }
}
const pdfToText = buf => viaFile(buf, 'pdf', f => run('pdftotext', ['-layout', '-enc', 'UTF-8', '-nopgbrk', f, '-'], 'pdftotext'));
const docxToText = buf => viaFile(buf, 'docx', async f => htmlToText((await run('unzip', ['-p', f, 'word/document.xml'], 'unzip')).replace(/<\/w:p>/g, '\n').replace(/<w:(tab|br)[^>]*>/g, ' ').replace(/<w:t[^>]*>|<\/w:t>/g, '')));
const rtfToText = t => t.replace(/\\par[d]?\b/g, '\n').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\'([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', sect: '\u00a7', mdash: '\u2014', ndash: '\u2013', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c' };
// Where a web page marks what the bill adds to the law and what it strikes, the text keeps that: {+added+}, {-struck-}.
export const unmark = t => String(t || '').replace(/\{[+-]|[+-]\}/g, '');
export function htmlToText(html) {
  return cleanLines(html
    .replace(/<(script|style|head|noscript|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(u|ins)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m, tag, x) => (/[A-Za-z0-9]/.test(x.replace(/<[^>]*>|&\w+;/g, '')) ? `{+${x}+}` : x))
    .replace(/<(s|strike|del)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m, tag, x) => (/[A-Za-z0-9]/.test(x.replace(/<[^>]*>|&\w+;/g, '')) ? `{-${x}-}` : x))
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d|\/section|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<(p|div|li|tr|h\d|section)\b[^>]*>/gi, '\n')
    .replace(/<\/?(span|b|i|em|strong|font|a|sub|sup|small|big|tt|w)\b[^>]*>/gi, '')      // inside a word, as in South Carolina's S<span>ection</span>
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }))
    .replace(/\+\}(\s*)\{\+/g, '$1').replace(/-\}(\s*)\{-/g, '$1')      // each printed line is marked on its own
    .replace(/\{([+-])\s+/g, '{$1').replace(/\s+([+-])\}/g, '$1}')
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n');
}

// Legislative texts number their lines, on the left (most states) or the right (Ohio). Take the numbers off, but only
// where they really count up line by line: a line may also begin with "30 days" or end with "2027".
function unnumber(lines, re) {
  const hits = [];
  lines.forEach((l, i) => { const m = re.exec(l); if (m) hits.push([i, Number(m[1]), m.index + m[0].trimEnd().length]); });
  // a margin number has its neighbor in the count close by: the next line's, or the fifth line's where only those are numbered
  const chain = step => hits.filter(([, n], k) => [1, 2, 3].some(j => hits[k + j]?.[1] - n === step || n - hits[k - j]?.[1] === step));
  const best = [1, 5].map(chain).sort((a, b) => b.length - a.length)[0];
  if (best.length < 8 || best.length < hits.length * 0.5) return lines;
  const column = best.map(h => h[2]).sort((a, b) => a - b)[Math.floor(best.length / 2)];
  const out = lines.slice();
  for (const [i, , at] of best) if (Math.abs(at - column) <= 3) out[i] = out[i].replace(re, '');
  return out;
}
// Double-spaced bills come out with an empty line or two after every printed line. Those aren't paragraphs.
function singleSpace(lines) {
  const full = lines.map((l, i) => i).filter(i => lines[i].trim());
  if (full.length < 12) return lines;
  const middle = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const gaps = full.slice(1).map((i, k) => i - full[k] - 1), usual = middle(gaps);
  if (!usual || middle(full.map(i => lines[i].trim().length)) > 130) return lines;      // single-spaced, or a whole paragraph to a line
  return full.flatMap((i, k) => (k && gaps[k - 1] > usual ? ['', lines[i]] : [lines[i]]));
}
// A word cut at the end of a line is joined up again. A compound that happens to break there keeps its hyphen.
const COMPOUND = /^(zero|carbon|low|non|co|behind|the|clean|net|emissions?|micro|multi|self|long|short|high|large|small|state|rate|base|load|cost|risk|two|three|four|one|public|private|on|off|in|re|pre|post|anti|inter|intra|utility|grid|energy|power|fuel|first|third|full|half|well|year|day)$/i;

// The plain text of a bill: numbers, page furniture and stray spacing gone, lines rejoined.
export function cleanLines(t) {
  let lines = String(t).replace(/\r|[\u200b-\u200f\ufeff]/g, '').replace(/\u00a0/g, ' ').split('\n');
  // Minnesota numbers its lines with the page: 24.13
  const paged = /^\s*\d{1,3}\.\d{1,2}(?=\s|$)/, filled = lines.filter(l => l.trim());
  if (filled.length > 12 && filled.filter(l => paged.test(l)).length > filled.length * 0.5) lines = lines.map(l => l.replace(paged, ''));
  lines = unnumber(unnumber(lines, /^\s*(\d{1,5})(?=\s|$)/), /\s{2,}(\d{1,5})\s*$/);
  lines = lines.map(l => (/^\s*(page \d+( of \d+)?|\d+|-\s?\d+\s?-)\s*$/i.test(l) ? '' : l));
  return singleSpace(lines)
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/([A-Za-z]+)-\n(?=[a-z])/g, (m, w) => (COMPOUND.test(w) ? `${w}-` : w))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const STRONG = /\b(nuclear|reactors?|uranium|fission\w*|fusion (energy|power|machines?|devices?)|radioactive|radiological|spent fuel|SMRs?|micro-?reactors?|HALEU|thorium|decommission\w*|isotopes?)\b/gi;
const ENERGY = /\b(clean energy|zero[- ](carbon|emissions?)|carbon[- ]free|renewable|portfolio standard|baseload|dispatchable|firm (power|capacity|resources?)|resource adequacy|capacity|integrated resource|data cent(er|re)s?|large (electric )?loads?|co-?locat\w*|behind[- ]the[- ]meter|interconnection|transmission|generators?|generat(ing|ion) (facility|facilities|unit|units|resource|resources|stations?)|power plants?|electric (utility|utilities|generation|company|companies)|public utilit\w*|cost recovery|rate ?payers?|siting|certificate of (public )?(convenience|need)|emissions?|greenhouse|electricity)\b/gi;
const DEFINITION = /["\u201c'\u2018][^"\u201d'\u2019]{2,80}["\u201d'\u2019]\s+(means|includes|shall mean)\b/i;
// A ban on new reactors, or the words of one being lifted.
const BAN = /\b(moratorium|no (?:construction|certificate|permit|license|person|new|electric|utility|site)\b[^.]{0,200}\bnuclear|nuclear (?:(?:power|electric|energy|generating|generation|fission) )*(?:plants?|facilit\w+|reactors?|stations?)\b[^.]{0,160}\b(?:shall not|may not|prohibited)\b|(?:shall not|may not|prohibit\w*)\b[^.]{0,120}\b(?:construct|build|site|licens|certif)\w*[^.]{0,120}\bnuclear|demonstrable technology|disposal of high[- ]level)/i;
const LIMIT = /\b(moratorium|no (?:new )?construction|demonstrable technology|disposal of high[- ]level)/i;      // its plainest words
const nuclearIn = s => (s.match(STRONG) || []).length;
const score = p => nuclearIn(p) * 6 + (p.match(ENERGY) || []).length * 2 + (DEFINITION.test(p) && (p.match(ENERGY) || nuclearIn(p)) ? 5 : 0);
// In a thousand-page bill, pages of old law mention nuclear more often than the one paragraph being changed. So there,
// what is added or struck counts for more than what is only reprinted, and a ban for more than a definition.
// An uprate is a reactor's too, and Virginia wrote a whole law about them (HB 369, 2026) without the word nuclear.
const NAMED = /\b(nuclear|reactors?|uranium|fission\w*|fusion (energy|power|machines?|devices?)|radioactive|spent fuel|SMRs?|HALEU|thorium|atomic energy|uprat(?:es?|ed|ing)|thermal power output)\b/gi;
const MARKET = /\b(integrated resource plan\w*|(clean|carbon[- ]free|zero[- ]carbon|zero[- ]emissions?) (energy|electricity|resources?|generation|power|facilit\w+|credits?)|portfolio standard|baseload|dispatchable|firm (power|capacity|resources?)|resource adequacy|large (electric )?loads?|data cent(er|re)s?|cost recovery|construction work in progress|certificate of (public )?(convenience|need)|new generation)\b/gi;
const NAMES = new RegExp(NAMED.source, 'i'), AMOUNTS = /\d,\d{3}\b/;      // is there one, and where
// What a law does about nuclear, against what it only mentions.
const ACTION = /\b(advanced (?:nuclear|reactors?)|new nuclear|small modular|micro-?reactors?|site readiness|construct\w*|pilot|programs?|grants?|loans?|fund(?:ing|ed)?|study|task force|working group|council|tax credits?|exempt\w*|incentives?|procure\w*|solicitations?|authority|establish\w*|creat(?:e|es|ed)|long-term (?:contract|pricing)|early site permit|licens\w+)\b/gi;
// How a plant's cost is paid before it runs. No other clause of a power bill matters as much to a reactor.
const PAYS = /\b(construction work in progress|CWIP|early site permit|abandon\w* (?:plant|costs?)|(?:cost|price) overruns?)\b/i;
// Maryland and Colorado print what they add in capitals.
const changes = p => [...p.matchAll(/\{\+([\s\S]*?)(?:\+\}|$)|\{-([\s\S]*?)(?:-\}|$)|(\b[A-Z][A-Z0-9 ,;:.()'"\u2018-\u201d\u00a7/-]{40,})/g)].map(m => ({ add: m[2] == null, s: (m[1] ?? m[2] ?? m[3] ?? '').trim() })).filter((c, i, all) => all.findIndex(x => x.s === c.s) === i);
function scoreLong(text) {
  const p = text.replace(/[\u2010-\u2015]/g, '-');
  const n = (p.match(NAMED) || []).length, market = new Set((p.match(MARKET) || []).map(w => w.toLowerCase())).size;
  const by = changes(p).filter(c => (n ? c.s.match(NAMED) || /megawatt/i.test(c.s) : c.add && c.s.match(MARKET))), weight = by.reduce((t, c) => t + Math.min(30, 8 + c.s.length / 8) * (c.add ? 1 : 0.4), 0);
  const power = Math.min((p.match(ENERGY) || []).length, 6);
  if (!n) return power * 2 + Math.min(market, 3) * 8 + Math.min(20, weight) + (PAYS.test(p) ? 20 : 0);
  const does = new Set((p.match(ACTION) || []).map(w => w.toLowerCase())).size, gone = by.reduce((t, c) => t + (c.add ? 0 : c.s.length), 0) > p.length * 0.75 && !LIMIT.test(p);
  const base = Math.min(n, 4) * 5 + Math.min(does, 5) * 6 + power + Math.min(market, 3) * 4 + Math.min(80, weight) + (BAN.test(p) ? 30 : 0) + (LIMIT.test(p) ? 40 : 0) + (by.some(c => BAN.test(c.s)) ? 80 : 0) - (DEFINITION.test(p) ? 15 : 0);
  return gone ? base / 2 : base;      // old law on its way out says less than what replaces it
}
// How passages are picked. Raise it when that changes for the better, and every long bill already read is cut and read
// again (LONG). To have only some bills read again, long or short, mark their readings redo (reread in queue.mjs).
export const EXCERPT_V = 3, LONG = 60000;
// How much of a bill a reader gets. Most laws whole, because people act on what the page says of them: Kentucky's SB 57 was
// read from 3,300 characters, and the page gave its site grants the limit of another program. Least of one that died.
export const room = (stage, length, second) => (second || LAWS.includes(stage) ? 24000 : length <= LONG && ['died', 'failed', 'vetoed'].includes(stage) ? 2600 : 9000);

// The line at the top or foot of every printed page: "SB0025 Enrolled - 964 - LRB104 07069 BAB 17106 b".
const HEADING = /LRB|engrossment|engrossed|\benrolled\b|governor ch\.|laws of|public act no|bill no\. #$|session law #|\bpage #|^(?:HEA|LB|SS#|[HS]\.?B\.?|HF|SF|AB) ?#|^[\u2013\u2014-]? ?# ?[\u2013\u2014-]?$|^# #$/i;
function dropHeadings(t) {
  const lines = t.split('\n'), shape = l => l.trim().replace(/\d+/g, '#'), seen = new Map();
  for (const l of lines) if (/\d/.test(l) && l.length < 100) seen.set(shape(l), (seen.get(shape(l)) || 0) + 1);
  return lines.filter(l => !(seen.get(shape(l)) >= 8 && HEADING.test(shape(l)))).join('\n');
}
// Running text in pieces of about 700 characters that end where a sentence does, or where a new section starts. What was
// being added or struck when one ended still is when the next begins. The dots that lead to an amount end nothing.
function pieces(t) {
  const out = [];
  let cur = '', open = '';
  const end = () => { if (cur) out.push(cur); cur = ''; };
  const sentences = t.replace(/\s*\n\s*/g, ' ').replace(/-\} \{-|\+\} \{\+/g, ' ').split(/(?<=[.;:][+-]?\}?)(?<!\. ?\.)\s+/).flatMap(x => (x.length > 1100 ? x.match(/.{1,700}(?:,(?=\s)|\s(?=(?:and|or|if|unless|except) )|$)|.{1,900}(?=\s|$)|.+/g) : [x])).map(x => x.trim()).filter(Boolean);
  for (const sentence of sentences) {
    if (cur.length > 200 && /^(?:\{[+-])?\W{0,3}(?:sec(?:tion|\.)|article|\u00a7) ?[\dIVX]/i.test(sentence)) end();
    cur += (cur ? ' ' : '') + sentence;
    if (cur.length > 700) end();
  }
  end();
  return out.map(p => {
    const from = open;
    for (const m of p.matchAll(/\{([+-])|[+-]\}/g)) open = m[1] || '';
    return `${from ? `{${from}` : ''}${p}${open ? `${open}}` : ''}`;
  });
}
// What a passage says around its words on nuclear and power, to tell whether another one has said it already.
const grams = p => {
  const near = [...p.matchAll(NAMED), ...p.matchAll(MARKET)].map(m => p.slice(Math.max(0, m.index - 70), m.index + 90)).join(' ') || p, w = near.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  return new Set(w.slice(3).map((_, i) => w.slice(i, i + 4).join(' ')));
};

// The passages worth a reader's tokens: the opening (title and enacting clause), then the paragraphs that most
// concern nuclear and power, with their neighbors for context, in the bill's own order. Whatever names nuclear is why the
// bill was caught, so the best of it always gets in.
export function excerpt(text, { maxChars = 9000, head = 1100 } = {}) {
  let t = String(text || '').trim();
  if (t.length <= maxChars) return t;
  const long = t.length > LONG, budgetBill = isBudget(t);
  if (long) t = dropHeadings(t);
  let paras = t.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const middle = paras.map(p => p.length).sort((a, b) => a - b)[Math.floor(paras.length / 2)];
  if (long || paras.length < 8 || middle < 130 || paras.some(p => p.length > maxChars / 2)) paras = pieces(t);      // flowing text, or a line at a time
  const keep = new Set(), had = new Set();
  const lead = Math.min(long ? head * 0.6 : head, maxChars / 4);
  const budget = maxChars - lead, most = Math.min(Math.max(2000, maxChars / 5), budget - 6);
  let used = 0;
  const scored = paras.map((p, i) => ({ i, s: long ? scoreLong(p) : score(p), named: Boolean(p.match(NAMED)) })).filter(x => x.s > 0 || x.named).sort((a, b) => b.s - a.s || a.i - b.i);
  const naming = scored.filter(x => x.named), others = scored.filter(x => !x.named);
  const take = j => {
    const cost = Math.min(paras[j].length, most) + 6;
    if (keep.has(j) || used + cost > budget) return false;
    keep.add(j); used += cost;
    return true;
  };
  // A paragraph too long to show whole is shown from just before its first word on nuclear.
  const cut = p => {
    if (p.length <= most) return p;
    const at = Math.max(0, Math.min(p.search(NAMES) - Math.round(most * 0.3), p.length - most)), from = at ? p.indexOf(' ', at) + 1 : 0;
    return `${from ? '[...] ' : ''}${p.slice(from, from + most)}${from + most < p.length ? ' [...]' : ''}`;
  };
  if (budgetBill && naming.length) {
    // The lines that name nuclear and nothing else, each with its amount if that comes in the next piece. Then what
    // stands before them, which says whose money it is. A large state's budget has more of them than fit, so a line
    // much like one before it waits, and those on radioactive waste and materials, which every budget has, come last.
    const later = p => {
      const g = grams(p), again = [...g].filter(w => had.has(w)).length > g.size * 0.5;
      for (const w of g) had.add(w);
      return (p.match(NAMED).every(w => /^radioactive$/i.test(w)) ? 2 : 0) + (again ? 1 : 0);
    };
    const lines = naming.map(({ i }) => ({ i, l: later(paras[i]) })).sort((x, y) => x.l - y.l).map(x => x.i);
    for (const i of lines) if (take(i) && i + 1 < paras.length && !AMOUNTS.test(paras[i].slice(paras[i].search(NAMES)))) take(i + 1);
    for (const i of lines) if (i) take(i - 1);
  } else if (long) {
    // The best passage, then the next best, and so on. Each one taken makes its neighbors worth a little less, so that a
    // long section on fees doesn't crowd out the rest, and the same definition in one Act after another is read once.
    let bans = 0;
    const pick = (list, limit) => {
      while (list.length && used < limit - 200) {
        let best = 0, top = -1;
        list.forEach((x, k) => { let v = x.s; for (const j of keep) if (Math.abs(j - x.i) <= 15) v *= 0.88; if (v > top) { top = v; best = k; } });
        const [{ i }] = list.splice(best, 1), g = grams(paras[i]);
        if (keep.has(i) || [...g].filter(x => had.has(x)).length > g.size * 0.5 || !take(i)) continue;
        for (const x of g) had.add(x);
        // a limit on new reactors is read with what comes after it, where the exceptions are
        if (!bans && paras[i].match(NAMED) && LIMIT.test(paras[i])) { bans++; if (paras[i + 1] && !keep.has(i + 1)) take(i + 1); }
      }
    };
    // What names nuclear comes first, with a quarter kept for what the bill does to the power business around it.
    const named = naming.slice(0, 500), rest = others.slice(0, 300);
    pick(named, budget * 0.75); pick(rest, budget); pick(named, budget);
  } else {
    // Energy law is wordy, and used to crowd out the one line that names nuclear. So up to half the room is for those.
    for (const { i } of naming) { if (used > budget / 2) break; take(i); }
    for (const { i, s } of scored) {
      for (const j of s >= 6 ? [i, i - 1, i + 1] : [i]) if (j >= 0 && j < paras.length && !keep.has(j)) take(j);
      if (used >= budget) break;
    }
  }
  const out = [t.slice(0, lead).trim()];
  let last = -2;
  for (let j = 0; j < paras.length; j++) {
    if (!keep.has(j)) continue;
    if (j !== last + 1) out.push('[...]');
    out.push(cut(paras[j]));
    last = j;
  }
  if (last !== paras.length - 1) out.push('[...]');
  return out.join('\n\n');
}

// What an amendment changed, sentence by sentence: { was, now } for one that was reworded, or only one of the two. The title
// page, new numbering, page headers and lines that break elsewhere aren't changes. "May" that turns into "shall" is.
const STARTS = /\b(?:be it (?:further )?enacted|be it resolved|do enact as follows|hereby enacts?|it is enacted|do ordain|the people of the state of [a-z ]+, represented in|resolved,? (?:by|that))\b/i;
const FURNITURE = /^(?:page|concur|enrolled|engrossed|introduced|reprint(?:ed)?|copy|print(?:ed)?|version|pdf|lrb|lbd|sea|hea|act|chapter|laws|amended|as|by|and|the|of|to|in|a|an|[hsa]b?|[hs][fjcr]+|section|sections|subsection|paragraph|subdivision|sec)$|\d/;
const UNITS = /(\d[\d,.]*) +(days?|months?|years?|megawatts?|mw|kilowatts?|percent|members?|million|billion|thousand|dollars|feet|miles|hours|tons?)\b/g;
const wordsIn = t => t.toLowerCase().replace(/([a-z])- +([a-z])/g, '$1$2').replace(/,(?=\d{3}\b)/g, '').replace(UNITS, '$1_$2').match(/[$]?[a-z0-9_.%]*[a-z0-9_%]/g) || [];
const tells = (w, sentence) => (/^\$\d|%$|\d_[a-z]/.test(w) || (/^20\d\d$/.test(w) && /\b(?:by|before|after|until|later than|effective|expires?|beginning|through)\b/i.test(sentence)) || (!FURNITURE.test(w) && w.length > 1));
// What New Jersey, Maryland and New York print at the top or foot of a page, which lands in the middle of a sentence.
const headless = t => t.replace(/\b[AS]\d{1,5} [A-Z][A-Z.' -]+(?:, [A-Z][A-Z.' -]+)*(?= )/g, '').replace(/\*[hs][bjr]\d+\*|\b\d{1,3} (?:HOUSE|SENATE) BILL \d+\b|\b(?:HOUSE|SENATE) BILL \d+ \d{1,3}\b/g, '')
  .replace(/EXPLANATION--Matter in (?:italics|ITALICS)[^;]*;[^.]{0,80}omitted\.?/g, '').replace(/\bLBD\d+-\d+-\d+\b|\b[AS]\. \d+(?:--[A-Z])? \d{1,3}\b/g, '');
function sentencesOf(text) {
  const start = text.slice(0, Math.max(6000, text.length * 0.3)).search(STARTS), out = [];
  let label = '';
  for (const x of headless(text.slice(Math.max(0, start)).replace(/\s+/g, ' ')).replace(/ {2,}/g, ' ').split(/(?<=[.;:])(?<!\. ?\.)\s+/)) {
    const s = label + x;
    if (s.split(' ').length < 5) { label = `${s} `; continue; }      // "Sec. 4." belongs to what follows
    label = '';
    if (!/\bi (?:hereby )?certify|(?:president|secretary|president pro tempore) of the senate\b|speaker of the house|chief clerk|governor of the state/i.test(s)) out.push(s);
  }
  return out;
}
export function amendment(before, after, { wide = true, max = 3000 } = {}) {
  const long = Math.max(before.length, after.length) > (wide ? 400000 : LONG), weigh = s => scoreLong(s) + (/[$%]|\b(?:megawatts?|percent)\b/i.test(s) ? 8 : 0);
  const mark = text => sentencesOf(text).map((s, i) => { const w = wordsIn(s); return { s, i, w, k: w.filter(x => tells(x, s)).join(' ') }; });
  const A = mark(before), B = mark(after), inA = new Set(A.map(x => x.k)), inB = new Set(B.map(x => x.k));
  const odd = (list, other) => list.filter(x => x.k && !other.has(x.k)).map(x => ({ ...x, v: weigh(x.s) })).filter(x => (wide && !long) || x.v > 0).slice(0, 600);
  const gone = odd(A, inB), out = [];
  for (const b of odd(B, inA)) {
    const set = new Set(b.w);
    let best = null, top = 0.6;
    for (const a of gone) { if (a.used) continue; const n = a.w.filter(x => set.has(x)).length / Math.max(a.w.length, b.w.length); if (n > top) { top = n; best = a; } }
    if (best) best.used = true;
    // a sentence that only broke in another place, or grew a page header, has no word of its own
    if (best) { const had = new Set(best.w); if (![...b.w.filter(x => !had.has(x)), ...best.w.filter(x => !set.has(x))].some(x => tells(x, b.s))) continue; }
    out.push({ ...(best ? { was: best.s } : {}), now: b.s, v: Math.max(b.v, best?.v || 0), i: b.i });
  }
  for (const a of gone) if (!a.used) out.push({ was: a.s, v: a.v, i: a.i });
  // moved into a longer sentence, or split off from one: its words are all still there
  const flatA = ` ${A.map(x => x.k).join(' ')} `, flatB = ` ${B.map(x => x.k).join(' ')} `, still = (s, flat) => flat.includes(` ${wordsIn(s).filter(x => tells(x, s)).join(' ')} `);
  const real = out.filter(x => (x.was && x.now) || !(x.now ? still(x.now, flatA) : still(x.was, flatB)));
  const keep = [];
  let used = 0;
  for (const x of [...real].sort((x, y) => y.v - x.v || x.i - y.i)) { const n = Math.min(600, x.was?.length || 0) + Math.min(600, x.now?.length || 0); if (used + n > max && keep.length) continue; used += n; keep.push(x); }
  const cut = t => (t.length > 600 ? `${t.slice(0, 600)} [...]` : t);
  return { list: keep.sort((x, y) => x.i - y.i).map(x => ({ ...(x.was ? { was: cut(x.was) } : {}), ...(x.now ? { now: cut(x.now) } : {}) })), ...(real.length > keep.length ? { more: real.length - keep.length } : {}) };
}
const pack = t => zlib.gzipSync(t.slice(0, 600000)).toString('base64'), unpack = z => (z ? zlib.gunzipSync(Buffer.from(z, 'base64')).toString('utf8') : '');
// What is kept of a bill's text from night to night, and what has changed since the version Claude last read.
export function versions(old, th, plain, reading) {
  const whole = old?.gz ? unpack(old.gz) : old?.from === 'text' && old.ex && old.len <= unmark(old.ex).length + 60 ? unmark(old.ex) : '';
  if (old && old.th === th) return { gz: pack(plain), ...(old.base ? { base: old.base } : {}), ...(old.diff ? { diff: old.diff } : {}) };
  const last = old && reading && old.th === reading.th ? whole : unpack(old?.base);
  const diff = last && ['nuclear', 'affects', 'unsure'].includes(reading?.v) && amendment(last, plain, { wide: reading.v === 'nuclear' });
  return { gz: pack(plain), ...(last ? { base: pack(last) } : {}), ...(diff?.list?.length ? { diff } : {}) };
}

// MinHash over five-word shingles: two texts that share most of their wording share most of these numbers.
const K = 48;
export function signature(text) {
  const words = String(text).toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 2);
  if (words.length < 60) return '';
  const mins = new Uint32Array(K).fill(0xffffffff);
  for (let i = 0; i + 5 <= words.length; i++) {
    const h = crypto.createHash('md5').update(words.slice(i, i + 5).join(' ')).digest();
    const a = h.readUInt32LE(0), b = h.readUInt32LE(4) | 1;
    for (let k = 0; k < K; k++) { const v = (a + Math.imul(k, b)) >>> 0; if (v < mins[k]) mins[k] = v; }
  }
  return Buffer.from(mins.buffer).toString('base64');
}
export function similarity(a, b) {
  if (!a || !b) return 0;
  const x = Buffer.from(a, 'base64'), y = Buffer.from(b, 'base64');
  if (x.length !== y.length) return 0;
  let same = 0;
  for (let i = 0; i < x.length; i += 4) if (x.readUInt32LE(i) === y.readUInt32LE(i)) same++;
  return same / (x.length / 4);
}
