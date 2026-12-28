// Which states tonight's run covers:  node engine/plan.mjs      (ONLY=TX,VA for some, SPARE=1 for the backup run)
import { CODES } from './states.mjs';
import { readJson } from './util.mjs';

export function plan({ only = '', spare = false, status = {}, now = Date.now() } = {}) {
  const some = only.toUpperCase().split(/[\s,]+/).filter(s => CODES.includes(s));
  if (some.length) return some;
  // The slowest first: GitHub runs about 20 at a time, so the night ends sooner if no slow one starts last.
  const all = [...CODES].sort((a, b) => (status[b]?.min ?? 30) - (status[a]?.min ?? 30));
  if (!spare) return all;
  // the backup run takes only the states the first one didn't get to
  return all.filter(c => !(now - Date.parse(status[c]?.tried || 0) < 9 * 3600e3));
}

if (process.argv[1].endsWith('plan.mjs')) console.log(`states=${JSON.stringify(plan({ only: process.env.ONLY, spare: Boolean(process.env.SPARE), status: readJson('data/status.json', {}) }))}`);
