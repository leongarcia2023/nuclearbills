// Which states tonight's run covers:  node engine/plan.mjs      (ONLY=TX,VA for some, SPARE=1 for the backup run)
import { CODES } from './states.mjs';
import { readJson } from './util.mjs';

export function plan({ only = '', spare = false, status = {}, now = Date.now() } = {}) {
  const some = only.toUpperCase().split(/[\s,]+/).filter(s => CODES.includes(s));
  if (some.length) return some;
  if (!spare) return CODES;
  // the backup run takes only the states the first one didn't get to
  return CODES.filter(c => !(now - Date.parse(status[c]?.tried || 0) < 9 * 3600e3));
}

if (process.argv[1].endsWith('plan.mjs')) console.log(`states=${JSON.stringify(plan({ only: process.env.ONLY, spare: Boolean(process.env.SPARE), status: readJson('data/status.json', {}) }))}`);
