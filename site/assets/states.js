// Nuclear power, state by state: a map that answers one question at a time, the state you pick beside it, what the
// states offer, what was decided outside the legislatures, and a table of all of them.
(() => {
  'use strict';

  const { STATES, NAME, $, h, num, plural, joinAnd, fmtDay, getJson, nightButton } = window.NB;
  const KIND = { grant: 'Grant', loan: 'Loan', tax: 'Tax break', recovery: 'Cost recovery', power: 'Power contract', training: 'Training and research' };
  const MONEY = ['grant', 'loan', 'tax'];
  const EFFECT = { helps: 'Helps nuclear', hurts: 'Hurts nuclear', mixed: 'Cuts both ways' };

  // The questions. For each answer: what it says, the word on the tile, and its color.
  const LENS = {
    build: { tab: 'Can you build?', ask: 'Can you build a new reactor?', of: s => (s.build || {}).a || 'yes', say: { yes: ['No state ban', 'yes', 'good'], limits: ['Only on conditions', 'if', 'part'], no: ['Not now', 'no', 'bad'] } },
    early: { tab: 'Who pays early?', ask: 'Who can pay for a reactor before it runs?', of: s => (s.early || {}).a || 'none', say: { both: ['Customers and the state', 'both', 'b3'], customers: ['Utility customers', 'rates', 'b2'], state: ['The state', '$', 'b1'], advance: ['Nobody, but the terms can be fixed first', 'terms', 'part'], barred: ['Not customers, for a new plant', 'no', 'bad'], none: ['No law found', '', 'blank'] } },
    clean: { tab: 'Is it clean?', ask: 'Does nuclear count as clean energy?', of: s => (s.clean || {}).a || 'none', say: { yes: ['Yes', 'yes', 'good'], partly: ['In part', 'part', 'part'], no: ['No', 'no', 'bad'], none: ['No law found', '', 'blank'] } },
    offers: { tab: 'On offer', ask: 'What does the state offer?', of: s => (s.offers.some(o => MONEY.includes(o.k)) ? 'money' : s.offers.some(o => o.k !== 'training') ? 'rates' : s.offers.length ? 'training' : 'none'), say: { money: ['Grants, loans or tax breaks', '$', 'b3'], rates: ['Cost recovery or power contracts', 'rates', 'b2'], training: ['Training or research only', 'skills', 'b1'], none: ['Nothing found', '', 'blank'] } },
    record: { tab: 'Passed', ask: 'Which states have passed laws that help?' },
  };
  const STEPS = [1, 2, 3, 5];
  const helping = s => s.record.laws.helps.length;

  let D = null;
  const V = { lens: 'build', state: '', kind: 'all', from: '', more: false, wide: false };
  const ROWS = 20;

  boot();
  async function boot() {
    nightButton();
    try { D = await getJson('../data/states.json'); } catch (e) { const n = $('#notice'); n.textContent = 'The states couldn’t be loaded just now. Try again in a minute.'; n.hidden = false; return; }
    readHash();
    $('#offerstate').replaceChildren(h('option', { value: '', text: 'Every state' }), ...STATES.filter(([c]) => D.states[c].offers.length).map(([c, name]) => h('option', { value: c, text: name })));
    $('#offerstate').addEventListener('change', e => { V.from = e.target.value; V.wide = false; offerTable(); });
    $('#moreoffers').addEventListener('click', () => { V.wide = true; offerTable(); });
    $('#moredecisions').addEventListener('click', () => { V.more = true; decisions(); });
    window.addEventListener('hashchange', () => { readHash(); map(); side(); });
    const all = STATES.flatMap(([c]) => ['build', 'early', 'clean'].map(q => D.states[c][q])).filter(Boolean), done = all.filter(a => a.by).length;
    $('#unchecked').textContent = done ? `${num(done)} of ${num(all.length)} have been checked so far.` : 'none has been checked yet.';
    map(); side(); offerTable(); decisions(); glance();
  }

  function readHash() {
    const m = location.hash.slice(1), [a, b] = m.split('/');
    if (LENS[a]) V.lens = a;
    const st = String(LENS[a] ? b || '' : a).toUpperCase();
    V.state = NAME[st] ? st : '';
  }
  function go(change) {
    Object.assign(V, change);
    history.replaceState(null, '', `${location.pathname}#${V.lens}${V.state ? `/${V.state}` : ''}`);
    map(); side();
  }
  const pick = st => { go({ state: st }); $('.atlas').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const billLink = id => { const b = D.bills[id] || {}; return h('a', { href: `../#${id}`, text: `${b.num || id}${b.yr ? ` (${b.yr})` : ''}` }); };
  const when = d => (d.length === 7 ? fmtDay(`${d}-01`, '').replace(' 1,', '') : fmtDay(d, ''));      // some sources give only the month
  const comma = list => list.flatMap((x, i) => (i ? [i === list.length - 1 ? (list.length > 2 ? ', and ' : ' and ') : ', ', x] : [x]));

  // ---------- the map

  function map() {
    const L = LENS[V.lens], used = {};
    $('#lenses').replaceChildren(...Object.entries(LENS).map(([id, l]) => h('button', { type: 'button', 'aria-pressed': V.lens === id ? 'true' : 'false', text: l.tab, onclick: () => go({ lens: id }) })));
    $('#tiles').replaceChildren(...STATES.map(([code, name, col, row]) => {
      const s = D.states[code], n = V.lens === 'record' ? helping(s) : 0;
      const [says, word, tone] = V.lens === 'record' ? [`${plural(n, 'law')} that ${n === 1 ? 'helps' : 'help'} nuclear since 2025`, n ? String(n) : '', `r${STEPS.filter(x => n >= x).length}`] : L.say[L.of(s)];
      used[V.lens === 'record' ? 'r' : L.of(s)] = true;
      return h('button', { type: 'button', class: `tile ${tone}`, style: `grid-column:${col + 1};grid-row:${row + 1}`, 'aria-pressed': V.state === code ? 'true' : 'false', 'aria-label': `${name}: ${says}`, title: `${name}: ${says}`, onclick: () => go({ state: V.state === code ? '' : code }) },
        h('span', { text: code }), h('span', { class: 'n', text: word }));
    }));
    $('#key').replaceChildren(...(V.lens === 'record'
      ? [h('span', null, 'Laws that help nuclear', h('span', { class: 'ramp' }, ...[0, 1, 2, 3, 4].map(i => h('span', { class: `tile r${i}` }))), `0 to ${STEPS[3]} or more`)]
      : Object.entries(L.say).filter(([k]) => used[k]).map(([, [says, , tone]]) => h('span', null, h('span', { class: `sw tile ${tone}` }), says))));
  }

  // ---------- beside it: the state you picked, or the answer for all of them

  function side() { $('#side').replaceChildren(...(V.state ? oneState(V.state) : everyState())); }

  function everyState() {
    const L = LENS[V.lens], out = [h('h2', { text: L.ask })];
    const chips = codes => h('p', { class: 'codes' }, ...codes.flatMap((c, i) => [h('span', null, h('button', { type: 'button', class: 'link', text: NAME[c], onclick: () => go({ state: c }) }), i < codes.length - 1 ? ',' : ''), ' ']));
    if (V.lens === 'record') {
      const rows = STATES.map(([c]) => c).filter(c => helping(D.states[c])).sort((a, b) => helping(D.states[b]) - helping(D.states[a]) || D.states[b].record.all[0] - D.states[a].record.all[0]).slice(0, 10);
      out.push(h('p', { class: 'facts', text: 'Laws signed since January 2025 that help nuclear power, whether or not they are about it. Beside them, how many of the bills about nuclear became law in the sessions that have finished.' }),
        h('table', { class: 'plain' }, h('thead', null, h('tr', null, h('th', { text: 'State' }), h('th', { class: 'n', text: 'Laws that help' }), h('th', { class: 'n', text: 'Nuclear bills passed' }))),
          h('tbody', null, ...rows.map(c => { const r = D.states[c].record; return h('tr', null, h('td', null, h('button', { type: 'button', class: 'link', text: NAME[c], onclick: () => go({ state: c }) })), h('td', { class: 'n', text: num(helping(D.states[c])) }), h('td', { class: 'n', text: r.all[1] ? `${r.all[0]} of ${r.all[1]}` : r.now[1] ? `${r.now[0]} of ${r.now[1]} so far` : 'none filed' })); }))));
      return out;
    }
    for (const [k, [says]] of Object.entries(L.say)) {
      const codes = STATES.map(([c]) => c).filter(c => L.of(D.states[c]) === k);
      if (!codes.length) continue;
      const states = codes.filter(c => c !== 'DC').length;
      out.push(h('h3', null, says, h('span', { class: 'count', text: `${plural(states, 'state')}${states < codes.length ? ' and D.C.' : ''}` })), chips(codes));
    }
    return out;
  }

  const sources = a => (a.src || []).flatMap((x, i) => [i ? ', ' : ' ', h('a', { href: x.u, rel: 'noopener', text: x.n })]);
  function answer(st, id) {
    const s = D.states[st], L = LENS[id], a = s[id], word = L.say[L.of(s)];
    return [h('dt', { text: L.ask }), h('dd', null, h('b', { class: word[2], text: `${word[0]}.` }), ' ', a && a.s ? a.s : '', a ? sources(a) : null, a ? h('span', { class: `checked${a.by ? ' ok' : ''}`, text: a.by ? `Checked by ${a.by}, ${fmtDay(a.on, D.date)}` : 'Not checked by a person yet' }) : null)];
  }

  function applying(o) {
    const c = o.open;
    if (!c) return MONEY.includes(o.k) ? 'Applications not checked yet' : '';
    const day = c.until ? fmtDay(c.until, '') : '';
    const says = { open: day ? `Open until ${day}` : 'Open now', soon: day ? `Opens ${day}` : 'Announced, not open yet', closed: day ? `Closed ${day}` : 'Closed', rolling: 'Open all year', none: 'No application date yet', unclear: 'Couldn’t tell from the agency’s page' }[c.is];
    return [says, '. ', c.note && !(c.note.includes(day) && day) ? `${c.note} ` : '', h('a', { href: c.url, rel: 'noopener', text: c.src || 'Agency page' }), `, checked ${fmtDay(c.on, D.date)}`];
  }
  const fromWhere = o => (o.bills ? comma(o.bills.slice(0, 3).map(billLink)) : [h('a', { href: o.url, rel: 'noopener', text: o.law || o.src })]);

  function recordText(st) {
    const r = D.states[st].record, out = [], N = r.all[1];
    const passed = ([a, b]) => (a === b ? (b === 1 ? 'the one' : b === 2 ? 'both' : `all ${b}`) : a ? `${a} of the ${b}` : b === 1 ? 'not the one' : `none of the ${b}`);
    if (N) {
      const by = [r.helps[1] && r.helps[1] < N && `${passed(r.helps)} that would help`, r.hurts[1] && `${passed(r.hurts)} that would hurt`].filter(Boolean);
      out.push(`${r.all[0] ? `${r.all[0]} of ${N}` : N === 1 ? 'Its one' : `None of its ${N}`} ${N === 1 ? 'bill' : 'bills'} about nuclear power ${N === 1 && !r.all[0] ? 'did not become law' : 'became law'} in the sessions finished since January 2025${by.length ? `: ${joinAnd(by)}` : ''}.`);
    }
    if (r.now[1]) out.push(`${r.now[0] ? `${r.now[0]} of ${plural(r.now[1], 'bill')} about nuclear power ${r.now[0] === 1 ? 'has' : 'have'} become law so far` : `${plural(r.now[1], 'bill')} about nuclear power ${r.now[1] === 1 ? 'is' : 'are'} waiting`} in the current session.`);
    if (!N && !r.now[1]) out.push('No bill about nuclear power has been filed since January 2025.');
    return out.join(' ');
  }

  function oneState(st) {
    const s = D.states[st], r = s.record;
    const law = (label, ids) => (ids.length ? h('p', null, h('span', { class: 'k', text: label }), ...comma(ids.map(billLink)), '.') : null);
    return [
      h('div', { class: 'sidehead' }, h('h2', { text: s.name }), h('button', { type: 'button', class: 'link', text: 'All states', onclick: () => go({ state: '' }) })),
      h('dl', { class: 'answers' }, ...answer(st, 'build'), ...answer(st, 'early'), ...answer(st, 'clean')),
      h('h3', { text: 'What it offers' }),
      s.offers.length ? h('ul', { class: 'offers' }, ...s.offers.map(o => h('li', null, h('span', { class: 'kind', text: KIND[o.k] }), h('b', { text: o.n }), h('p', null, `${o.pay}. `, h('span', { class: 'k', text: 'For: ' }), `${o.who}. `, o.back ? [h('span', { class: 'k', text: 'In return: ' }), `${o.back}. `] : null, h('span', { class: 'k', text: 'Source: ' }), ...fromWhere(o)), o.open ? h('p', { class: 'apply' }, ...[applying(o)].flat()) : null))) : h('p', { class: 'none', text: s.unread ? 'Nothing found yet.' : 'Nothing found in its laws since 2025, or in the older programs checked.' }),
      s.unread ? h('p', { class: 'apply', text: `${s.unread} of its ${plural(s.laws, 'law')} since 2025 ${s.unread === 1 ? 'is' : 'are'} still to be read for this.` }) : null,
      h('h3', { text: 'What its legislature has passed' }),
      h('p', { text: recordText(st) }),
      law('Not about nuclear, but they help: ', r.other.helps), law('Not about nuclear, but they hurt: ', r.other.hurts),
      s.decisions.length ? h('h3', { text: 'What its regulators and governor decided' }) : null,
      s.decisions.length ? h('ol', { class: 'log decided' }, ...s.decisions.slice(0, 6).map(d => decision(d, true))) : null,
      h('p', { class: 'foot' }, h('a', { href: `../#${st}`, text: `Every ${s.name} bill on the tracker` })),
    ].filter(Boolean);
  }

  // ---------- what the states offer

  function offerTable() {
    const all = STATES.flatMap(([c]) => D.states[c].offers.map(o => ({ st: c, ...o })));
    const groups = { all: ['Everything', () => true], money: ['Grants, loans and tax breaks', o => MONEY.includes(o.k)], recovery: ['Cost recovery', o => o.k === 'recovery'], power: ['Power contracts', o => o.k === 'power'], training: ['Training and research', o => o.k === 'training'] };
    const here = all.filter(o => !V.from || o.st === V.from);
    $('#kinds').replaceChildren(...Object.entries(groups).map(([id, [label, f]]) => h('button', { type: 'button', 'aria-pressed': V.kind === id ? 'true' : 'false', text: id === 'all' ? label : `${label} ${here.filter(f).length}`, onclick: () => { V.kind = id; V.wide = false; offerTable(); } })));
    const show = here.filter(groups[V.kind][1]);
    const every = Object.values(D.states), left = every.reduce((n, s) => n + (s.unread || 0), 0), laws = every.reduce((n, s) => n + s.laws, 0);
    $('#offercount').textContent = `${plural(show.length, 'offer')} in ${plural(new Set(show.map(o => o.st)).size, 'state')}${left ? `. ${num(left)} of the ${num(laws)} laws since 2025 are still to be read for this` : ''}`;
    const more = $('#moreoffers'); more.hidden = V.wide || show.length <= ROWS + 4; more.textContent = `Show all ${show.length}`;
    const cell = (label, ...x) => h('td', { 'data-l': label }, ...x.flat(3));
    let last = '';
    $('#offerlist').replaceChildren(h('table', { class: 'offertable' },
      h('thead', null, h('tr', null, ...['State', 'Offer', 'Who qualifies', 'How much', 'What it asks in return', 'Who runs it, and applying'].map(t => h('th', { text: t })))),
      h('tbody', null, ...show.slice(0, V.wide || show.length <= ROWS + 4 ? show.length : ROWS).map(o => {
        const first = o.st !== last; last = o.st;
        return h('tr', { class: first ? 'first' : '' }, h('th', { scope: 'row' }, h('button', { type: 'button', class: 'link', text: NAME[o.st], onclick: () => pick(o.st) })),
          cell('', h('span', { class: 'kind', text: KIND[o.k] }), h('span', { class: 'name', text: o.n }), h('span', { class: 'law' }, ...fromWhere(o), o.end ? `, ends ${fmtDay(o.end, '')}` : null)),
          cell('Who qualifies', o.who), cell('How much', o.pay), cell('In return', o.back || (o.bills ? 'Nothing the law spells out' : '')), cell('Run by', o.by || '', applying(o) ? h('span', { class: 'apply' }, ...[applying(o)].flat()) : null));
      }))));
  }

  // ---------- decisions

  const decision = (d, brief) => h('li', { class: 'ev' }, h('div', { class: 'meta' }, h('span', { class: 'num', text: brief ? when(d.d) : `${NAME[d.st]}, ${when(d.d)}` }), EFFECT[d.e] ? h('span', { class: `eff ${d.e}`, text: EFFECT[d.e] }) : null, h('span', { text: d.who })),
    h('p', { class: 'what', text: d.h }), h('p', { class: 'more-of-it' }, `${d.s} `, h('a', { href: d.url, rel: 'noopener', text: d.src }), d.dk ? `, ${d.dk}` : ''));
  function decisions() {
    const all = STATES.flatMap(([c]) => D.states[c].decisions).sort((a, b) => (a.d < b.d ? 1 : -1)), show = V.more ? all : all.slice(0, 10);
    $('#decisionlist').replaceChildren(...show.map(d => decision(d, false)));
    const b = $('#moredecisions'); b.hidden = all.length <= show.length; b.textContent = `Show all ${all.length}`;
  }

  // ---------- all of them

  function glance() {
    const word = (s, id) => { const [says, , tone] = LENS[id].say[LENS[id].of(s)]; return h('td', null, h('span', { class: `sw tile ${tone}` }), says); };
    const kinds = s => [...new Set(s.offers.map(o => KIND[o.k]))].join(', ');
    $('#glance').replaceChildren(h('table', { class: 'plain glance' },
      h('thead', null, h('tr', null, ...['State', 'Can you build?', 'Who can pay early?', 'Counts as clean?', 'Offers'].map(t => h('th', { text: t })), h('th', { class: 'n', text: 'Nuclear bills passed' }), h('th', { class: 'n', text: 'Laws that help' }), h('th', { class: 'n', text: 'Decisions' }))),
      h('tbody', null, ...STATES.slice().sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([c, name]) => { const s = D.states[c], r = s.record; return h('tr', null, h('th', { scope: 'row' }, h('button', { type: 'button', class: 'link', text: name, onclick: () => pick(c) })), word(s, 'build'), word(s, 'early'), word(s, 'clean'), h('td', { text: kinds(s) }), h('td', { class: 'n', text: r.all[1] ? `${r.all[0]} of ${r.all[1]}` : '' }), h('td', { class: 'n', text: helping(s) || '' }), h('td', { class: 'n', text: s.decisions.length || '' })); }))));
  }
})();
