import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLines, excerpt, htmlToText, newestVersion, unmark, LONG, room } from '../engine/texts.mjs';

const words = ['the commission shall', 'adopt rules within', '30 days after the', 'effective date of', 'this section and shall', 'report to the', 'governor by January 1,', '2028 on the cost of', 'nuclear energy and', 'other firm power', 'resources in the', 'state of Ohio and', 'its public utilities'];
const plain = words.join('\n');

test('margin numbers come off, on either side, and other numbers stay', () => {
  assert.equal(cleanLines(words.map((w, i) => `${String(i + 1).padStart(4)}    ${w}`).join('\n')), plain);
  assert.equal(cleanLines(words.map((w, i) => `${w.padEnd(40)}${i + 214}`).join('\n')), plain);
  const fifths = [...words, ...words, ...words, ...words].map((w, i) => `${(i % 5 === 4 ? String(i + 1) : '').padStart(4)}    ${w}`).join('\n');
  assert.equal(cleanLines(fifths), [plain, plain, plain, plain].join('\n'), 'numbers on every fifth line');
  assert.equal(cleanLines(plain), plain, 'a line that begins with 30 days keeps its 30');
});

test('numbers that start over on each page, with page furniture between', () => {
  const page = a => a.map((w, i) => `${String(i + 1).padStart(3)}   ${w}`).join('\n');
  const got = cleanLines(`${page(words)}\n\n     - 1 -\n\n${page(words)}\n     Page 2 of 2\n`);
  assert.equal(got.replace(/\n+/g, '\n'), `${plain}\n${plain}`);
});

test('double-spaced bills are not a paragraph per line', () => {
  assert.equal(cleanLines(words.join('\n\n')), plain);
  assert.equal(cleanLines(`${words.join('\n\n')}\n\n\n${words.join('\n\n')}`).split(/\n\n/).length, 2);
});

test('words cut at a line end are joined, compounds keep the hyphen', () => {
  assert.equal(cleanLines('a carbon-\nfree resource, a genera-\ntion facility, a zero-\nemission credit'), 'a carbon-free resource, a generation facility, a zero-emission credit');
});

test('a text that comes a line at a time is cut into real passages', () => {
  const filler = Array.from({ length: 300 }, (_, i) => `The board shall keep record number ${i} of its meetings.`);
  filler.splice(150, 0, 'A nuclear reactor licensed after', 'January 1, 2028 is a clean', 'energy resource for this chapter.');
  const got = excerpt(filler.join('\n\n'), { maxChars: 4000 });
  assert.match(got, /A nuclear reactor licensed after January 1, 2028 is a clean energy resource for this chapter\./);
  assert.ok(got.length < 5200);
});

test('Texas is read from its web version, other states from the PDF', () => {
  const b = { versions: [{ note: 'Introduced', date: '', links: [{ url: 'https://x/pdf/HB1.PDF', media_type: 'application/pdf' }, { url: 'https://x/html/HB1.htm', media_type: 'text/html' }] }] };
  assert.equal(newestVersion(b, { htmlFirst: true }).url, 'https://x/html/HB1.htm');
  assert.deepEqual([newestVersion(b).url, newestVersion(b).alt], ['https://x/pdf/HB1.PDF', ['https://x/html/HB1.htm']]);
});

test('a web page keeps what the bill adds and what it strikes', () => {
  const line = t => `<tr><td>&nbsp;</td><td>${t}</td></tr>\n`;
  const html = `<table>${line('Sec. 34.0104. The commission may use money in')}${line('the fund. [<strike>A nuclear facility is not </strike>')}${line('<strike>eligible.</strike>] <u>A nuclear facility is </u>')}${line('<u>eligible for a loan under this section.</u>')}</table>`;
  const got = htmlToText(html).replace(/\n+/g, ' ');
  assert.equal(got, 'Sec. 34.0104. The commission may use money in the fund. [{-A nuclear facility is not eligible.-}] {+A nuclear facility is eligible for a loan under this section.+}');
  assert.equal(unmark(got), 'Sec. 34.0104. The commission may use money in the fund. [A nuclear facility is not eligible.] A nuclear facility is eligible for a loan under this section.');
});

test('a web page becomes plain lines', () => {
  assert.equal(htmlToText('<html><head><title>x</title></head><body><p>AN&nbsp;ACT</p><p>relating to <b>nuclear</b> energy.</p></body></html>'), 'AN ACT\n\nrelating to nuclear energy.');
});

