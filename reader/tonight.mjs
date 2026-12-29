// The reading session's one command. The scheduled task that reads the bills runs it from the repository's root:
//   node reader/tonight.mjs start    fetches what tonight's scrape left to read
//   node reader/tonight.mjs next     takes in the answers so far and hands out the next batches, until it says DONE
//   node reader/tonight.mjs push     sends the results back, on a branch of their own
// And the evening task's:
//   node reader/tonight.mjs scrape   starts the night's scrape, and waits to see that GitHub took the signal
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { missed, next } from './reader.mjs';
import { needsReading } from '../engine/merge.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'tonight');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 512e6, stdio: ['ignore', 'pipe', 'inherit'] });

// GitHub starts the scrape for a branch with this name, then deletes the branch (.github/workflows/readings.yml).
const stamp = () => new Date().toISOString().slice(0, 16).replace(/\D/g, '');
function signal() {
  const branch = `claude/scrape-${stamp()}`;
  git('push', '-q', 'origin', `origin/main:refs/heads/${branch}`);
  return branch;
}

function show() {
  const r = next(DIR);
  if (r.done) {
    const v = Object.entries(r.readings), n = k => v.filter(([, x]) => x.v === k).length;
    console.log(`DONE. ${r.q.triage.length} bills screened and ${v.filter(([, x]) => x.by !== 'triage').length} read: ${n('nuclear')} about nuclear, ${n('affects')} affect it, ${v.filter(([, x]) => x.v === 'no' && x.by !== 'triage').length} neither.`);
    const best = v.filter(([, x]) => x.i === 3).slice(0, 8);
    if (best.length) console.log(`High stakes: ${best.map(([id, x]) => `${r.q.items[id].st} ${r.q.items[id].num}: ${x.h}`).join('. ')}.`);
    console.log('Now run: node reader/tonight.mjs push');
    return;
  }
  const say = o => console.log(`Read the file ${o.batch} and follow the instructions at its top. Write your answer, JSON only, to ${o.answer}. Use only what is in that file. Do nothing else, and reply with the word done.\n`);
  const hard = r.open.filter(o => o.kind === 'second'), rest = r.open.filter(o => o.kind !== 'second');
  console.log(`${r.open.length} ${r.open.length === 1 ? 'batch is' : 'batches are'} waiting. Start a separate agent for each one, up to 8 at the same time, with exactly the message shown. If one won't start, wait for another to finish and start it again. When they have all finished, run: node reader/tonight.mjs next\n`);
  if (rest.length) { console.log(`Agent type: bill-reader. If that type isn't available, use general-purpose with model sonnet.\n`); rest.forEach(say); }
  if (hard.length) { console.log(`Agent type: bill-reader again, but set the agent's model to opus. These are laws the first reader couldn't judge, so a stronger model looks at them. If that type isn't available, use general-purpose with model opus.\n`); hard.forEach(say); }
}

const cmd = process.argv[2];
if (cmd === 'start') {
  git('fetch', '-q', '--depth', '1', 'origin', '+main:refs/remotes/origin/main');
  git('fetch', '-q', '--depth', '1', 'origin', 'queue');
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR, { recursive: true });
  const q = JSON.parse(git('show', 'FETCH_HEAD:queue.json'));
  // anything read since the queue was made (an earlier run today) isn't read twice
  let have = {};
  try { have = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'readings.json'), 'utf8')); } catch { /* none yet */ }
  const only = (process.argv[3] || '').toUpperCase().split(',').filter(Boolean);      // start VA,CA reads only those states
  const fresh = id => needsReading(q.items[id], q.items[id].sig, have[id]?.stale ? null : have[id]) && (!only.length || only.includes(q.items[id].st));
  q.read = q.read.filter(fresh); q.triage = q.triage.filter(fresh);
  fs.writeFileSync(path.join(DIR, 'queue.json'), JSON.stringify(q));
  // If last night's scrape never started, ask for it now, with a branch that starts it (readings.yml). It is read tomorrow.
  try {
    if (missed(JSON.parse(git('show', 'origin/main:data/status.json')))) {
      signal();
      console.log('No state was scraped last night, so this asked GitHub to start now. What it finds is read tomorrow.\n');
    }
  } catch (e) { console.log(`Last night's scrape seems to be missing, and asking for it failed: ${String(e.message).split('\n')[0]}\n`); }
  console.log(`Scraped ${q.date}: ${q.triage.length} bills to screen, ${q.read.length} to read${q.later ? `, ${q.later} more for another night` : ''}.\n`);
  show();
} else if (cmd === 'next') show();
else if (cmd === 'push') {
  const f = path.join(DIR, 'readings.json');
  const got = Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).readings).length;
  if (!got) { console.log('Nothing was read, so there is nothing to send.'); process.exit(0); }
  const branch = `claude/readings-${stamp()}`;
  git('fetch', '-q', '--depth', '1', 'origin', 'main');
  git('checkout', '-q', '-B', branch, 'FETCH_HEAD');
  fs.copyFileSync(f, path.join(ROOT, 'readings.json'));
  git('add', '-f', 'readings.json');
  git('-c', 'user.name=Claude', '-c', 'user.email=noreply@anthropic.com', 'commit', '-qm', `${got} readings`);
  git('push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  console.log(`Sent ${got} readings on ${branch}. The site takes them from here.`);
} else if (cmd === 'scrape') {
  git('fetch', '-q', '--depth', '1', 'origin', '+main:refs/remotes/origin/main');
  const branch = signal(), until = Date.now() + Number(process.env.NB_WAIT || 180) * 1000;
  let taken = false;
  while (!taken && Date.now() < until) { await new Promise(r => setTimeout(r, Math.min(5000, Number(process.env.NB_WAIT || 180) * 100))); taken = !git('ls-remote', '--heads', 'origin', branch).trim(); }
  console.log(taken ? 'Started. GitHub is scraping the states that have not had their turn tonight.' : `Not started. GitHub had not taken the signal (${branch}) after ${process.env.NB_WAIT || 180} seconds.`);
  process.exit(taken ? 0 : 1);
} else { console.error('node reader/tonight.mjs start | next | push | scrape'); process.exit(2); }
