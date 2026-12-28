import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const sha = (s, n = 12) => crypto.createHash('sha1').update(s).digest('hex').slice(0, n);
export const tidy = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export const day = s => (s && /^\d{4}-\d{2}-\d{2}/.test(String(s)) ? String(s).slice(0, 10) : '');
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const todayUTC = () => process.env.NB_TODAY || new Date().toISOString().slice(0, 10);

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, obj, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pretty ? JSON.stringify(obj, null, 1) + '\n' : JSON.stringify(obj));
}
// One record per line inside a JSON array or map, so a day's change to a data file is a readable diff.
export function writeLines(file, obj) {
  const line = v => JSON.stringify(v);
  const body = Array.isArray(obj)
    ? '[\n' + obj.map(line).join(',\n') + '\n]\n'
    : '{\n' + Object.entries(obj).map(([k, v]) => `${JSON.stringify(k)}:${Array.isArray(v) && v.length && typeof v[0] === 'object' ? '[\n' + v.map(line).join(',\n') + '\n]' : line(v)}`).join(',\n') + '\n}\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

// "HB 0014" and "HB14" are the same bill.
export function normNumber(n) {
  return String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]+)0+(\d)/, '$1$2');
}
export function fmtNumber(n) {
  const s = String(n || '').trim().replace(/\s+/g, ' ');
  const m = s.replace(/\s+/g, '').match(/^([A-Za-z]+)0*(\d+[A-Za-z]?)$/);
  return m ? `${m[1].toUpperCase()} ${m[2]}` : s;
}
export const billId = (st, ses, num) => `${st}-${ses}-${normNumber(num)}`.toLowerCase();
