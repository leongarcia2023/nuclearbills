// What the tracker's two pages share: the states and where each sits on the tile map, the questions every state is
// asked, small helpers, and night mode.
window.NB = (() => {
  'use strict';

  // [code, name, column, row] on the tile map
  const STATES = [
    ['AL', 'Alabama', 6, 6], ['AK', 'Alaska', 1, 7], ['AZ', 'Arizona', 1, 5], ['AR', 'Arkansas', 4, 5], ['CA', 'California', 0, 4],
    ['CO', 'Colorado', 2, 4], ['CT', 'Connecticut', 9, 3], ['DE', 'Delaware', 9, 4], ['DC', 'District of Columbia', 8, 5],
    ['FL', 'Florida', 8, 7], ['GA', 'Georgia', 7, 6], ['HI', 'Hawaii', 0, 7], ['ID', 'Idaho', 1, 2], ['IL', 'Illinois', 5, 2],
    ['IN', 'Indiana', 5, 3], ['IA', 'Iowa', 4, 3], ['KS', 'Kansas', 3, 5], ['KY', 'Kentucky', 5, 4], ['LA', 'Louisiana', 4, 6],
    ['ME', 'Maine', 10, 0], ['MD', 'Maryland', 8, 4], ['MA', 'Massachusetts', 9, 2], ['MI', 'Michigan', 6, 2], ['MN', 'Minnesota', 4, 2],
    ['MS', 'Mississippi', 5, 6], ['MO', 'Missouri', 4, 4], ['MT', 'Montana', 2, 2], ['NE', 'Nebraska', 3, 4], ['NV', 'Nevada', 1, 3],
    ['NH', 'New Hampshire', 10, 1], ['NJ', 'New Jersey', 8, 3], ['NM', 'New Mexico', 2, 5], ['NY', 'New York', 8, 2],
    ['NC', 'North Carolina', 6, 5], ['ND', 'North Dakota', 3, 2], ['OH', 'Ohio', 6, 3], ['OK', 'Oklahoma', 3, 6], ['OR', 'Oregon', 0, 3],
    ['PA', 'Pennsylvania', 7, 3], ['RI', 'Rhode Island', 10, 3], ['SC', 'South Carolina', 7, 5], ['SD', 'South Dakota', 3, 3],
    ['TN', 'Tennessee', 5, 5], ['TX', 'Texas', 3, 7], ['UT', 'Utah', 1, 4], ['VT', 'Vermont', 9, 1], ['VA', 'Virginia', 7, 4],
    ['WA', 'Washington', 0, 2], ['WV', 'West Virginia', 6, 4], ['WI', 'Wisconsin', 5, 1], ['WY', 'Wyoming', 2, 3],
  ];
  const NAME = Object.fromEntries(STATES.map(s => [s[0], s[1]]));

  // The questions every state is asked, what each answer says, and the kinds of help a state offers.
  const ASK = { build: 'Can you build a new reactor?', early: 'Who can pay for a reactor before it runs?', clean: 'Does nuclear count as clean energy?', offers: 'What does the state offer?', record: 'What has passed since 2025?' };
  const SAY = {
    build: { yes: 'No state ban', limits: 'Only on conditions', no: 'Not now' },
    early: { both: 'Customers and the state', customers: 'Utility customers', state: 'The state', advance: 'Nobody, but the terms can be fixed first', barred: 'Not customers, for a new plant', none: 'No law found' },
    clean: { yes: 'Yes', partly: 'In part', no: 'No', none: 'No law found' },
  };
  const answer = (s, q) => (s[q] || {}).a || (q === 'build' ? 'yes' : 'none');
  const KIND = { grant: ['grant'], loan: ['loan'], tax: ['tax break'], recovery: ['way to recover costs early', 'ways to recover costs early'], power: ['power contract'], training: ['training or research program'] };
  const EFFECT = { helps: 'Helps nuclear', hurts: 'Hurts nuclear', mixed: 'Could help or hurt' };

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const $ = (s, r = document) => r.querySelector(s);
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'style') e.setAttribute('style', v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  const num = n => n.toLocaleString('en-US');
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + 's'}`;
  const joinAnd = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const listOf = (a, max = 4) => (a.length <= max ? joinAnd(a) : `${a.slice(0, max).join(', ')} and ${a.length - max} more`);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const days = (a, b) => Math.round((Date.parse(b.slice(0, 10) + 'T00:00:00Z') - Date.parse(a.slice(0, 10) + 'T00:00:00Z')) / 864e5);
  function fmtDay(d, ref) {
    if (!d) return '';
    const s = `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
    return ref && d.slice(0, 4) === ref.slice(0, 4) ? s : `${s}, ${d.slice(0, 4)}`;
  }

  // "3 grants and 1 tax break"
  function offersText(s) {
    const n = {};
    for (const o of s.offers) n[o.k] = (n[o.k] || 0) + 1;
    return joinAnd(Object.keys(KIND).filter(k => n[k]).map(k => plural(n[k], ...KIND[k]))) || (s.unread ? 'Nothing found yet' : 'Nothing found');
  }
  // "0 of 11 bills about nuclear, and 3 other laws that help": laws that aren't about nuclear only get a count,
  // because the tracker keeps those bills only when they matter, so a rate would mean nothing
  function passedText({ all, now, other }) {
    const n = other.helps.length, more = n ? `${plural(n, 'other law')} that ${n === 1 ? 'helps' : 'help'}` : '';
    const own = all[1] ? `${all[0]} of ${plural(all[1], 'bill')} about nuclear` : now[1] ? `${now[0]} of ${plural(now[1], 'bill')} about nuclear so far` : '';
    return own && more ? `${own}, and ${more}` : own || more || 'No bills about nuclear';
  }

  // no-cache: ask whether the file changed, instead of trusting a copy up to ten minutes old
  const getJson = async url => { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

  // ---------- night mode, with the site's pixel sun and moon

  function nightButton() {
    const b = $('#night');
    const icon = name => {
      const c = document.createElement('canvas'); c.width = 12; c.height = 12;
      const g = c.getContext('2d');
      g.fillStyle = '#E0A23C';
      const r = (x, y, w, hh) => g.fillRect(x, y, w, hh);
      if (name === 'moon') { r(4, 1, 4, 1); r(2, 2, 3, 1); r(1, 3, 3, 1); r(1, 4, 2, 4); r(1, 8, 3, 1); r(2, 9, 3, 1); r(4, 10, 4, 1); r(8, 9, 2, 1); r(10, 8, 1, 1); g.fillStyle = '#22222A'; r(9, 3, 1, 1); }
      else { r(4, 3, 4, 6); r(3, 4, 6, 4); for (const [x, y] of [[5, 0], [6, 0], [5, 11], [6, 11], [0, 5], [0, 6], [11, 5], [11, 6], [1, 1], [10, 1], [1, 10], [10, 10]]) r(x, y, 1, 1); }
      return c.toDataURL('image/png');
    };
    const isNight = () => document.documentElement.classList.contains('night');
    const draw = () => { b.querySelector('img').src = icon(isNight() ? 'sun' : 'moon'); b.setAttribute('aria-pressed', isNight() ? 'true' : 'false'); };
    b.addEventListener('click', () => {
      document.documentElement.classList.toggle('night');
      try { isNight() ? localStorage.setItem('leonmgarcia.night', '1') : localStorage.removeItem('leonmgarcia.night'); } catch (e) { /* not kept */ }
      draw();
    });
    draw();
  }

  return { STATES, NAME, ASK, SAY, EFFECT, $, h, num, plural, joinAnd, listOf, cap, days, fmtDay, answer, offersText, passedText, getJson, nightButton };
})();
