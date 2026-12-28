import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanLines, excerpt, htmlToText, newestVersion, unmark } from '../engine/texts.mjs';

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

