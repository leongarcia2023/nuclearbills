// Tells the alerts Worker what changed, and has it send the morning's emails:  node engine/alerts.mjs [--mail]
// It proves it is this repository's own workflow with a token GitHub signs for the run, so there is no password.
import { fileURLToPath } from 'node:url';
import { WORKER } from './config.mjs';
import { todayUTC, addDays } from './util.mjs';
import { load } from './merge.mjs';

async function runToken() {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: key } = process.env;
  if (!url) throw new Error('not running in GitHub Actions with id-token: write');
  const res = await fetch(`${url}&audience=nuclearbills-alerts`, { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`GitHub's token: HTTP ${res.status}`);
  return (await res.json()).value;
}

export async function tell({ worker, token, data, today, mail, call = fetch }) {
  const post = async (path, body) => {
    const res = await call(worker + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await token()}` }, body: JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };
  const events = data.changes.filter(e => e.on >= addDays(today, -3));
  const index = Object.fromEntries(data.bills.map(b => [b.id, `${b.st} ${b.num}`]));
  const out = { published: await post('/internal/publish', { date: today, events, index }), sent: 0 };
  if (!mail) return out;
  for (let cursor = 0; cursor !== null;) {
    const r = await post('/internal/digest', { date: today, cursor });
    if (r.error) throw new Error(r.error);
    out.sent += r.sent; if (r.skipped) out.skipped = r.skipped;
    cursor = r.next;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!WORKER) { console.log('The alerts Worker is not set up yet.'); process.exit(0); }
  const r = await tell({ worker: WORKER, token: runToken, data: load(), today: todayUTC(), mail: process.argv.includes('--mail') });
  console.log(`${r.published.saved} changes passed on, ${r.published.subscribers} subscribers, ${r.sent} emails sent${r.skipped ? ` (${r.skipped})` : ''}`);
}
