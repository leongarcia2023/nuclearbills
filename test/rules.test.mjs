import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isNuclear, scanText, route, titledBudget, topicsOf } from '../engine/rules.mjs';

// 35 invented bills with known answers, from León's policy engine. The "hard" ones never use the usual words.
const GOLD = JSON.parse(fs.readFileSync(new URL('./gold.json', import.meta.url), 'utf8'));
const caught = b => Boolean(route({ title: b.title, scan: scanText(`${b.title}\n${b.text}`) }));

test('the rules catch the bills that matter', () => {
  for (const [set, least] of [['seed', 1], ['extra', 1], ['hard', 0.94]]) {
    const real = GOLD.filter(b => b.set === set && b.relevant);
    const missed = real.filter(b => !caught(b));
    assert.ok((real.length - missed.length) / real.length >= least, `${set}: missed ${missed.map(b => b.id)}`);
  }
});

test('titles that use the word for something else', () => {
  for (const t of ['Relating to nuclear medicine technologists', 'Urging a treaty on the prohibition of nuclear weapons', 'Limiting nuclear verdicts in trucking cases', 'Fusion voting', 'Funding fusion centers', 'Atomic veterans day', 'Naturally occurring radioactive material in oilfield waste']) assert.equal(isNuclear(t), false, t);
  for (const t of ['Relating to small modular reactors', 'Uranium severance tax', 'Fusion energy facilities', 'Low-level radioactive waste compact', 'Allowing advanced nuclear in the clean energy standard']) assert.equal(isNuclear(t), true, t);
});

test('where a bill goes', () => {
  assert.equal(route({ title: 'Relating to advanced nuclear reactors' }).p, 1);
  const about = scanText('The authority may own a nuclear plant. A nuclear plant is exempt. Nuclear fuel is exempt.');
  assert.deepEqual([route({ title: 'Relating to taxes', scan: about }).to, route({ title: 'Relating to taxes', scan: about }).p], ['read', 2]);
  assert.equal(route({ title: 'Relating to taxes', scan: scanText('Any plant, including a nuclear plant, is exempt.') }).to, 'triage');
  assert.equal(route({ title: 'Relating to barbers', scan: scanText('The board shall license barbers and set fees.') }), null);
  assert.equal(route({ title: 'Emergency powers', scan: scanText('A disaster includes a chemical, biological, radiological or nuclear incident.') }), null);
});

test('topics', () => {
  assert.deepEqual(topicsOf({ title: 'Repealing the moratorium on nuclear power plants' }), ['moratorium']);
  assert.ok(topicsOf({ title: 'Data center power', desc: 'Large load tariffs for data centers' }).includes('loads'));
  assert.deepEqual(topicsOf({ title: 'Supporting nuclear energy', resolution: true }), ['resolution', 'general']);
});

test('a summary needs less than a full text to be looked at', () => {
  const say = 'Requires the State Corporation Commission to review electric utility rates annually. Electric utilities may petition for relief.';
  assert.equal(route({ title: 'Electric utilities; rate review.', scan: scanText(say) }), null);
  assert.equal(route({ title: 'Electric utilities; rate review.', scan: scanText(say), brief: true }).to, 'triage');
});

test('leaving or joining a carbon market goes on to be read', () => {
  for (const t of ['The Department shall withdraw the Commonwealth from participation in the Regional Greenhouse Gas Initiative.', 'The proceeds of the auction of emissions allowances shall be deposited in the general fund.', 'A cap-and-invest program is established for covered entities.', 'No agency may impose a carbon tax or fee.']) {
    assert.equal(route({ title: 'An act relating to the environment', scan: scanText(`AN ACT relating to the environment. ${t}`) })?.to, 'triage', t);
  }
  assert.equal(route({ title: 'An act relating to forests', scan: scanText('AN ACT relating to forests. The state may sell carbon credits from state forest land. Cap the price of permits.') }), null);
});

test('a state budget goes to be read only if it names something nuclear', () => {
  const lines = n => Array.from({ length: n }, (_, i) => `To the Department of Health for program ${i}, from the general fund ..... $${i + 1},250,000.`).join('\n');
  const title = 'Making appropriations for fiscal year 2027', of = extra => scanText(`${title}\n${lines(180)}\n${extra}\n${lines(180)}`);
  assert.equal(of('').budget, true);
  const way = route({ title, scan: of('For a review of how other states fund small modular reactors ..... $80,000.') });
  assert.deepEqual([way.to, way.p], ['read', 2], 'no screening, however few the mentions');
  assert.equal(route({ title, scan: of('For the clean energy standard and integrated resource plans of electric utilities ..... $80,000.') }), null);
  // a short bill full of amounts isn't a budget, and neither is a long one with a few
  const short = scanText('A utility without a certificate of need for each power plant shall pay $10,000 a day, up to $1,000,000. '.repeat(20));
  assert.equal(short.budget, false); assert.ok(route({ title: 'Relating to utilities', scan: short }));
  assert.equal(scanText(`The fee is $100,000. ${'The commission shall adopt rules for the siting of power plants and report on them to the governor each year. '.repeat(300)}`).budget, false);
});

test('a budget known by its title', () => {
  for (const t of ['General Appropriations Bill.', 'General Appropriation Act Of 2026', 'Budget Bill.', 'Budget Act of 2025.', '2026 Appropriations Act', 'State budget.', 'Makes appropriations for the support of government - Capital Projects Budget.', 'AN ACT to make appropriations for the purpose of defraying the expenses of the state government', 'Making 2025-2027 fiscal biennium supplemental operating appropriations for the biennium', 'Making appropriations for the fiscal year 2027 for the maintenance of the departments']) assert.equal(titledBudget(t), true, t);
  for (const t of ['Establishes solar energy grant program; appropriates $15 million.', 'AN ACT relating to nuclear energy development, making an appropriation therefor', 'An Act For The Department Of Health Appropriation For The 2025-2026 Fiscal Year.', 'Requires report of charges to be included in the Governor\'s annual budget message.', 'Utility law changes']) assert.equal(titledBudget(t), false, t);
});
