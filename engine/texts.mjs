// Bill texts: download one from the legislature's own site, turn it into plain text, cut it down to the passages
// worth reading, and fingerprint it so near-copies in other states can be found.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  let lines = String(t).replace(/\r/g, '').replace(/\u00a0/g, ' ').split('\n');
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
const BAN = /\b(moratorium|no (?:construction|certificate|permit|license|person|new|electric|utility|site)\b[^.]{0,200}\bnuclear|nuclear[^.]{0,240}\b(?:shall not|may not|until|prohibited)\b|demonstrable technology|disposal of high[- ]level)/i;
const nuclearIn = s => (s.match(STRONG) || []).length;
// In a thousand-page bill, pages of old law mention nuclear more often than the one paragraph being changed. So what
// is added or struck counts for more than what is only reprinted, and a ban for more than a definition.
const changed = p => Math.min(3, [...p.matchAll(/\{\+([\s\S]*?)(?:\+\}|$)|\{-([\s\S]*?)(?:-\}|$)/g)].filter(m => nuclearIn(m[1] || m[2] || '')).length);
const score = p => nuclearIn(p) * 6 + (p.match(ENERGY) || []).length * 2 + (DEFINITION.test(p) && (p.match(ENERGY) || nuclearIn(p)) ? 5 : 0) + changed(p) * 30 + (nuclearIn(p) && BAN.test(p) ? 40 : 0);
// How passages are picked. Raise it when that changes, and long bills already read are cut and read again (LONG).
export const EXCERPT_V = 2, LONG = 60000;

// The passages worth a reader's tokens: the opening (title and enacting clause), then the paragraphs that most
// concern nuclear and power, with their neighbors for context, in the bill's own order.
export function excerpt(text, { maxChars = 9000, head = 1100 } = {}) {
  const t = String(text || '').trim();
  if (t.length <= maxChars) return t;
  let paras = t.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  const middle = paras.map(p => p.length).sort((a, b) => a - b)[Math.floor(paras.length / 2)];
  if (paras.length < 8 || middle < 130 || paras.some(p => p.length > maxChars / 2)) {   // flowing text, or a line at a time: cut into ~700-character chunks at sentence ends
    paras = [];
    let cur = '';
    for (const sentence of t.replace(/\s*\n\s*/g, ' ').split(/(?<=[.;:])\s+/)) {
      cur += (cur ? ' ' : '') + sentence;
      if (cur.length > 700) { paras.push(cur); cur = ''; }
    }
    if (cur) paras.push(cur);
  }
  const keep = new Set();
  const lead = Math.min(head, maxChars / 4);
  const budget = maxChars - lead;
  let used = 0;
  const scored = paras.map((p, i) => ({ i, s: score(p) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
  for (const { i, s } of scored) {
    for (const j of s >= 6 ? [i, i - 1, i + 1] : [i]) {
      if (j < 0 || j >= paras.length || keep.has(j)) continue;
      const cost = Math.min(paras[j].length, 2000) + 6;
      if (used + cost > budget) continue;
      keep.add(j); used += cost;
    }
    if (used >= budget) break;
  }
  const out = [t.slice(0, lead).trim()];
  let last = -2;
  for (let j = 0; j < paras.length; j++) {
    if (!keep.has(j)) continue;
    if (j !== last + 1) out.push('[...]');
    out.push(paras[j].length > 2000 ? paras[j].slice(0, 2000) + ' [...]' : paras[j]);
    last = j;
  }
  if (last !== paras.length - 1) out.push('[...]');
  return out.join('\n\n');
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
