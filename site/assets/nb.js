// State Nuclear Bills: the map, the panel beside it, the filters, the list, following bills, and the email alerts.
// The bills are a file on this site, rebuilt every night. What you follow stays in this browser, and goes to the
// alerts Worker (its address is the nb-api meta tag) only if you ask for email.
(() => {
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
  const ALL = 'US';
  const STAGE = {
    prefiled: { label: 'Prefiled', group: 'moving', color: '#9AA3B8' },
    introduced: { label: 'Introduced', group: 'moving', color: '#56648A' },
    passed_one: { label: 'Passed one chamber', group: 'moving', color: '#3D6B9E' },
    passed_both: { label: 'Passed both chambers', group: 'moving', color: '#6A4C93' },
    enacted: { label: 'Enacted', group: 'enacted', color: '#1FA89C' },
    vetoed: { label: 'Vetoed', group: 'stopped', color: '#8F3B1E' },
    failed: { label: 'Failed', group: 'stopped', color: '#B9BCC6' },
    died: { label: 'Died at adjournment', group: 'stopped', color: '#B9BCC6' },
  };
  const GROUPS = [['all', 'Any stage'], ['moving', 'Moving'], ['enacted', 'Enacted'], ['stopped', 'Stopped']];
  const TIERS = [['all', 'All'], ['core', 'About nuclear'], ['indirect', 'Affects nuclear']];
  const SPANS = [['all', 'Since 2025'], ['now', 'Current sessions'], ['old', 'Finished']];
  const EFFECTS = [['all', 'Any effect'], ['helps', 'Helps'], ['hurts', 'Hurts'], ['high', 'High stakes']];
  const EFFECT = { helps: 'Helps nuclear', hurts: 'Hurts nuclear', mixed: 'Cuts both ways' };
  const LEVELS = [1, 4, 8, 16, 32];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const PAGE = 40, PANEL = 7;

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
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  // a label with a shorter form for a phone
  const both = (long, short) => [h('span', { class: 'lg', text: long }), h('span', { class: 'sm', text: short })];
  const store = {
    get(k, d) { try { const v = localStorage.getItem('nuclearbills.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('nuclearbills.' + k, JSON.stringify(v)); } catch (e) { /* private mode: keep it for this visit */ } },
    del(k) { try { localStorage.removeItem('nuclearbills.' + k); } catch (e) { /* nothing kept */ } },
  };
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
  // a session that opens in January reads fine without its year next to a December date
  const soon = d => (Math.abs(days(DATA.date, d)) < 150 ? fmtDay(d, d) : fmtDay(d, ''));
  function fmtClock(at) {
    const m = /T(\d\d):(\d\d)/.exec(at || '');
    if (!m || m[1] === '00') return '';
    const hr = Number(m[1]);
    return `${hr % 12 || 12}:${m[2]} ${hr < 12 ? 'AM' : 'PM'}`;
  }
  const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
  const placeNames = sts => (sts.includes(ALL) ? ['any state'] : sts.map(s => NAME[s]));

  const API = (() => {
    const meta = ($('meta[name="nb-api"]') || {}).content || '';
    const q = new URLSearchParams(location.search).get('api');
    return (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && q ? q : meta).replace(/\/+$/, '');
  })();

  let DATA = null, CHANGES = [];
  let mailOn = false;
  const F = { states: new Set(), topics: new Set(), span: 'all', group: 'all', tier: 'all', effect: 'all', q: '', sort: 'latest', mine: false, shown: PAGE };
  const P = { tab: ['stakes', 'laws', 'changes', 'hearings'].includes(store.get('tab', '')) ? store.get('tab', '') : 'stakes', all: false };
  const keep = new Set((store.get('follow', []) || []).filter(x => typeof x === 'string'));
  let follow = keep;
  let watch = new Set(store.get('watch', []));
  let freq = store.get('freq', 'daily');
  let token = store.get('manage', null);
  let server = null;
  const lastSeen = store.get('seen', null);        // the last day's changes this browser has been shown
  const opened = new Set();
  const save = () => { store.set('follow', [...follow]); store.set('watch', [...watch]); store.set('freq', freq); };

  async function post(path, body) {
    let res, data;
    try { res = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    catch (e) { return { ok: false, error: 'Couldn’t reach the server. Check your connection and try again.' }; }
    try { data = await res.json(); } catch (e) { data = {}; }
    return res.ok ? { ok: true, ...data } : { ok: false, status: res.status, error: data.error || `Something went wrong (${res.status}).` };
  }
  // no-cache: ask whether the file changed, instead of trusting a copy up to ten minutes old
  const getJson = async url => { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

  // ---------- start

  boot();

  async function boot() {
    nightButton();
    bindControls();
    readHash();
    const params = new URLSearchParams(location.search);
    try {
      const [bills, changes] = await Promise.all([getJson('data/bills.json'), getJson('data/changes.json').catch(() => [])]);
      DATA = prepare(bills); CHANGES = changes;
    } catch (e) {
      notice('The bills couldn’t be loaded just now. Try again in a minute.');
      return;
    }
    render();
    const names = f => STATES.filter(([code]) => f((DATA.states || {})[code] || {})).map(s => s[1]).sort();
    const via = names(s => s.via === 'legiscan'), part = names(s => s.part), lent = names(s => s.lent);
    const owed = [via.length && joinAnd(via), part.length && `some of the bills for ${joinAnd(part)}`, lent.length && `the bill texts for ${joinAnd(lent)}`, names(s => s.past).length && 'the finished sessions'].filter(Boolean);
    if (owed.length) $('#via').replaceChildren(cap(owed.length > 1 ? `${owed.slice(0, -1).join(', ')}, and ${owed[owed.length - 1]},` : owed[0]) + ' come from ', h('a', { href: 'https://legiscan.com/', rel: 'noopener', text: 'LegiScan' }), ', under a ', h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', rel: 'noopener', text: 'Creative Commons license' }), '. ');
    openFromHash();
    store.set('seen', DATA.date);
    if (API) {
      try { mailOn = (await getJson(API + '/api/health')).email === true; } catch (e) { mailOn = false; }
      if (params.get('confirm')) await confirmFromLink(params.get('confirm'));
      else if (params.get('manage')) await manageFromLink(params.get('manage'), params.get('unsubscribe') === '1');
      else if (token) await loadAlerts();
      if (params.has('confirm') || params.has('manage') || params.has('unsubscribe')) history.replaceState(null, '', location.pathname + location.hash);
      $('#mailhow').hidden = !mailOn;
      render();
    }
  }

  function prepare(d) {
    d.byId = new Map();
    d.renamed = new Map();
    d.topicLabel = Object.fromEntries((d.topics || []).map(t => [t.id, t.label]));
    for (const b of d.bills) {
      b.when = (b.last && b.last.d) || b.intro || b.seen || '';
      b.born = b.intro || b.seen || '';
      b.isNew = !!b.born && !b.old && days(b.born, d.date) <= 7 && (!!b.intro || (!b.first && ['prefiled', 'introduced'].includes(b.stage)));
      const r = b.read || {};
      b.hay = [b.st, NAME[b.st], b.num, b.num.replace(/\s+/g, ''), b.title, b.desc || '', (b.sponsors || []).join(' '), b.committee || '', r.h || '', r.s || '', r.w || ''].join(' ').toLowerCase();
      d.byId.set(b.id, b);
      for (const old of b.drafts || []) {        // the committee draft it was filed from
        d.renamed.set(old, b.id);
        if (follow.delete(old)) { follow.add(b.id); save(); }
      }
    }
    return d;
  }

  function notice(text) { const n = $('#notice'); n.textContent = text; n.hidden = !text; }
  function banner(text, bad) { const b = $('#banner'); b.textContent = text; b.className = 'banner' + (bad ? ' bad' : ''); b.hidden = !text; }

  // ---------- filtering

  function passes(b, skip) {
    if (F.mine && !follow.has(b.id)) return false;
    if (skip !== 'state' && F.states.size && !F.states.has(b.st)) return false;
    if (F.span !== 'all' && !!b.old !== (F.span === 'old')) return false;
    if (skip !== 'tier' && F.tier !== 'all' && b.tier !== F.tier) return false;
    if (skip !== 'group' && F.group !== 'all' && STAGE[b.stage].group !== F.group) return false;
    if (skip !== 'effect' && F.effect !== 'all' && !fits(b, F.effect)) return false;
    if (skip !== 'topic' && F.topics.size && !b.topics.some(t => F.topics.has(t))) return false;
    if (F.q) { const words = F.q.toLowerCase().split(/\s+/).filter(Boolean); if (!words.every(w => b.hay.includes(w))) return false; }
    return true;
  }
  const fits = (b, e) => !!b.read && (e === 'high' ? b.read.i === 3 : b.read.e === e);
  const byNumber = (a, b) => (a.st === b.st ? a.num.localeCompare(b.num, 'en', { numeric: true }) : NAME[a.st] < NAME[b.st] ? -1 : 1);
  const SORTS = {
    latest: (a, b) => (a.when === b.when ? byNumber(a, b) : a.when < b.when ? 1 : -1),
    newest: (a, b) => (a.born === b.born ? byNumber(a, b) : a.born < b.born ? 1 : -1),
    stakes: (a, b) => ((b.read && b.read.i) || 0) - ((a.read && a.read.i) || 0) || (a.tier === b.tier ? 0 : a.tier === 'core' ? -1 : 1) || SORTS.latest(a, b),
    state: byNumber,
  };
  const visible = () => DATA.bills.filter(b => passes(b)).sort(SORTS[F.sort]);
  const anyFilter = () => F.states.size || F.topics.size || F.span !== 'all' || F.group !== 'all' || F.tier !== 'all' || F.effect !== 'all' || F.q || F.mine;
  const refilter = () => { F.shown = PAGE; render(); };

  // ---------- drawing

  function render() {
    if (!DATA) return;
    counters(); spans(); tiles(); stand(); side(); segs(); topics(); list(); bar(); coverage();
  }

  function counters() {
    const n = t => DATA.bills.filter(b => b.tier === t).length;
    const box = (v, label) => h('div', null, h('b', { text: typeof v === 'number' ? num(v) : v }), label);
    const hearings = DATA.bills.filter(b => b.hear).length;
    const taking = STATES.filter(([code]) => ['on', 'late'].includes(((DATA.states || {})[code] || {}).is)).length;
    $('#counters').replaceChildren(
      box(n('core'), 'about nuclear'), box(n('indirect'), 'affect nuclear'),
      box(DATA.bills.filter(isLaw).length, 'signed since 2025'),
      box(DATA.bills.filter(b => !b.old && STAGE[b.stage].group === 'moving').length, 'still moving'),
      box(DATA.bills.filter(b => b.isNew).length, 'new this week'),
      ...(hearings ? [box(hearings, hearings === 1 ? 'hearing ahead' : 'hearings ahead')] : []),
      box(`${taking} of ${STATES.length}`, 'legislatures taking bills'), box(fmtDay(DATA.date, DATA.date), 'last updated'),
    );
  }
  const isLaw = b => b.stage === 'enacted' && !b.res;

  function spans() {
    $('#spans').replaceChildren(...SPANS.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': F.span === id ? 'true' : 'false', text: label, onclick: () => { F.span = id; P.all = false; refilter(); } })));
  }

  function tiles() {
    const count = {}, fresh = {};
    for (const b of DATA.bills) {
      if (!passes(b, 'state')) continue;
      count[b.st] = (count[b.st] || 0) + 1;
      if (b.isNew) fresh[b.st] = true;
    }
    const off = [];
    $('#tiles').replaceChildren(...STATES.map(([code, name, col, row]) => {
      const n = count[code] || 0, s = (DATA.states || {})[code] || {};
      const law = (DATA.law || {})[code];
      // Where nothing has been filed, or no session has finished, there is nothing to count. The tile says when that changes.
      const turn = n ? '' : F.span === 'now' && s.is === 'soon' ? s.opens : F.span === 'old' ? s.runs : '', wait = turn ? soon(turn) : '';
      const missing = s.is === 'off' && !n && !wait;
      if (missing) off.push(code);
      const say = (missing ? 'not checked yet' : n ? plural(n, 'bill') : wait ? (F.span === 'old' ? `the session since 2025 runs to ${wait}` : `nothing filed yet, opens ${wait}`) : 'none that matter to nuclear power') + (law ? '. State law restricts new reactors' : '');
      return h('button', {
        type: 'button', class: `tile l${LEVELS.filter(t => n >= t).length}${missing ? ' off' : ''}${law ? ' law' : ''}`, style: `grid-column:${col + 1};grid-row:${row + 1}`,
        'aria-pressed': F.states.has(code) ? 'true' : 'false', 'aria-label': `${name}, ${say}`, title: `${name}: ${say}`,
        onclick: () => { F.states.has(code) ? F.states.delete(code) : F.states.add(code); P.all = false; writeHash(); P.asked = false; refilter(); },
      }, h('span', { text: code }), h('span', { class: wait ? 'n opens' : 'n' }, missing ? null : !wait ? String(n) : /, /.test(wait) ? turn.slice(0, 4) : both(wait, `${Number(turn.slice(5, 7))}/${Number(turn.slice(8, 10))}`)), fresh[code] ? h('span', { class: 'fresh' }) : null);
    }));
    $('#key').replaceChildren(...[
      h('span', null, 'Bills', h('span', { class: 'ramp' }, ...[0, 1, 2, 3, 4, 5].map(l => h('span', { style: `background:var(--t${l})` }))), `0 to ${LEVELS[4]}+`),
      F.span === 'all' ? null : h('span', null, `A date is when that session ${F.span === 'now' ? 'opens' : 'ends'}`),
      h('span', null, h('span', { class: 'gold' }), 'A bill filed this week'),
      h('span', null, h('span', { class: 'bans' }), 'State law restricts new reactors'),
      off.length ? h('span', null, h('span', { class: 'tile off', style: 'display:inline-block;width:14px;height:14px;aspect-ratio:auto;padding:0;margin-right:6px;vertical-align:middle' }), 'Not checked yet') : null,
    ].filter(Boolean));
  }

  // ---- the panel: what matters most, what changed, hearings ahead

  const WHY = { key: 'The legislature shares its bills only with a key, which hasn’t been added yet.', blocked: 'Its website turns away automated visits.', down: 'Its website hasn’t answered yet.' };
  function facts(st) {
    const s = (DATA.states || {})[st] || {};
    const cur = (s.sessions || []).filter(x => !/^((not open|no bills) yet|over)$/.test(x.note || '')), next = (s.sessions || []).find(x => x.start > DATA.date);
    const opens = next ? `The ${next.name} opens ${soon(next.start)}.` : '';
    if (s.is === 'off') return `Not checked yet. ${WHY[s.why] || ''} ${opens}`.trim();
    // what came of the last ones
    const back = s.past || [], mine = DATA.bills.filter(b => b.st === st && b.old), laws = mine.filter(isLaw).length;
    const years = joinAnd([...new Set(back.filter(x => !x.special).map(x => x.years))].sort());
    const then = !back.length ? '' : back.every(x => x.laws) ? `Of its ${years} session, only what was signed since January 2025 is here${laws ? `: ${plural(laws, 'law')}` : '. None of it was about nuclear power'}.` : `Its ${years} ${/ and /.test(years) ? 'sessions' : 'session'} took up ${num(back.reduce((t, x) => t + x.bills, 0))} bills. ${mine.length ? `${num(mine.length)} of them ${mine.length === 1 ? 'was' : 'were'} about nuclear power or affected it, and ${laws || 'none'} became law.` : 'None was about nuclear power.'}`;
    if (s.is === 'soon') return `${opens} ${next && next.special ? '' : 'Nothing is filed for it yet.'} ${then}`.replace(/\s+/g, ' ').trim();
    const n = cur.reduce((t, x) => t + (x.bills || 0), 0);
    return `${opens} ${plural(n, 'bill')} checked${cur.length === 1 && !next ? ` in the ${cur[0].name}` : ''}${s.is === 'late' ? `. Last reached on ${fmtDay(s.last, DATA.date)}` : ''}. ${then}`.trim();
  }

  function side() {
    const pick = [...F.states];
    const one = pick.length === 1 ? pick[0] : null;
    const inPick = x => !pick.length || F.states.has(x.st);
    const out = [h('h2', { text: one ? NAME[one] : pick.length ? listOf(pick.map(s => NAME[s]), 3) : 'All states' })];
    if (one) out.push(h('p', { class: 'facts', text: facts(one) }));
    const law = one && (DATA.law || {})[one];
    if (law) out.push(h('p', { class: 'facts lawline' }, h('span', { class: 'bans' }), `State law today: ${law} `, h('a', { href: DATA.lawSource.url, rel: 'noopener', text: DATA.lawSource.name })));
    const changes = CHANGES.filter(e => inPick(e) && DATA.byId.has(e.id));
    const hearings = DATA.bills.filter(b => b.hear && inPick(b)).sort((a, b) => (a.hear.at < b.hear.at ? -1 : 1));
    // the bills that could decide a project, or where there are few of those, the next most serious ones
    const live = DATA.bills.filter(b => inPick(b) && !b.old && b.read && b.read.i && (STAGE[b.stage] || {}).group === 'moving').sort(SORTS.stakes);
    const top = live.filter(b => b.read.i === 3), stakes = top.length > 3 ? top : live.filter(b => b.read.i > 1).slice(0, 6);
    const laws = DATA.bills.filter(b => inPick(b) && isLaw(b)).sort(SORTS.stakes);
    const tabs = [['stakes', 'Most at stake', 'At stake'], ['laws', 'Signed since 2025', 'Signed'], ['changes', 'What changed', 'Changes'], ['hearings', `Hearings${hearings.length ? ` (${hearings.length})` : ''}`]];
    const lists = { stakes, laws, changes, hearings };
    // a state with nothing moving opens on what it has signed, unless you ask for the other
    const tab = one && !P.asked && !lists[P.tab].length && laws.length ? 'laws' : P.tab, items = lists[tab];
    out.push(h('div', { class: 'seg tabs', role: 'group', 'aria-label': 'Panel' }, ...tabs.map(([id, label, short]) =>
      h('button', { type: 'button', 'aria-pressed': tab === id ? 'true' : 'false', onclick: () => { P.tab = id; P.asked = true; P.all = false; store.set('tab', id); side(); } }, short ? both(label, short) : label))));
    // across all states, no state takes more than two of the first places
    const each = {}, first = pick.length || !['stakes', 'laws'].includes(tab) ? items : items.filter(b => (each[b.st] = (each[b.st] || 0) + 1) <= 2);
    const show = P.all ? items : (first.length >= Math.min(items.length, PANEL) ? first : [...first, ...items.filter(b => !first.includes(b))]).slice(0, PANEL);
    if (tab === 'changes') out.push(h('ol', { class: 'log' }, ...(show.length ? byDay(show) : [h('li', { class: 'none', text: one ? 'Nothing new in the last month and a half.' : 'Nothing yet.' })])));
    else if (tab === 'stakes') out.push(h('ol', { class: 'log' }, ...(show.length ? show.map(stakeRow) : [h('li', { class: 'none', text: !one ? 'Nothing yet.' : ((DATA.states || {})[one] || {}).is === 'soon' ? 'Nothing is moving here until the session opens.' : 'None of the bills moving here now would change much for a nuclear plant.' })])));
    else if (tab === 'laws') out.push(h('ol', { class: 'log' }, ...(show.length ? show.map(lawRow) : [h('li', { class: 'none', text: one ? 'Nothing on nuclear power has been signed here since January 2025.' : 'Nothing yet.' })])));
    else out.push(h('ol', { class: 'log' }, ...(show.length ? show.map(hearingRow) : [h('li', { class: 'none', text: 'No hearings are on the calendar for these bills.' })])));
    const foot = h('div', { class: 'foot' },
      items.length > PANEL ? h('button', { type: 'button', class: 'link', text: P.all ? 'Show fewer' : `Show all ${items.length}`, onclick: () => { P.all = !P.all; side(); } }) : null,
      tab === 'hearings' && hearings.length ? h('a', { href: 'hearings.ics', text: 'Add them to your calendar' }) : null,
      tab === 'changes' ? h('a', { href: one ? `feeds/${one.toLowerCase()}.xml` : 'feed.xml', text: 'RSS feed' }) : null,
      mailOn && pick.length < 2 && !(one ? watch.has(one) || watch.has(ALL) : watch.has(ALL)) ? h('button', { type: 'button', class: 'btn small', text: one ? `Email me about new bills in ${NAME[one]}` : 'Email me about every new bill', onclick: () => { watch.add(one || ALL); save(); dialog(token && server ? 'settings' : 'signup'); } }) : null,
    );
    if (foot.childNodes.length) out.push(foot);
    $('#side').replaceChildren(...out);
  }

  const happened = e => {
    const st = STAGE[e.stage] || {};
    if (e.kind === 'new') return 'New bill';
    if (e.was) return e.stage === 'enacted' ? (e.res ? 'Adopted' : 'Signed into law') : st.label;
    if (e.hear) return `Hearing ${soon(e.hear.at)}`;
    if (e.acts && e.acts.length) return e.acts[0].a.length > 90 ? e.acts[0].a.slice(0, 88).replace(/\s+\S*$/, '') + '...' : e.acts[0].a;
    return e.text ? `New text: ${e.text}` : 'Updated';
  };
  function byDay(events) {
    const out = [];
    let day = '';
    for (const e of events) {
      if (e.on !== day) { day = e.on; const ago = days(day, DATA.date); out.push(h('li', { class: 'dayhead', text: ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : fmtDay(day, DATA.date) })); }
      const unseen = lastSeen && (e.found || e.on) > lastSeen;
      out.push(h('li', { class: 'ev' }, h('button', { type: 'button', onclick: () => goTo(e.id) },
        h('span', { class: 'meta' }, h('span', null, unseen ? h('span', { class: 'unseen', title: 'Since your last visit' }) : null, h('span', { class: 'num', text: `${e.st} ${e.num}` })), h('span', { text: happened(e) })),
        e.h || e.title)));
    }
    return out;
  }
  const stakeRow = b => h('li', { class: 'ev' }, h('button', { type: 'button', onclick: () => goTo(b.id) },
    h('span', { class: 'meta' }, h('span', { class: 'num', text: `${b.st} ${b.num}` }), EFFECT[b.read.e] ? h('span', { class: `eff ${b.read.e}`, text: EFFECT[b.read.e] }) : null, h('span', { text: stageText(b) })),
    b.read.h || b.title));
  const lawRow = b => h('li', { class: 'ev' }, h('button', { type: 'button', onclick: () => goTo(b.id) },
    h('span', { class: 'meta' }, h('span', { class: 'num', text: `${b.st} ${b.num}` }), b.read && EFFECT[b.read.e] ? h('span', { class: `eff ${b.read.e}`, text: EFFECT[b.read.e] }) : null, h('span', { text: b.last ? b.last.d.slice(0, 4) : b.yrs || '' })),
    (b.read && b.read.h) || b.title));
  const hearingRow = b => h('li', { class: 'ev' }, h('button', { type: 'button', onclick: () => goTo(b.id) },
    h('span', { class: 'meta' }, h('span', { class: 'num', text: `${b.st} ${b.num}` }), h('span', { text: [soon(b.hear.at), !b.hear.day && fmtClock(b.hear.at)].filter(Boolean).join(', ') }), h('span', { text: b.hear.what })),
    (b.read && b.read.h) || b.title));

  // under the map: how far the bills have got
  function stand() {
    const byStage = {};
    for (const b of DATA.bills) if (passes(b, 'group')) byStage[b.stage] = (byStage[b.stage] || 0) + 1;
    $('#stand').replaceChildren(...Object.keys(STAGE).filter(s => byStage[s]).map(s =>
      h('li', null, h('b', { text: num(byStage[s]) }), h('span', { class: 'sq', style: `background:${STAGE[s].color}` }), STAGE[s].label)));
  }

  function goTo(id) {
    history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
    openFromHash();
  }

  // ---- the filters

  function segs() {
    const seg = (box, options, key, skip, test) => {
      const pool = DATA.bills.filter(b => passes(b, skip));
      $(box).replaceChildren(...options.map(([id, label]) => {
        const n = id === 'all' ? pool.length : pool.filter(b => test(b, id)).length;
        return h('button', { type: 'button', 'aria-pressed': F[key] === id ? 'true' : 'false', text: id === 'all' ? label : `${label} ${num(n)}`, onclick: () => { F[key] = id; refilter(); } });
      }));
    };
    seg('#tiers', TIERS, 'tier', 'tier', (b, id) => b.tier === id);
    seg('#stages', GROUPS, 'group', 'group', (b, id) => STAGE[b.stage].group === id);
    seg('#effects', EFFECTS, 'effect', 'effect', fits);
  }

  function topics() {
    const n = {};
    for (const b of DATA.bills) if (passes(b, 'topic')) for (const t of b.topics) n[t] = (n[t] || 0) + 1;
    $('#topics').replaceChildren(...(DATA.topics || []).filter(t => n[t.id] || F.topics.has(t.id)).map(t => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': F.topics.has(t.id) ? 'true' : 'false',
      onclick: () => { F.topics.has(t.id) ? F.topics.delete(t.id) : F.topics.add(t.id); refilter(); },
    }, t.label, h('span', { class: 'c', text: n[t.id] || 0 }))));
  }

  // ---- the list

  function list() {
    const all = visible();
    const shown = all.slice(0, F.shown);
    const parts = [];
    if (F.mine) parts.push('that you follow');
    if (F.states.size) parts.push('in ' + listOf([...F.states].map(s => NAME[s]), 3));
    if (F.span !== 'all') parts.push(F.span === 'now' ? 'in current sessions' : 'in finished sessions');
    if (F.topics.size) parts.push('on ' + listOf([...F.topics].map(t => DATA.topicLabel[t].toLowerCase()), 2));
    const what = `${plural(all.length, 'bill')}${parts.length ? ' ' + parts.join(' ') : ''}`;
    $('#showing').replaceChildren(...[
      all.length > shown.length ? `Showing ${shown.length} of ${what}` : cap(what),
      anyFilter() ? h('button', { type: 'button', class: 'link', text: 'Clear filters', onclick: clearFilters }) : null,
    ].filter(Boolean));
    $('#take').replaceChildren(...(all.length ? [h('button', { type: 'button', class: 'link', text: anyFilter() ? 'Download these as a spreadsheet' : 'Download as a spreadsheet', onclick: () => download(visible()) })] : []));
    $('#bills').replaceChildren(...(shown.length ? shown.map(row) : [h('li', { class: 'empty', text: F.mine ? 'You aren’t following any bills yet. Check the box beside a bill to follow it.' : 'No bills match. Try fewer filters.' })]));
    const more = $('#more');
    more.hidden = all.length <= shown.length;
    more.textContent = `Show ${Math.min(PAGE, all.length - shown.length)} more`;
  }

  const stageText = b => (b.stage === 'enacted' && b.res ? 'Adopted' : (STAGE[b.stage] || STAGE.introduced).label);
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 3).replace(/\s+\S*$/, '') + '...' : s);

  function row(b) {
    const st = STAGE[b.stage] || STAGE.introduced, r = b.read || {};
    const isOpen = opened.has(b.id);
    const topicText = b.topics.filter(t => t !== 'general' || b.topics.length === 1).slice(0, 3).map(t => DATA.topicLabel[t]).join(', ');
    const li = h('li', { class: 'bill' + (follow.has(b.id) ? ' on' : ''), id: b.id },
      h('div', { class: 'pick' }, h('input', {
        type: 'checkbox', checked: follow.has(b.id), 'aria-label': `Follow ${b.st} ${b.num}`, title: 'Follow this bill',
        onchange: e => { e.target.checked ? follow.add(b.id) : follow.delete(b.id); save(); li.classList.toggle('on', e.target.checked); bar(); },
      })),
      h('div', null,
        h('div', { class: 'head' },
          h('span', { class: 'num', text: `${b.st} ${b.num}` }),
          h('span', { class: 'stage' }, h('span', { class: 'sq', style: `background:${st.color}` }), stageText(b)),
          EFFECT[r.e] ? h('span', { class: `eff ${r.e}`, text: EFFECT[r.e] }) : null,
          r.i === 3 ? h('span', { class: 'tag high', text: 'High stakes', title: 'Could decide whether a plant gets built or stays open there' }) : null,
          b.isNew ? h('span', { class: 'tag new', text: 'New' }) : null,
          b.tier === 'indirect' ? h('span', { class: 'tag indirect', text: 'Affects nuclear', title: 'Not a nuclear bill, but it would change conditions for nuclear power' }) : null,
          b.old ? h('span', { class: 'tag past', text: `${b.yrs} session` }) : null,
        ),
        h('button', { type: 'button', class: 'title', 'aria-expanded': isOpen ? 'true' : 'false', text: r.h || b.title, onclick: () => { isOpen ? opened.delete(b.id) : opened.add(b.id); li.replaceWith(row(b)); } }),
        r.h ? h('p', { class: 'official', text: isOpen ? b.title : clip(b.title, 230) }) : null,
        b.hear ? h('p', { class: 'hearing' }, h('span', { class: 'sq' }), `Hearing ${soon(b.hear.at)}${!b.hear.day && fmtClock(b.hear.at) ? ` at ${fmtClock(b.hear.at)}` : ''}: ${b.hear.what}`) : null,
        h('div', { class: 'lastline' },
          h('span', null, b.last ? h('span', { class: 'when', text: fmtDay(b.last.d, DATA.date) }) : null, b.last ? b.last.a : ''),
          h('span', { class: 'topics', text: topicText }),
        ),
        isOpen ? detail(b) : null,
      ),
    );
    return li;
  }

  const others = (label, ids) => {
    const known = (ids || []).map(id => DATA.byId.get(id)).filter(Boolean);
    return known.length ? h('p', null, h('span', { class: 'k', text: label }), ...known.flatMap((o, i) => [i ? ', ' : '', h('button', { type: 'button', class: 'link', text: `${o.st} ${o.num}`, onclick: () => goTo(o.id) })])) : null;
  };

  function detail(b) {
    const r = b.read;
    const own = (DATA.states || {})[b.st] || {}, s = [...(own.sessions || []), ...(own.past || [])].find(x => x.key === b.ses);
    const sp = b.sponsors || [], extra = (b.nsp || sp.length) - sp.length;
    return h('div', { class: 'detail' },
      r && r.s ? h('p', { text: r.s }) : b.desc ? h('p', { text: b.desc }) : null,
      r && r.w ? h('p', null, h('span', { class: 'k', text: 'For a nuclear project: ' }), r.w) : null,
      r && r.q ? h('blockquote', null, `“${r.q}”`, h('footer', { text: `From the bill’s text${b.ver ? `, ${b.ver}` : ''}` })) : null,
      b.hear ? h('p', null, h('span', { class: 'k', text: 'Next hearing: ' }), [`${soon(b.hear.at)}${!b.hear.day && fmtClock(b.hear.at) ? `, ${fmtClock(b.hear.at)}` : ''}`, b.hear.what, b.hear.where].filter(Boolean).join(', '), b.hear.url ? [' (', h('a', { href: b.hear.url, rel: 'noopener', text: 'agenda' }), ')'] : null) : null,
      s ? h('p', null, h('span', { class: 'k', text: 'Session: ' }), `${s.name}${s.start > DATA.date ? `, opens ${soon(s.start)}` : ''}`) : null,
      sp.length ? h('p', null, h('span', { class: 'k', text: sp.length + extra === 1 ? 'Sponsor: ' : 'Sponsors: ' }), joinAnd(extra > 0 ? [...sp, `${extra} more`] : sp)) : null,
      b.committee ? h('p', null, h('span', { class: 'k', text: 'Committee: ' }), b.committee) : null,
      others('Nearly the same bill in this legislature: ', b.twins),
      others('Different changes to the same law: ', b.kin),
      others('Shares wording with bills in other states: ', b.like),
      (b.acts || []).length ? h('ol', { class: 'history' }, ...b.acts.map(x => h('li', null, h('time', { datetime: x.d, text: fmtDay(x.d, '') }), h('span', { text: x.a })))) : null,
      h('p', { class: 'k', style: 'font-size:15px', text: r ? `Read by Claude on ${fmtDay(r.at, '')}${r.from === 'summary' ? ', from the official summary only' : ', from the bill’s text'}${r.c === 'low' ? '. It wasn’t sure about this one' : ''}. It can misread a bill, so check the text.` : 'Claude hasn’t read this one yet. It will by tomorrow morning.' }),
      h('div', { class: 'links' },
        b.links.page ? h('a', { href: b.links.page, rel: 'noopener', text: 'Legislature’s page' }) : null,
        b.links.text ? h('a', { href: b.links.text, rel: 'noopener', text: 'Bill text' }) : null,
        h('a', { href: `#${b.id}`, text: 'Link to this bill' }),
      ),
    );
  }

  function download(bills) {
    const cols = [['State', b => NAME[b.st]], ['Bill', b => b.num], ['About', b => (b.tier === 'core' ? 'Nuclear' : 'Affects nuclear')], ['What it does', b => b.read && b.read.h], ['Effect', b => b.read && EFFECT[b.read.e]],
      ['High stakes', b => (b.read && b.read.i === 3 ? 'Yes' : '')], ['Summary', b => b.read && b.read.s], ['For a nuclear project', b => b.read && b.read.w], ['Official title', b => b.title], ['Status', stageText], ['Introduced', b => b.intro],
      ['Last action date', b => b.last && b.last.d], ['Last action', b => b.last && b.last.a], ['Next hearing', b => b.hear && b.hear.at.slice(0, 16).replace('T', ' ')], ['Sponsors', b => (b.sponsors || []).join(', ')], ['Tracker', b => `https://leonmgarcia.com/nuclearbills/#${b.id}`], ['Legislature', b => b.links.page], ['Text', b => b.links.text]];
    const cell = v => { let s = String(v == null || v === false ? '' : v).replace(/\s+/g, ' ').trim(); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = '\ufeff' + [cols.map(c => c[0]), ...bills.map(b => cols.map(c => c[1](b)))].map(r => r.map(cell).join(',')).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: `nuclear-bills-${DATA.date}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function coverage() {
    const body = $('#coverBody');
    if (body.childNodes.length || !DATA.states) return;
    const say = (st, s) => {
      if (s.is === 'off') return h('span', { class: 'bad', text: `Not checked yet. ${WHY[s.why] || ''}`.trim() });
      if (s.is === 'late') return h('span', { class: 'bad', text: `Hasn’t answered since ${fmtDay(s.last, DATA.date)}` });
      if (s.is === 'soon') return s.opens ? `Opens ${soon(s.opens)}, nothing filed yet` : 'Between sessions';
      return s.opens ? `Opens ${soon(s.opens)}, taking early bills` : 'In session';
    };
    body.append(h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { text: 'State' }), h('th', { class: 'n', text: 'Bills this session' }), h('th', { class: 'n', text: 'Finished sessions' }), h('th', { class: 'n', text: 'On this page' }), h('th', { text: 'Last checked' }), h('th', { text: 'Where it stands' }))),
      h('tbody', null, ...STATES.slice().sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([st, name]) => { const s = DATA.states[st] || {}; return h('tr', null, h('td', { text: name }), h('td', { class: 'n', text: num(s.bills || 0) }), h('td', { class: 'n', text: num((s.past || []).reduce((t, x) => t + x.bills, 0)) }), h('td', { class: 'n', text: num(s.tracked || 0) }), h('td', { text: s.last ? fmtDay(s.last, DATA.date) : '' }), h('td', null, say(st, s))); })))));
  }

  // ---------- following and alerts

  const dirty = () => !!(server && (!sameSet(follow, new Set(server.bills)) || !sameSet(watch, new Set(server.states)) || freq !== server.frequency));

  function bar() {
    const el = $('#bar');
    const n = [...follow].filter(id => DATA.byId.has(id)).length;
    const alertsOn = token && server && server.status === 'active';
    if (!n && !alertsOn) { el.hidden = true; document.body.style.paddingBottom = ''; return; }
    el.hidden = false;
    let text;
    if (alertsOn && dirty()) text = `${plural(n, 'bill')} checked. Your alerts aren’t updated yet.`;
    else if (alertsOn) text = `Email alerts on for ${plural(server.bills.length, 'bill')}${server.states.length ? ` and new bills in ${listOf(placeNames(server.states), 2)}` : ''}.`;
    else text = `Following ${plural(n, 'bill')}${mailOn ? '' : ', kept in this browser'}.`;
    $('#barText').textContent = text;
    const only = $('#onlyMine');
    only.setAttribute('aria-pressed', F.mine ? 'true' : 'false');
    only.hidden = !n;
    $('#undo').hidden = !(alertsOn && dirty());
    const main = $('#alerts');
    main.hidden = !(mailOn || alertsOn);
    main.textContent = alertsOn ? (dirty() ? 'Save changes' : 'Alert settings') : 'Email me when they move';
    document.body.style.paddingBottom = el.offsetHeight + 'px';
  }

  function adopt(sel) {
    server = { email: sel.email, status: sel.status, frequency: sel.frequency || 'daily', bills: sel.bills || [], states: sel.states || [] };
    follow = new Set(server.bills);
    watch = new Set(server.states);
    freq = server.frequency;
    save();
  }

  async function confirmFromLink(t) {
    const r = await post('/api/confirm', { token: t });
    if (!r.ok) { banner(r.error, true); return; }
    token = r.token; store.set('manage', token);
    adopt(r);
    banner(`You’re signed up. ${r.email} will hear when ${server.bills.length ? `any of ${plural(server.bills.length, 'bill')} moves` : ''}${server.bills.length && server.states.length ? ', and ' : ''}${server.states.length ? `a new nuclear bill turns up in ${listOf(placeNames(server.states), 3)}` : ''}.`);
  }

  async function manageFromLink(t, unsubscribe) {
    const r = await post('/api/manage', { token: t });
    if (!r.ok) { banner(r.error, true); return; }
    token = t; store.set('manage', token);
    adopt(r);
    if (unsubscribe) { setTimeout(() => dialog('unsubscribe'), 0); return; }
    banner(r.status === 'active'
      ? `These are the bills ${r.email} follows. Check or uncheck bills, then press Save changes at the bottom.`
      : `Alerts to ${r.email} are off. Check the bills you want and press Email me when they move.`);
  }

  async function loadAlerts() {
    const r = await post('/api/manage', { token });
    if (r.ok) adopt(r);
    else if (r.status === 403) { token = null; server = null; store.del('manage'); }
  }

  async function saveAlerts() {
    const r = await post('/api/manage', { token, action: 'update', bills: [...follow], states: [...watch], frequency: freq });
    if (!r.ok) return r;
    adopt(r);
    banner(server.status === 'active' ? 'Saved. Your alerts match the bills checked here.' : 'Saved. With nothing checked, no emails will come.');
    render();
    return r;
  }

  // ---------- the dialog

  function dialog(kind) {
    const dlg = $('#dlg'), body = $('#dlgBody'), form = $('#dlgForm');
    const err = h('p', { class: 'err', role: 'alert' });
    const ids = [...follow].filter(id => DATA.byId.has(id));
    const names = ids.map(id => { const b = DATA.byId.get(id); return `${b.st} ${b.num}`; });
    const freqRow = () => h('div', { class: 'row' },
      h('span', { class: 'lbl', text: 'How often' }),
      ...[['daily', 'The morning after something happens'], ['weekly', 'Mondays, with the whole week']].map(([v, label]) =>
        h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'freq', value: v, checked: freq === v, onchange: () => { freq = v; save(); } }), label)));
    const statesRow = () => {
      const chips = h('div', { class: 'statechips' });
      const pick = h('select', { class: 'field', 'aria-label': 'Add a state' });
      const label = st => (st === ALL ? 'Every state' : NAME[st]);
      const draw = () => {
        chips.replaceChildren(...[...watch].sort().map(st => h('button', { type: 'button', class: 'chip', 'aria-label': `Remove ${label(st)}`, text: label(st), onclick: () => { watch.delete(st); save(); draw(); } })));
        pick.hidden = watch.has(ALL);
        pick.replaceChildren(h('option', { value: '', text: watch.size ? 'Add another state' : 'Choose a state' }), h('option', { value: ALL, text: 'Every state' }), ...STATES.filter(s => !watch.has(s[0])).sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(s => h('option', { value: s[0], text: s[1] })));
      };
      pick.addEventListener('change', () => { if (!pick.value) return; if (pick.value === ALL) watch.clear(); watch.add(pick.value); save(); draw(); });
      draw();
      return h('div', { class: 'row' }, h('span', { class: 'lbl', text: 'Also tell me about new nuclear bills and new laws in' }), chips, pick);
    };
    form.onsubmit = null;
    let content;
    if (kind === 'signup') {
      const email = h('input', { class: 'field', type: 'email', id: 'email', autocomplete: 'email', required: true, placeholder: 'you@company.com' });
      const trap = h('input', { class: 'hp', type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
      const go = h('button', { type: 'submit', class: 'btn primary', text: 'Send me the link' });
      content = [
        h('p', { text: ids.length ? `You’re following ${plural(ids.length, 'bill')}: ${listOf(names, 5)}.` : 'Pick bills with the boxes beside them, or a state below.' }),
        h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'email', text: 'Email' }), email), trap,
        freqRow(), statesRow(),
        h('div', { class: 'acts' }, go), err,
        h('p', { class: 'fine', text: 'A confirmation link comes first, and nothing else is sent until you click it. Your address is used for these alerts and nothing else. Every email has a link to change them or stop them.' }),
      ];
      form.onsubmit = async e => {
        e.preventDefault();
        if (!ids.length && !watch.size) { err.textContent = 'Pick at least one bill or one state.'; return; }
        go.disabled = true; err.textContent = '';
        const r = await post('/api/subscribe', { email: email.value, bills: ids, states: [...watch], frequency: freq, website: trap.value });
        go.disabled = false;
        if (!r.ok) { err.textContent = r.error; return; }
        body.replaceChildren(
          h('p', { text: `A link is on its way to ${email.value.trim()}. Click it to start your alerts. It works for 48 hours.` }),
          h('p', { class: 'fine', text: 'If it isn’t there in a few minutes, look in your spam folder.' }),
          h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn primary', text: 'Done', onclick: () => dlg.close() })),
        );
      };
      setTimeout(() => email.focus(), 30);
    } else if (kind === 'settings') {
      const go = h('button', { type: 'submit', class: 'btn primary', text: 'Save' });
      content = [
        h('p', { text: `Alerts go to ${server.email}. ${ids.length ? `${plural(ids.length, 'bill')} checked: ${listOf(names, 5)}.` : 'No bills checked.'}` }),
        freqRow(), statesRow(),
        h('div', { class: 'acts' }, go, h('button', { type: 'button', class: 'btn danger', text: 'Stop all emails', onclick: () => dialog('unsubscribe') })), err,
      ];
      form.onsubmit = async e => {
        e.preventDefault();
        go.disabled = true;
        const r = await saveAlerts();
        go.disabled = false;
        if (!r.ok) { err.textContent = r.error; return; }
        dlg.close();
      };
    } else {
      const stop = h('button', { type: 'submit', class: 'btn danger', text: 'Stop all emails' });
      content = [
        h('p', { text: `Stop every email to ${server ? server.email : 'this address'}?` }),
        h('div', { class: 'acts' }, stop, h('button', { type: 'button', class: 'btn', text: 'Keep them', onclick: () => dlg.close() })), err,
      ];
      form.onsubmit = async e => {
        e.preventDefault();
        stop.disabled = true;
        const r = await post('/api/manage', { token, action: 'unsubscribe' });
        stop.disabled = false;
        if (!r.ok) { err.textContent = r.error; return; }
        const email = r.email;
        token = null; server = null; store.del('manage');
        banner(`Done. No more emails will go to ${email}. The bills you checked stay checked in this browser.`);
        dlg.close();
        render();
      };
    }
    $('#dlg-h').textContent = kind === 'unsubscribe' ? 'Stop email alerts' : 'Email alerts';
    body.replaceChildren(...content);
    if (!dlg.open) dlg.showModal();
  }

  // ---------- controls, the address bar

  function bindControls() {
    const q = $('#q');
    let t;
    q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { F.q = q.value.trim(); refilter(); }, 120); });
    const sp = $('#statepick');
    sp.replaceChildren(h('option', { value: '', text: 'All states' }), ...STATES.slice().sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(s => h('option', { value: s[0], text: s[1] })));
    sp.addEventListener('change', () => { F.states = sp.value ? new Set([sp.value]) : new Set(); writeHash(); refilter(); });
    $('#sort').addEventListener('change', e => { F.sort = e.target.value; render(); });
    $('#more').addEventListener('click', () => { F.shown += PAGE; list(); });
    $('#onlyMine').addEventListener('click', () => { F.mine = !F.mine; refilter(); if (F.mine) $('#finder').scrollIntoView({ behavior: 'smooth' }); });
    $('#undo').addEventListener('click', () => { adopt(server); render(); });
    $('#alerts').addEventListener('click', () => {
      if (token && server && server.status === 'active') { if (dirty()) saveAlerts().then(r => { if (!r.ok) banner(r.error, true); }); else dialog('settings'); }
      else dialog('signup');
    });
    $('#dlgX').addEventListener('click', () => $('#dlg').close());
    $('#dlg').addEventListener('close', () => render());
    window.addEventListener('hashchange', () => { readHash(); render(); openFromHash(); });
  }

  function clearFilters() {
    Object.assign(F, { states: new Set(), topics: new Set(), span: 'all', group: 'all', tier: 'all', effect: 'all', q: '', mine: false, shown: PAGE });
    $('#q').value = '';
    writeHash(); render();
  }

  function readHash() {
    const m = location.hash.slice(1).toUpperCase();
    if (/^[A-Z]{2}(,[A-Z]{2})*$/.test(m)) F.states = new Set(m.split(',').filter(s => NAME[s]));
    const sp = $('#statepick');
    if (sp && sp.options.length) sp.value = F.states.size === 1 ? [...F.states][0] : '';
  }

  function writeHash() {
    const want = F.states.size ? '#' + [...F.states].join(',') : '';
    if (location.hash !== want) history.replaceState(null, '', location.pathname + location.search + want);
    $('#statepick').value = F.states.size === 1 ? [...F.states][0] : '';
  }

  function openFromHash() {
    const id = location.hash.slice(1).toLowerCase();
    if (!DATA || !/^[a-z]{2}-\d{4}/.test(id)) return;
    const b = DATA.byId.get(id) || DATA.byId.get(DATA.renamed.get(id));
    if (!b) { banner('That bill isn’t on the tracker now. Its session may have ended, or a closer reading ruled it out.', true); return; }
    if (!passes(b)) { const keepHash = location.hash; clearFilters(); history.replaceState(null, '', location.pathname + location.search + keepHash); }
    const at = visible().indexOf(b);
    if (at >= F.shown) F.shown = at + 1;
    opened.add(b.id);
    list();
    const el = document.getElementById(b.id);
    if (el) el.scrollIntoView({ block: 'start' });
  }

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
})();
