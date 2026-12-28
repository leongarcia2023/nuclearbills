// How a session adds to the tracker what isn't a bill:
//   node reader/log.mjs rules decisions|programs|answers     what to write, and what is already there
//   node reader/log.mjs check notes.json                     says what is wrong with it, if anything
//   node reader/log.mjs send notes.json                      sends it, on a branch of its own
// The site checks everything again, saves it and publishes, so there is nothing to merge.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadNotes, merge } from '../engine/notes.mjs';
import { readJson, todayUTC } from '../engine/util.mjs';
import { load } from '../engine/merge.mjs';
import { once, aged } from '../engine/site.mjs';
import { offers } from '../engine/profiles.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] });
const [cmd, arg = ''] = process.argv.slice(2);
const latest = () => { try { git('fetch', '-q', '--depth', '1', 'origin', '+main:refs/remotes/origin/main'); git('checkout', '-q', 'origin/main', '--', 'data'); git('reset', '-q'); } catch { /* the clone is new enough */ } };

if (cmd === 'rules') {
  latest();
  const d = loadNotes(), all = fs.readFileSync('reader/log.md', 'utf8'), part = all.split(/^## /m).find(x => x.startsWith(arg));
  if (!part) { console.error('node reader/log.mjs rules decisions | programs | answers'); process.exit(2); }
  console.log(`${all.split(/^## /m)[0].trim()}\n\n${part.replace(/^.*\n/, '').trim()}\n`);
  if (arg === 'decisions') console.log(`Already logged, newest first:\n${d.decisions.slice(0, 60).map(x => `${x.d} ${x.st} ${x.who}: ${x.h}${x.dk ? ` (${x.dk})` : ''}`).join('\n') || 'nothing yet'}`);
  if (arg === 'programs') {
    const data = load(), today = todayUTC(), by = offers(once(data.bills.filter(b => !b.gone)).map(b => aged(b, data.status, today)), d.programs);
    const list = Object.entries(by).flatMap(([st, l]) => l.filter(o => ['grant', 'loan', 'tax'].includes(o.k) && !(o.end && o.end < today)).map(o => ({ st, bill: o.bills?.[0], k: o.k, n: o.n, by: o.by, who: o.who, was: o.open ? `${o.open.is}${o.open.until ? ` until ${o.open.until}` : ''}, checked ${o.open.on}, ${o.open.url}` : 'never checked' })));
    console.log(`${list.length} programs to check, the longest unchecked first:\n${list.sort((a, b) => (/checked (\S+),/.exec(a.was)?.[1] || '').localeCompare(/checked (\S+),/.exec(b.was)?.[1] || '')).map(x => JSON.stringify(x)).join('\n')}`);
  }
  if (arg === 'answers') console.log(`Answers so far:\n${Object.entries(d.answers).map(([st, a]) => `${st} ${Object.entries(a).map(([q, v]) => `${q}: ${v.a}${v.by ? ` (checked by ${v.by})` : ''}`).join(', ')}`).join('\n')}`);
} else if (cmd === 'check' || cmd === 'send') {
  const notes = readJson(arg);
  if (!notes || typeof notes !== 'object') { console.error(`${arg || 'the file'} isn't there, or isn't JSON.`); process.exit(2); }
  const { taken, refused } = merge(loadNotes(), notes);
  for (const [w, why] of refused) console.log(`FIX ${w.slice(0, 90)}: ${why.join('; ')}`);
  if (refused.length) { console.log('Nothing was sent. Fix these, or leave them out, and try again.'); process.exit(1); }
  if (!taken) { console.log('There is nothing in it.'); process.exit(0); }
  if (cmd === 'check') { console.log(`${taken} fine. Now run: node reader/log.mjs send ${arg}`); process.exit(0); }
  const branch = `claude/notes-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`, body = JSON.stringify(notes);
  git('fetch', '-q', '--depth', '1', 'origin', 'main');
  git('checkout', '-q', '-f', '-B', branch, 'FETCH_HEAD');
  fs.writeFileSync('notes.json', body);
  git('add', '-f', 'notes.json');
  git('-c', 'user.name=Claude', '-c', 'user.email=noreply@anthropic.com', 'commit', '-qm', `${taken} notes`);
  git('push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  console.log(`Sent ${taken} on ${branch}. The site takes them from here.`);
} else { console.error('node reader/log.mjs rules <what> | check <file> | send <file>'); process.exit(2); }
