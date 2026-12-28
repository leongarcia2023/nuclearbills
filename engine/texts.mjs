// Bill texts: download one from the legislature's own site, turn it into plain text, cut it down to the passages
// worth reading, and fingerprint it so near-copies in other states can be found.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep } from './util.mjs';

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
const RANK = t => (/pdf/i.test(t) ? 0 : /html/i.test(t) ? 1 : /xml/i.test(t) ? 3 : /word|officedocument|rtf/i.test(t) ? 4 : 2);
export function newestVersion(bill) {
  const versions = (bill.versions || []).filter(v => (v.links || []).some(l => /^https?:\/\//.test(l.url || '')));
  if (!versions.length) return null;
  const best = versions.map((v, i) => ({ v, i })).sort((a, b) => String(a.v.date || '').localeCompare(String(b.v.date || '')) || a.i - b.i).pop().v;
  const links = best.links.filter(l => /^https?:\/\//.test(l.url || '')).sort((a, b) => RANK(a.media_type || a.url) - RANK(b.media_type || b.url));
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
const pdfToText = buf => viaFile(buf, 'pdf', f => run('pdftotext', ['-enc', 'UTF-8', '-nopgbrk', f, '-'], 'pdftotext'));
const docxToText = buf => viaFile(buf, 'docx', async f => htmlToText((await run('unzip', ['-p', f, 'word/document.xml'], 'unzip')).replace(/<\/w:p>/g, '\n').replace(/<w:(tab|br)[^>]*>/g, ' ').replace(/<w:t[^>]*>|<\/w:t>/g, '')));
const rtfToText = t => t.replace(/\\par[d]?\b/g, '\n').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\'([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', sect: '\u00a7', mdash: '\u2014', ndash: '\u2013', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c' };
export function htmlToText(html) {
  return cleanLines(html
    .replace(/<(script|style|head|noscript|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d|\/section|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<(p|div|li|tr|h\d|section)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }));
}

// Legislative PDFs carry line numbers in the margin and page furniture. Drop them and rejoin the prose.
export function cleanLines(t) {
  return String(t)
    .replace(/\r/g, '')
    .split('\n')
    .map(l => l.replace(/^\s*\d{1,3}(\s{1,}|$)/, '').replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(l => !/^(page \d+( of \d+)?|\d+|-\s?\d+\s?-)$/i.test(l))
    .join('\n')
    .replace(/(\w)-\n(?=[a-z])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const STRONG = /\b(nuclear|reactors?|uranium|fission\w*|fusion (energy|power|machines?|devices?)|radioactive|radiological|spent fuel|SMRs?|micro-?reactors?|HALEU|thorium|decommission\w*|isotopes?)\b/gi;
const ENERGY = /\b(clean energy|zero[- ](carbon|emissions?)|carbon[- ]free|renewable|portfolio standard|baseload|dispatchable|firm (power|capacity|resources?)|resource adequacy|capacity|integrated resource|data cent(er|re)s?|large (electric )?loads?|co-?locat\w*|behind[- ]the[- ]meter|interconnection|transmission|generators?|generat(ing|ion) (facility|facilities|unit|units|resource|resources|stations?)|power plants?|electric (utility|utilities|generation|company|companies)|public utilit\w*|cost recovery|rate ?payers?|siting|certificate of (public )?(convenience|need)|emissions?|greenhouse|electricity)\b/gi;
const DEFINITION = /["\u201c'\u2018][^"\u201d'\u2019]{2,80}["\u201d'\u2019]\s+(means|includes|shall mean)\b/i;
const score = p => (p.match(STRONG) || []).length * 6 + (p.match(ENERGY) || []).length * 2 + (DEFINITION.test(p) && (p.match(ENERGY) || p.match(STRONG)) ? 5 : 0);

// The passages worth a reader's tokens: the opening (title and enacting clause), then the paragraphs that most
// concern nuclear and power, with their neighbors for context, in the bill's own order.
export function excerpt(text, { maxChars = 9000, head = 1100 } = {}) {
  const t = String(text || '').trim();
  if (t.length <= maxChars) return t;
  let paras = t.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
  if (paras.length < 8 || paras.some(p => p.length > maxChars / 2)) {   // flowing text: cut into ~700-character chunks at sentence ends
    paras = [];
    let cur = '';
    for (const sentence of t.replace(/\n/g, ' ').split(/(?<=[.;:])\s+/)) {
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
