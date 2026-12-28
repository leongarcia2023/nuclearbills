// One time: laws from before 2025 that bear on who pays a reactor's early costs and on whether nuclear counts as clean.
import { client, rows } from './legiscan.mjs';
const L = client({ key: process.env.LEGISCAN_API_KEY, limit: 40 });
const tries = [['TX', 'nuclear'], ['TX', 'nuclear AND status:passed'], ['TX', 'nuclear AND status:4'], ['TX', 'nuclear status:passed'], ['ALL', '"small modular reactor" AND status:passed'], ['ALL', '"small modular reactor"'], ['ALL', 'nuclear AND "construction work in progress" AND status:passed'], ['ALL', 'nuclear AND "construction work in progress"'], ['VA', '"small modular" AND action:approved']];
for (const [state, query] of tries) {
  try {
    const sr = (await L.call('getSearch', { state, query, year: 1 })).searchresult, r = rows(sr);
    console.log(`PROBE ${state} | ${query} | ${JSON.stringify(sr.summary)} | ${r.slice(0, 6).map(x => `${x.state} ${x.bill_number} ${x.last_action_date} ${String(x.last_action).slice(0, 50)}`).join(' ;; ')}`);
  } catch (e) { console.log('PROBE', state, query, 'ERR', e.message); }
}
console.log('PROBE used', L.used());
