// Compare states: a map that answers one question at a time, the state you pick beside it, and three lists that stay
// folded until you open them.
(() => {
  'use strict';

  const { STATES, NAME, ASK, SAY, $, h, num, plural, cap, fmtDay, answer, offersText, passedText, getJson, nightButton } = window.NB;
  const MONEY = ['grant', 'loan', 'tax'];

  // The questions, in order. of: the state's answer. say: each answer in words. tone: its color on the map. word: what
  // a tile says, where one short word is enough.
  const LENS = {
    build: { of: s => answer(s, 'build'), say: SAY.build, tone: { yes: 'good', limits: 'part', no: 'bad' }, word: { yes: 'yes', limits: 'if', no: 'no' } },
    early: { of: s => answer(s, 'early'), say: SAY.early, tone: { both: 'b3', customers: 'b2', state: 'b1', advance: 'part', barred: 'bad' } },
    clean: { of: s => answer(s, 'clean'), say: SAY.clean, tone: { yes: 'good', partly: 'part', no: 'bad' }, word: { yes: 'yes', partly: 'part', no: 'no' } },
    offers: { of: s => (s.offers.some(o => MONEY.includes(o.k)) ? 'money' : s.offers.some(o => o.k !== 'training') ? 'rates' : s.offers.length ? 'training' : 'none'), say: { money: 'Grants, loans or tax breaks', rates: 'Early cost recovery or power contracts', training: 'Training or research only', none: 'Nothing found' }, tone: { money: 'b3', rates: 'b2', training: 'b1' } },
    record: { of: s => String([1, 2, 3, 5].filter(x => helping(s) >= x).length) },
  };
  const helping = s => s.record.laws.helps.length;
  const FEW = 9;      // states an answer can have and still be listed by name

  let D = null;
  const V = { lens: 'build', state: '', kind: '', from: '' };

  boot();
  async function boot() {
    nightButton();
    try { D = await getJson('../data/states.json'); } catch (e) { const n = $('#notice'); n.textContent = 'The states couldn’t be loaded just now. Try again in a minute.'; n.className = 'wide note bad'; n.hidden = false; return; }
    readHash();
    const every = Object.values(D.states), offers = every.reduce((n, s) => n + s.offers.length, 0), decided = every.reduce((n, s) => n + s.decisions.length, 0);
    const answers = every.flatMap(s => ['build', 'early', 'clean'].map(q => s[q])).filter(Boolean), checked = answers.filter(a => a.by).length;
    $('#offers-n').textContent = `${plural(offers, 'offer')} in ${plural(every.filter(s => s.offers.length).length, 'state')}`;
    $('#decisions-n').textContent = plural(decided, 'decision');
    $('#unchecked').textContent = checked ? `A person has checked ${num(checked)} of the ${num(answers.length)} so far.` : 'No person has checked them yet.';
    const left = every.reduce((n, s) => n + (s.unread || 0), 0), laws = every.reduce((n, s) => n + s.laws, 0);
    $('#unread').textContent = left ? `Claude still has ${num(left)} of the ${num(laws)} laws signed since 2025 to read for this, so more will turn up.` : '';
    const options = (id, list, then) => { $(id).replaceChildren(...list.map(([value, text]) => h('option', { value, text }))); $(id).addEventListener('change', e => then(e.target.value)); };
    options('#offerkind', [['', 'Every kind of offer'], ['money', 'Grants, loans and tax breaks'], ['recovery', 'Early cost recovery'], ['power', 'Power contracts'], ['training', 'Training and research']], v => { V.kind = v; offerTable(); });
    options('#offerstate', [['', 'Every state'], ...STATES.filter(([c]) => D.states[c].offers.length).map(([c, name]) => [c, name])], v => { V.from = v; offerTable(); });
    window.addEventListener('hashchange', () => { readHash(); draw(); });
    draw(); offerTable(); decisions(); glance();
  }

  const draw = () => { map(); side(); };
  // #TX, #early, #early/TX, or #offers, #decisions and #all for the lists
  function readHash() {
    const [a, b = ''] = location.hash.slice(1).split('/'), list = ['offers', 'decisions', 'all'].includes(a) && !b && $(`details#${a}`);
    if (LENS[a]) V.lens = a;
    const st = (LENS[a] ? b : a).toUpperCase();
    V.state = NAME[st] ? st : '';
    if (list) { list.open = true; list.scrollIntoView(); }
  }
  function go(change) {
    Object.assign(V, change);
    history.replaceState(null, '', `${location.pathname}#${V.lens}${V.state ? `/${V.state}` : ''}`);
    draw();
  }
  const pick = st => { go({ state: st }); $('#map').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const stateLink = (c, then = st => go({ state: st })) => h('button', { type: 'button', class: 'link', text: NAME[c], onclick: () => then(c) });
  const billLink = id => { const b = D.bills[id] || {}; return h('a', { href: `../#${id}`, text: `${b.num || id}${b.yr ? ` (${b.yr})` : ''}` }); };
  const link = (href, text) => h('a', { href, rel: 'noopener', text });
  const when = d => (d.length === 7 ? fmtDay(`${d}-01`, '').replace(' 1,', '') : fmtDay(d, ''));      // some sources give only the month
  const comma = list => list.flatMap((x, i) => (i ? [i === list.length - 1 ? ' and ' : ', ', x] : [x]));

  // ---------- the map

  const TILE = {};
  function map() {
    const L = LENS[V.lens];
    if (!TILE.AL) $('#tiles').replaceChildren(...STATES.map(([code, , col, row]) => (TILE[code] = h('button', { type: 'button', style: `grid-column:${col + 1};grid-row:${row + 1}`, onclick: () => go({ state: V.state === code ? '' : code }) }, h('span', { text: code }), h('span', { class: 'n' })))));
    for (const [code, name] of STATES) {
      const s = D.states[code], a = L.of(s), t = TILE[code], n = helping(s);
      const say = `${name}: ${V.lens === 'record' ? passedText(s.record) : L.say[a]}`;
      t.className = `tile ${V.lens === 'record' ? `r${a}` : L.tone[a] || ''}`;
      t.title = say; t.setAttribute('aria-label', say); t.setAttribute('aria-pressed', V.state === code ? 'true' : 'false');
      t.lastChild.textContent = V.lens === 'record' ? n || '' : (L.word && L.word[a]) || '';
    }
  }

  // ---------- beside it: the questions, or the state you picked

  function side() { $('#side').replaceChildren(...(V.state ? oneState(V.state) : questions()).filter(Boolean)); }

  const questions = () => [
    h('h2', { text: 'Or pick a question' }),
    h('ul', { class: 'asks' }, Object.keys(LENS).map(id => h('li', null,
      h('button', { type: 'button', class: 'ask', 'aria-expanded': V.lens === id ? 'true' : 'false', text: ASK[id], onclick: () => { go({ lens: id }); $(`#ask-${id}`).focus({ preventScroll: true }); }, id: `ask-${id}` }),
      V.lens === id ? (id === 'record' ? passedLegend() : legend(LENS[id])) : null))),
  ];

  // each answer, its color on the map, and the states that gave it
  const legend = L => h('ul', { class: 'legend' }, Object.keys(L.say).map(a => {
    const codes = STATES.map(([c]) => c).filter(c => L.of(D.states[c]) === a).sort((x, y) => (NAME[x] < NAME[y] ? -1 : 1));
    if (!codes.length) return null;
    const states = codes.filter(c => c !== 'DC').length;
    return h('li', null, h('span', { class: `sw tile ${L.tone[a] || ''}` }), h('div', null, h('p', { text: L.say[a] }), h('p', { class: 'fine' }, codes.length <= FEW ? comma(codes.map(c => stateLink(c))) : `${plural(states, 'state')}${states < codes.length ? ' and D.C.' : ''}`)));
  }));
  const passedLegend = () => {
    const top = STATES.map(([c]) => c).filter(c => helping(D.states[c]) > 2).sort((a, b) => helping(D.states[b]) - helping(D.states[a]) || (NAME[a] < NAME[b] ? -1 : 1)).slice(0, FEW);
    return h('div', { class: 'legend' }, h('p', { class: 'fine', text: 'The number is how many laws that help nuclear each state has signed since January 2025. These have the most:' }), h('p', { class: 'fine' }, comma(top.map(c => [stateLink(c), ` ${helping(D.states[c])}`]))));
  };

  function applying(o) {
    const c = o.open;
    if (!c) return '';
    const day = c.until ? fmtDay(c.until, '') : '';
    const says = { open: day ? `Open until ${day}` : 'Open now', soon: day ? `Opens ${day}` : 'Announced, not open yet', closed: day ? `Closed ${day}` : 'Closed', rolling: 'Open all year', none: 'No application date yet', unclear: 'Couldn’t tell from the agency’s page' }[c.is];
    return [`${says}. `, c.note && !(day && c.note.includes(day)) ? `${c.note} ` : '', link(c.url, c.src || 'Agency page'), `, checked ${fmtDay(c.on, D.date)}.`];
  }
  const fromLaw = o => (o.bills ? comma(o.bills.slice(0, 3).map(billLink)) : link(o.url, o.law || o.src));

  const k = text => h('span', { class: 'muted', text });
  // an offer by its name, which opens to the rest
  const offer = o => h('details', { class: 'aside' }, h('summary', { text: o.n }),
    h('p', { text: `${o.pay}.` }),
    h('p', null, k('For: '), `${o.who}.`),
    o.back ? h('p', null, k('In return: '), `${o.back}.`) : null,
    o.by || applying(o) ? h('p', null, o.by ? [k('Run by: '), `${o.by}. `] : null, applying(o)) : null,
    h('p', null, k('From: '), fromLaw(o)));

  function oneState(st) {
    const s = D.states[st], laws = s.record.laws;
    const line = (ask, ...x) => [h('dt', { text: ask }), h('dd', null, x)];
    const asked = q => {
      const a = s[q], by = a && a.by ? ` Checked by ${a.by}, ${fmtDay(a.on, D.date)}.` : '';
      return line(ASK[q], `${SAY[q][answer(s, q)]}. `, a ? h('p', { class: 'fine' }, `${a.s} `, (a.src || []).map((x, i) => [i ? ', ' : '', link(x.u, x.n)]), by) : null);
    };
    const list = (text, ids) => (ids.length ? h('p', { class: 'fine' }, text, comma(ids.map(billLink))) : null);
    return [
      h('div', { class: 'sidehead' }, h('h2', { text: s.name }), h('button', { type: 'button', class: 'link', text: 'All states', onclick: () => go({ state: '' }) })),
      h('dl', { class: 'qa' },
        asked('build'), asked('early'), asked('clean'),
        line(ASK.offers, `${offersText(s)}.`, s.offers.map(offer), s.unread ? h('p', { class: 'fine', text: `${num(s.unread)} of its ${plural(s.laws, 'law')} since 2025 ${s.unread === 1 ? 'is' : 'are'} still to be read for this.` }) : null),
        line(ASK.record, `${cap(passedText(s.record))}.`, list('Laws that help: ', laws.helps), list('Laws that hurt: ', laws.hurts)),
        s.decisions.length ? line('What have its regulators and governor decided?', s.decisions.slice(0, 5).map(d => h('p', { class: 'decided' }, `${d.h}. `, h('span', { class: 'fine' }, `${when(d.d)}, `, link(d.url, d.src))))) : null),
      ['build', 'early', 'clean'].some(q => s[q] && !s[q].by) ? h('p', { class: 'fine', text: 'Claude wrote the answers from the sources linked. A person hasn’t checked them yet.' }) : null,
      h('p', { class: 'acts' }, h('a', { href: `../#${st}`, text: `See every ${s.name} bill` })),
    ];
  }

  // ---------- the three lists

  function offerTable() {
    const all = STATES.map(([c]) => c).sort((a, b) => (NAME[a] < NAME[b] ? -1 : 1)).filter(c => !V.from || c === V.from);
    const fits = o => !V.kind || (V.kind === 'money' ? MONEY.includes(o.k) : o.k === V.kind);
    const cell = (label, ...x) => h('td', { 'data-l': label }, x);
    const body = all.flatMap(c => {
      const offers = D.states[c].offers.filter(fits);
      return offers.length ? [h('tr', { class: 'group' }, h('th', { colspan: 4, scope: 'rowgroup' }, stateLink(c, pick))), ...offers.map(o => h('tr', null,
        h('th', { scope: 'row' }, o.n, h('p', { class: 'fine' }, applying(o), ' ', fromLaw(o), o.end ? `, ends ${fmtDay(o.end, '')}` : '')),
        cell('How much: ', o.pay), cell('Who qualifies: ', o.who), cell('In return: ', o.back || '')))] : [];
    });
    $('#offerlist').replaceChildren(body.length ? h('table', { class: 'offers' }, h('thead', null, h('tr', null, ['Offer', 'How much', 'Who qualifies', 'What it asks in return'].map(text => h('th', { text })))), h('tbody', null, body)) : h('p', { class: 'empty', text: 'Nothing of that kind has been found there.' }));
  }

  function decisions() {
    const all = STATES.flatMap(([c]) => D.states[c].decisions).sort((a, b) => (a.d < b.d ? 1 : -1));
    $('#decisionlist').replaceChildren(...all.map(d => h('li', null, h('p', { class: 'num', text: `${NAME[d.st]}, ${when(d.d)}` }), h('p', { class: 'what', text: d.h }), h('p', { class: 'fine' }, `${d.s} ${d.who}${d.dk && !d.s.includes(d.dk) ? `, ${d.dk}` : ''}. `, link(d.url, d.src)))));
  }

  function glance() {
    const say = (s, q) => { const a = answer(s, q); return h('td', { class: a === 'none' ? 'muted' : '', text: SAY[q][a] }); };
    $('#glance').replaceChildren(h('table', { class: 'plain glance' },
      h('thead', null, h('tr', null, ['State', 'Can you build?', 'Who can pay early?', 'Counts as clean?', 'On offer', 'Passed since 2025'].map(text => h('th', { text })))),
      h('tbody', null, STATES.slice().sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([c]) => { const s = D.states[c]; return h('tr', null, h('th', { scope: 'row' }, stateLink(c, pick)), say(s, 'build'), say(s, 'early'), say(s, 'clean'), h('td', { class: s.offers.length ? '' : 'muted', text: offersText(s) }), h('td', { text: cap(passedText(s.record)) })); }))));
  }
})();
