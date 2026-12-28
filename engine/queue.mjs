// What is waiting to be read, laid out for the reader (reader/reader.mjs). It goes to its own branch, replaced every
// night, so none of it piles up in the repository's history.
import fs from 'node:fs';
import path from 'node:path';
import { writeJson } from './util.mjs';

// Per night. The first nights have a backlog, the likeliest bills go first, and the rest wait their turn.
export const CAPS = { triage: Number(process.env.NB_MAX_TRIAGE || 600), read: Number(process.env.NB_MAX_READ || 160) };

const dead = s => s === 'died' || s === 'failed' || s === 'vetoed';
export function orderQueue(queue) {
  return [...queue].sort((a, b) => a.p - b.p || Number(dead(a.stage)) - Number(dead(b.stage)) || ((a.last?.d || '') < (b.last?.d || '') ? 1 : -1) || (a.id < b.id ? -1 : 1));
}

export function writeQueue(queue, records, today, dir = 'queue') {
  fs.rmSync(dir, { recursive: true, force: true });
  const all = orderQueue(queue);
  const read = all.filter(q => q.to === 'read').slice(0, CAPS.read);
  const triage = all.filter(q => q.to === 'triage').slice(0, CAPS.triage);
  const items = Object.fromEntries([...read, ...triage].map(q => [q.id, q]));
  writeJson(path.join(dir, 'queue.json'), { date: today, waiting: all.length, read: read.map(q => q.id), triage: triage.map(q => q.id), items });
  writeJson(path.join(dir, 'records.json'), Object.fromEntries(Object.keys(items).filter(id => records[id]).map(id => [id, records[id]])));
  for (const f of ['reader.mjs', 'read.md', 'triage.md']) if (fs.existsSync(path.join('reader', f))) fs.copyFileSync(path.join('reader', f), path.join(dir, f));
  return { read: read.length, triage: triage.length, waiting: all.length };
}