test('in a very long bill, the ban being struck comes before pages of old law', () => {
  const old = Array.from({ length: 400 }, (_, i) => `(${i}) "Zero emission facility" means a facility fueled by nuclear power that is interconnected with the regional transmission organization, and nuclear facility ${i} shall report its nuclear output, nuclear fuel costs and nuclear operating costs to the Agency.`);
  const ban = '(c) {-No construction shall commence on any new nuclear power plant to be located within this State until the Director finds a demonstrable technology for the disposal of high level nuclear waste.-}';
  const ex = excerpt([...old.slice(0, 300), ban, ...old.slice(300)].join('\n\n'), { maxChars: 5000 });
  assert.match(ex, /No construction shall commence on any new nuclear power plant/);
});


test('a thousand pages of a printed bill: the ban it lifts, its fees and the power law around them, each once', () => {
  let n = 0;
  const page = body => `\n\nSB0025 Enrolled - ${++n} - LRB104 07069 BAB 17106 b\n\n${body}`;
  const filler = k => Array.from({ length: 9 }, (_, i) => `(${i + 1}) The clerk of county number ${k * 9 + i} shall keep a record of every deed, plat and notice\nfiled during the year and shall report the total to the board before ${1 + (k % 28)} March.`).join('\n');
  const smr = act => `Section ${act}. The Act of that number is amended as follows:\n"Nuclear facilities" means nuclear power plants, nuclear test reactors and nuclear research reactors. {-"Small modular\nreactor" means an advanced nuclear reactor with a rated capacity of 300 electrical megawatts or less that may be built with others at one site.-}`;
  const fee = k => `(${k}) {+For nuclear power reactors, nuclear research reactors and spent nuclear fuel of class ${k}, an annual fee of $${k}00,000 is due from each nuclear owner in month ${k}.+} {-Each nuclear station owed the nuclear program $${k}0,000 under prior rule ${k}.-}`;
  const parts = ['AN ACT concerning regulation.\n\nBe it enacted by the People:'];
  for (let k = 0; k < 90; k++) {
    if (k === 20) parts.push(page(`(c) "Nuclear power reactor" has the meaning given in the Safety Law. {-No construction shall commence on any new nuclear\npower reactor of more than 300 megawatts in this State, and no certificate shall be issued therefor,-}`), page(`{-until the United States has approved a demonstrable technology for the disposal of high level nuclear waste.-} Beginning\nJanuary 1, 2026, construction may commence on a new nuclear power reactor within this State.`));
    if (k === 40) parts.push(page('Section 9. {+Every utility shall file an integrated resource plan that weighs clean energy resources, dispatchable generation and large loads against their cost to ratepayers.+}'));
    if ([55, 60, 65, 70].includes(k)) parts.push(page(smr(k)));
    if (k === 80) for (let f = 1; f <= 30; f++) parts.push(page(fee(f)));
    parts.push(page(filler(k)));
  }
  const text = parts.join(''), e = excerpt(text);
  assert.ok(text.length > LONG && e.length <= 9100);
  assert.match(e, /\{-No construction shall commence on any new nuclear power reactor of more than 300 megawatts in this State, and no certificate shall be issued therefor, until the United States/);
  assert.match(e, /integrated resource plan/);
  assert.match(e, /annual fee of/);
  assert.equal((e.match(/"Small modular/g) || []).length, 1);
  assert.doesNotMatch(e, /LRB104 07069 BAB[\s\S]*LRB104 07069 BAB/);
  assert.equal((e.match(/\{-/g) || []).length, (e.match(/-\}/g) || []).length);
});

test('a letter in a tag of its own stays in its word, and Minnesota\u2019s line numbers go', () => {
  assert.equal(htmlToText('<p><span>S</span><span>ection 1. </span><b>N</b>uclear plants</p>'), 'Section 1. Nuclear plants');
  const mn = Array.from({ length: 30 }, (_, i) => `24.${i + 1} words of line ${i + 1}.\u200b`).join('\n');
  assert.ok(cleanLines(mn).startsWith('words of line 1.\nwords of line 2.'));
});

test('a law is read whole unless it is very long, and one that died from its key passages', () => {
  const law = ['The authority shall create the Reactor Site Readiness Program.', ...Array.from({ length: 90 }, (_, i) => `(${i}) The authority shall set out in rule ${i} how an applicant for an early site permit applies, and what the advisory board of district ${i} reports each year.`), 'A grant under the readiness program may not exceed one third of the cost of the permit.'].join('\n\n');
  assert.ok(law.length > 9000 && law.length < 24000);
  for (const stage of ['passed_both', 'enacted']) assert.equal(excerpt(law, { maxChars: room(stage, law.length) }), law);
  assert.deepEqual([room('introduced', 50000), room('died', 50000), room('died', 90000), room('enacted', 900000)], [9000, 2600, 9000, 24000]);
});

// A budget: thousands of lines of money, a few of them about nuclear.
const power = ['transmission lines for wind farms', 'electric service at data centers', 'generating facilities of public power districts', 'renewable energy at rural schools', 'power plants serving state hospitals', 'electricity used by prisons', 'baseload capacity bought for universities', 'interconnection of state parks', 'integrated resource planning studies', 'clean energy loans to farmers', 'zero emission buses and their power', 'cost recovery cases before the commission'];
const line = i => `Item ${i}. To the Department of Transportation for ${i % 20 ? `bridge number ${i} on the state highway system` : power[(i / 20) % power.length]}, from the general fund ........ $${1 + (i % 900)},${String(100 + (i * 37) % 900)},000.`;
const budget = [...Array.from({ length: 1200 }, (_, i) => line(i)), 'Item 90. To the Department of Economic and Community Development, the unexpended balance not to exceed $60,000,000 for nuclear energy supply chain investment fund.', ...Array.from({ length: 1200 }, (_, i) => line(i + 1200))].join('\n');

test('of a state budget, a reader gets the lines on nuclear and nothing else', () => {
  assert.ok(budget.length > LONG);
  const got = excerpt(budget);
  assert.match(got, /not to exceed \$60,000,000 for nuclear energy supply chain investment fund/);
  assert.ok(got.length < 4000, `${got.length} characters`);
});

test('in a budget with more nuclear lines than fit, those on reactors come before the ones on radioactive waste', () => {
  const waste = i => `Item ${i}. To the Commission on Environmental Quality for the radioactive materials licensing program and grants of site ${i}, established under the council's authority, from fee account ${i} ........ $${1 + i % 9},${String(100 + i * 7 % 900)},000. The commission shall report on program ${i * 31} to the board each quarter.`;
  const lines = Array.from({ length: 2400 }, (_, i) => (i % 60 ? line(i) : waste(i)));
  lines.splice(2350, 0, 'Item 7. To the Engineering Experiment Station, for the nuclear power institute ........ $2,500,000.', ...Array.from({ length: 20 }, (_, i) => line(i * 41 + 1)), 'Item 8. To the junior college district, for training reactor operators ........ $4,000,000.');
  const got = excerpt(lines.join('\n'));
  assert.match(got, /nuclear power institute \.+ \$2,500,000/);
  assert.match(got, /training reactor operators \.+ \$4,000,000/);
  assert.match(got, /radioactive materials/);
});

test('in a wordy energy bill, the one line that names nuclear gets in', () => {
  const law = i => `(${i}) The commission shall review each integrated resource plan for resource adequacy, transmission, interconnection, renewable generation facilities, clean energy and the cost recovery of each electric utility, and shall report on electricity rates in district ${i}.`;
  const paras = Array.from({ length: 60 }, (_, i) => law(i));
  paras.splice(45, 0, 'The term includes the heat of a nuclear plant.');
  for (const maxChars of [2600, 9000]) assert.match(excerpt(paras.join('\n\n'), { maxChars, head: 600 }), /the heat of a nuclear plant/);
});

test('a definition that names nuclear once is not scored away in a long bill', () => {
  const paras = Array.from({ length: 700 }, (_, i) => `(${i}) The clerk of county ${i} shall keep a record of every deed and plat filed during the year and send it to the board.`);
  paras.splice(500, 0, '"Fuel" means coal, oil, wood or nuclear material.');
  assert.match(excerpt(paras.join('\n\n')), /or nuclear material/);
});

test('an uprate names a reactor, and a paragraph too long to show whole is shown around it', () => {
  const filler = 'A large load may contract for clean energy and capacity from any electric generation facility within the transmission region. ';
  const long = `${filler.repeat(30)}The plant qualifies if investments to increase the maximum thermal power output of such facility resulted in new output. ${filler.repeat(30)}`;
  const paras = [...Array.from({ length: 30 }, (_, i) => `(${i}) ${filler}`), long, ...Array.from({ length: 30 }, (_, i) => `(${i + 30}) ${filler}`)].join('\n\n');
  for (const maxChars of [9000, 14000]) assert.match(excerpt(paras, { maxChars }), /maximum thermal power output of such facility resulted in new output/);
});
