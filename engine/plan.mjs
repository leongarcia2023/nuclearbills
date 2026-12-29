// Which states tonight's run covers:  node engine/plan.mjs      (ONLY=TX,VA for some, SPARE=1 for a scheduled run)
import { CODES } from './states.mjs';
import { readJson } from './util.mjs';

// A night starts at 04:00 UTC, evening in the United States. GitHub can start a scheduled run half a day late, so one
// leaves alone every state that has been scraped since: LegiScan's free key doesn't stretch to doing a night twice.
export const night = (now = Date.now()) => Math.floor((now - 4 * 3600e3) / 864e5) * 864e5 + 4 * 3600e3;

export function plan({ only = '', spare = false, status = {}, now = Date.now() } = {}) {
  const some = only.toUpperCase().split(/[\s,]+/).filter(s => CODES.includes(s));
  if (some.length) return some;
  // The slowest first: GitHub runs about 20 at a time, so the night ends sooner if no slow one starts last.
  const all = [...CODES].sort((a, b) => (status[b]?.min ?? 30) - (status[a]?.min ?? 30));
  if (!spare) return all;
  return all.filter(c => !(Date.parse(status[c]?.tried || 0) >= night(now)));
}

if (process.argv[1].endsWith('plan.mjs')) console.log(`states=${JSON.stringify(plan({ only: process.env.ONLY, spare: Boolean(process.env.SPARE), status: readJson('data/status.json', {}) }))}`);
