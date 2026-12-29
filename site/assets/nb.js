// State Nuclear Bills: the map, the panel beside it, the list, following bills, and the email updates.
// The bills are a file on this site, rebuilt every night. What you follow stays in this browser, and goes to the
// alerts Worker (its address is the nb-api meta tag) only if you ask for email.
(() => {
  'use strict';

  const { STATES, NAME, ASK, SAY, EFFECT, $, h, num, plural, joinAnd, listOf, cap, days, fmtDay, answer, offersText, passedText, getJson, nightButton } = window.NB;
  const ALL = 'US';
  // what the page calls each stage, and the legislatures' word for it, which the spreadsheet has
  const STAGE = {
    prefiled: { say: 'Filed for the next session', label: 'Prefiled', group: 'live' },
    introduced: { say: 'Introduced', label: 'Introduced', group: 'live' },
    passed_one: { say: 'Passed one chamber', label: 'Passed one chamber', group: 'live' },
    passed_both: { say: 'Passed both chambers', label: 'Passed both chambers', group: 'live' },
    enacted: { say: 'Became law', label: 'Enacted', group: 'passed' },
    vetoed: { say: 'Vetoed', label: 'Vetoed', group: 'stopped' },
    failed: { say: 'Didn’t pass', label: 'Failed', group: 'stopped' },
    died: { say: 'Didn’t pass', label: 'Died at adjournment', group: 'stopped' },
  };
  // the menus above the list. The first choice of each is no filter at all.
  const MENUS = {
    status: [['', 'Any status'], ['live', 'Still being considered'], ['passed', 'Passed'], ['stopped', 'Didn’t pass']],
    effect: [['', 'Any effect'], ['helps', 'Helps nuclear'], ['hurts', 'Hurts nuclear'], ['mixed', 'Could help or hurt'], ['high', 'High stakes']],
    topic: [['', 'Any topic']],
    sort: [['', 'Latest action first'], ['newest', 'Newest bills first'], ['stakes', 'Highest stakes first'], ['state', 'By state']],
  };
  const EXTRA = ['effect', 'topic', 'sort'];
  const KINDS = [['core', 'Nuclear bills'], ['indirect', 'Other bills that affect nuclear']];
  const LEVELS = [1, 4, 8, 16, 32];      // bills it takes for each darker shade on the map
  const PAGE = 20, PANEL = 5;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('nuclearbills.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('nuclearbills.' + k, JSON.stringify(v)); } catch (e) { /* private mode: keep it for this visit */ } },
    del(k) { try { localStorage.removeItem('nuclearbills.' + k); } catch (e) { /* nothing kept */ } },
  };
  // a session that opens in January reads fine without its year next to a December date
  const soon = d => (Math.abs(days(DATA.date, d)) < 150 ? fmtDay(d, d) : fmtDay(d, ''));
  function fmtClock(at) {
    const m = /T(\d\d):(\d\d)/.exec(at || '');
    if (!m || m[1] === '00') return '';
    const hr = Number(m[1]);
    return `${hr % 12 || 12}:${m[2]} ${hr < 12 ? 'AM' : 'PM'}`;
  }
  const at = x => (!x.day && fmtClock(x.at) ? ` at ${fmtClock(x.at)}` : '');
  const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
  const placeNames = sts => (sts.includes(ALL) ? ['any state'] : sts.map(s => NAME[s]));

  const API = (() => {
    const meta = ($('meta[name="nb-api"]') || {}).content || '';
    const q = new URLSearchParams(location.search).get('api');
    return (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && q ? q : meta).replace(/\/+$/, '');
  })();

  let DATA = null, CHANGES = [], PLACES = null;      // PLACES: the other page's file, for the answers about one state
  let mailOn = false;
  const F = { states: new Set(), kind: 'core', status: '', effect: '', topic: '', sort: '', q: '', mine: false, shown: PAGE };
  const P = { tab: 'watch', n: PANEL };
  let follow = new Set((store.get('follow', []) || []).filter(x => typeof x === 'string'));
  let watch = new Set(store.get('watch', []));
  let freq = store.get('freq', 'daily');
  let token = store.get('manage', null);
  let server = null, said = '';      // said: what the bar says about the last save, until something changes
  const opened = new Set();
  const save = () => { store.set('follow', [...follow]); store.set('watch', [...watch]); store.set('freq', freq); };

  async function post(path, body) {
    let res, data;
    try { res = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    catch (e) { return { ok: false, error: 'Couldn’t reach the server. Check your connection and try again.' }; }
    try { data = await res.json(); } catch (e) { data = {}; }
    return res.ok ? { ok: true, ...data } : { ok: false, status: res.status, error: data.error || `Something went wrong (${res.status}).` };
  }
  // ---------- start

  boot();

  async function boot() {
    nightButton();
    bindControls();
    readHash();
    const params = new URLSearchParams(location.search);
    try {
      const [bills, changes, places] = await Promise.all([getJson('data/bills.json'), getJson('data/changes.json').catch(() => []), getJson('data/states.json').catch(() => null)]);
      DATA = prepare(bills); CHANGES = changes; PLACES = places && places.states;
    } catch (e) {
      notice('The bills couldn’t be loaded just now. Try again in a minute.', true);
      return;
    }
    menu('topic', [...MENUS.topic, ...DATA.topics.map(t => [t.id, t.label])]);
    render();
    const names = f => STATES.filter(([code]) => f((DATA.states || {})[code] || {})).map(s => s[1]).sort();
    const via = names(s => s.via === 'legiscan'), part = names(s => s.part), lent = names(s => s.lent);
    const owed = [via.length && joinAnd(via), part.length && `some of the bills for ${joinAnd(part)}`, lent.length && `the bill texts for ${joinAnd(lent)}`, names(s => s.past).length && 'the finished sessions'].filter(Boolean);
    if (owed.length) $('#via').replaceChildren(cap(owed.length > 1 ? `${owed.slice(0, -1).join(', ')}, and ${owed[owed.length - 1]},` : owed[0]) + ' come from ', h('a', { href: 'https://legiscan.com/', rel: 'noopener', text: 'LegiScan' }), ', under a ', h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', rel: 'noopener', text: 'Creative Commons license' }), '. ');
    openFromHash();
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
    d.topics = d.topics || [];
    d.topicLabel = Object.fromEntries(d.topics.map(t => [t.id, t.label]));
    for (const b of d.bills) {
      b.when = (b.last && b.last.d) || b.intro || b.seen || '';
      b.born = b.intro || b.seen || '';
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

  // a message at the top of the page: what an email's link just did, or what went wrong
  function notice(text, bad) {
    const n = $('#notice');
    n.textContent = text; n.className = `wide note${bad ? ' bad' : ''}`; n.hidden = !text;
    if (text) n.scrollIntoView({ block: 'nearest' });
  }

  // ---------- which bills show

  // everything but the kind of bill, which the two tabs over the list split them by
  function passes(b, anyState) {
    if (F.mine && !follow.has(b.id)) return false;
    if (!anyState && F.states.size && !F.states.has(b.st)) return false;
    if (F.status && group(b) !== F.status) return false;
    if (F.effect && !(b.read && (F.effect === 'high' ? b.read.i === 3 : b.read.e === F.effect))) return false;
    if (F.topic && !b.topics.includes(F.topic)) return false;
    return !F.q || F.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => b.hay.includes(w));
  }
  const byNumber = (a, b) => (a.st === b.st ? a.num.localeCompare(b.num, 'en', { numeric: true }) : NAME[a.st] < NAME[b.st] ? -1 : 1);
  const latest = (a, b) => (a.when === b.when ? byNumber(a, b) : a.when < b.when ? 1 : -1);
  const SORTS = {
    newest: (a, b) => (a.born === b.born ? byNumber(a, b) : a.born < b.born ? 1 : -1),
    stakes: (a, b) => ((b.read && b.read.i) || 0) - ((a.read && a.read.i) || 0) || (a.tier === b.tier ? 0 : a.tier === 'core' ? -1 : 1) || latest(a, b),
    state: byNumber,
  };
  const visible = kind => DATA.bills.filter(b => b.tier === kind && passes(b)).sort(SORTS[F.sort] || latest);
  const narrowed = () => !!(F.status || F.effect || F.topic || F.q || F.mine);      // by more than the state
  const group = b => (b.old && b.stage === 'passed_both' ? 'passed' : (STAGE[b.stage] || STAGE.introduced).group), live = b => group(b) === 'live';
  const refilter = () => { F.shown = PAGE; render(); };

  function render() {
    if (!DATA) return;
    map(); side(); list(); bar(); coverage();
    const on = token && server && server.status === 'active';
    $('#signup').hidden = !(mailOn || on);
    $('#signup').textContent = on ? 'Email settings' : 'Email me updates';
  }

  // ---------- the map

  const TILE = {};
  function map() {
    const n = {};
    for (const b of DATA.bills) if (passes(b, true)) n[b.st] = (n[b.st] || 0) + 1;
    if (!TILE.AL) {
      $('#tiles').replaceChildren(...STATES.map(([code, , col, row]) => (TILE[code] = h('button', { type: 'button', style: `grid-column:${col + 1};grid-row:${row + 1}`, onclick: e => pickState(code, e.metaKey || e.ctrlKey || e.shiftKey) }, h('span', { text: code }), h('span', { class: 'n' })))));
    }
    for (const [code, name] of STATES) {
      const t = TILE[code], c = n[code] || 0, say = `${name}: ${plural(c, 'bill')}`;
      t.className = `tile l${LEVELS.filter(x => c >= x).length}`;
      t.title = say; t.setAttribute('aria-label', say); t.setAttribute('aria-pressed', F.states.has(code) ? 'true' : 'false');
      t.lastChild.textContent = c || '';
    }
    $('#hint').textContent = narrowed() ? 'The numbers count only the bills that match your filters below.' : 'The number is how many bills the state has had since 2025.';
  }

  // A click picks one state, or goes back to all of them. With Shift, Ctrl or Command held, it adds a state.
  function pickState(code, add) {
    const had = F.states.has(code);
    if (add) had ? F.states.delete(code) : F.states.add(code);
    else F.states = new Set(!code || (had && F.states.size === 1) ? [] : [code]);
    P.n = PANEL;
    writeHash(); refilter();
  }

  // ---------- beside it: the state you picked, or what to watch in all of them

  function side() {
    const pick = [...F.states];
    $('#side').replaceChildren(...(pick.length === 1 ? oneState(pick[0]) : board(pick)).filter(Boolean));
  }

  function sessionText(st) {
    const s = (DATA.states || {})[st] || {}, all = (s.sessions || []).filter(x => !x.special);
    if (s.is === 'off') return 'Its bills can’t be checked yet, because its website hasn’t answered.';
    const next = all.filter(x => x.start > DATA.date).sort((a, b) => (a.start < b.start ? -1 : 1))[0], now = all.some(x => x.start <= DATA.date && x.end >= DATA.date && x.note !== 'over');
    const late = s.is === 'late' ? ` Its website last answered on ${fmtDay(s.last, DATA.date)}.` : '';
    return (next ? `Its next session opens ${soon(next.start)}.` : now ? 'Its legislature is in session.' : 'Its legislature isn’t in session now.') + late;
  }

  function oneState(st) {
    const s = PLACES && PLACES[st], n = DATA.bills.filter(b => b.st === st && passes(b)).length;
    const line = (q, a) => [h('dt', { text: ASK[q] }), h('dd', { text: a })];
    const asked = q => { const a = answer(s, q); return SAY[q][a] + (q === 'build' && a !== 'yes' && s[q].s ? `. ${s[q].s}` : ''); };
    return [
      h('div', { class: 'sidehead' }, h('h2', { text: NAME[st] }), h('button', { type: 'button', class: 'link', text: 'All states', onclick: () => pickState('') })),
      h('p', { class: 'muted', text: sessionText(st) }),
      s && h('dl', { class: 'qa' }, line('build', asked('build')), line('early', asked('early')), line('clean', asked('clean')), line('offers', offersText(s)), line('record', passedText(s.record))),
      h('div', { class: 'acts' },
        n ? h('button', { type: 'button', class: 'btn', text: `See ${n === 1 ? 'its bill' : `its ${num(n)} bills`}`, onclick: toList }) : null,
        mailOn && !watch.has(st) && !watch.has(ALL) ? h('button', { type: 'button', class: 'btn', text: `Email me about ${NAME[st]}`, onclick: () => { watch.add(st); save(); dialog(token && server ? 'settings' : 'signup'); } }) : null,
        s ? h('a', { href: `states/#${st}`, text: `More about ${NAME[st]}` }) : null),
    ];
  }

  function board(pick) {
    const inPick = x => !pick.length || F.states.has(x.st), weight = e => (DATA.byId.get(e.id).read || {}).i || 0;
    const going = DATA.bills.filter(b => inPick(b) && live(b) && b.read && b.read.i > 1).sort(SORTS.stakes), top = going.filter(b => b.read.i === 3);
    const lists = {
      watch: top.length ? top : going,
      news: CHANGES.filter(e => inPick(e) && DATA.byId.has(e.id)).sort((a, b) => (a.on === b.on ? weight(b) - weight(a) : a.on < b.on ? 1 : -1)),
      hearings: DATA.bills.filter(b => b.hear && inPick(b)).sort((a, b) => (a.hear.at < b.hear.at ? -1 : 1)),
    };
    const tabs = [['watch', 'Bills to watch'], ['news', 'What’s new'], ...(lists.hearings.length ? [['hearings', 'Hearings']] : [])];
    const tab = tabs.some(([id]) => id === P.tab) ? P.tab : 'watch', items = lists[tab];
    // across all states, no state takes more than two of the first places
    const each = {}, first = tab !== 'watch' || pick.length ? items : items.filter(b => (each[b.st] = (each[b.st] || 0) + 1) <= 2);
    const show = first.slice(0, P.n);
    const none = { watch: 'Nothing big is being considered there now.', news: 'Nothing new in the last month and a half.' }[tab];
    const seeAll = () => { Object.assign(F, { status: 'live', effect: 'high', topic: '', sort: '', q: '', mine: false }); $('#q').value = ''; setMenus(); refilter(); toList(); };
    return [
      pick.length ? h('div', { class: 'sidehead' }, h('h2', { text: listOf(pick.map(s => NAME[s]), 3) }), h('button', { type: 'button', class: 'link', text: 'All states', onclick: () => pickState('') })) : null,
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'What to show' }, tabs.map(([id, text]) => h('button', { type: 'button', 'aria-pressed': tab === id ? 'true' : 'false', text, onclick: () => { P.tab = id; P.n = PANEL; side(); } }))),
      tab === 'watch' && top.length ? h('p', { class: 'muted', text: 'These could decide whether a plant gets built or stays open.' }) : null,
      h('ol', { class: 'log' }, show.length ? (tab === 'news' ? byDay(show) : show.map(b => entry(b, tab === 'hearings' ? `${soon(b.hear.at)}${at(b.hear)}` : ''))) : h('li', { class: 'muted', text: none })),
      items.length > show.length ? (tab === 'watch' && top.length ? h('button', { type: 'button', class: 'link', text: `See all ${items.length}`, onclick: seeAll }) : h('button', { type: 'button', class: 'link', text: 'Show more', onclick: () => { P.n += 10; side(); } })) : null,
      tab === 'hearings' ? h('p', null, h('a', { href: 'hearings.ics', text: 'Add them to your calendar' })) : null,
    ];
  }

  // one bill in the panel, which opens it in the list
  const effect = e => (EFFECT[e] ? h('span', { class: `eff ${e}`, text: EFFECT[e] }) : null);
  const entry = (b, more) => h('li', null, h('p', { class: 'meta' }, h('span', { class: 'num', text: `${NAME[b.st]} ${b.num}` }), more ? h('span', { text: more }) : effect((b.read || {}).e)),
    h('button', { type: 'button', class: 'headline', text: (b.read && b.read.h) || b.title, onclick: () => goTo(b.id) }));

  const happened = e => {
    if (e.kind === 'new') return 'New bill';
    if (e.was) return e.stage === 'enacted' && e.res ? 'Adopted' : (STAGE[e.stage] || STAGE.introduced).say;
    if (e.hear) return `Hearing ${soon(e.hear.at)}`;
    return e.acts && e.acts.length ? clip(e.acts[0].a, 70) : e.text ? 'Text changed' : 'Updated';
  };
  function byDay(events) {
    let day = '';
    return events.flatMap(e => {
      const ago = days(e.on, DATA.date), head = e.on === day ? null : h('li', { class: 'day', text: ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : fmtDay(e.on, DATA.date) });
      day = e.on;
      const li = entry(DATA.byId.get(e.id), happened(e));
      if (e.text) li.append(h('p', { class: 'muted', text: e.text }));
      return head ? [head, li] : [li];
    });
  }

  const toList = () => $('#finder').scrollIntoView({ behavior: 'smooth' });
  function goTo(id) {
    history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
    openFromHash();
  }

  // ---------- the list

  const clip = (s, n) => (s.length > n ? s.slice(0, n - 3).replace(/\s+\S*$/, '') + '...' : s);
  const label = b => (b.stage === 'enacted' && b.res ? 'Adopted' : (STAGE[b.stage] || STAGE.introduced).label);
  function status(b) {
    const { say } = STAGE[b.stage] || STAGE.introduced, g = group(b), year = b.last ? b.last.d.slice(0, 4) : '';
    if (b.hear) return `Hearing ${soon(b.hear.at)}${at(b.hear)}`;
    if (b.stage === 'prefiled') return b.intro ? `Filed ${fmtDay(b.intro, DATA.date)} for the next session` : say;
    if (g === 'live') return b.last ? `${say}, last action ${fmtDay(b.last.d, DATA.date)}` : say;
    if (g === 'passed') return `${b.res ? 'Adopted' : say}${year ? ` in ${year}` : ''}`;
    return `${say}${b.yrs || year ? `, ${b.yrs || year}` : ''}`;
  }

  function list() {
    const all = Object.fromEntries(KINDS.map(([id]) => [id, visible(id)])), other = KINDS.find(([id]) => id !== F.kind)[0];
    const mine = all[F.kind], shown = mine.slice(0, F.shown), places = [...F.states].map(s => NAME[s]);
    $('#kinds').replaceChildren(...KINDS.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': F.kind === id ? 'true' : 'false', onclick: () => { F.kind = id; F.shown = PAGE; list(); } }, label, h('span', { class: 'count', text: num(all[id].length) }))));
    const where = [F.mine && 'you follow', places.length && `in ${listOf(places, 3)}`].filter(Boolean).join(' ');
    $('#showing').replaceChildren(...(narrowed() || where
      ? [where ? `Only bills ${where}${narrowed() && !(F.mine && !F.status && !F.effect && !F.topic && !F.q) ? ' that match' : ''}. ` : 'Only bills that match. ', h('button', { type: 'button', class: 'link', text: 'Show all', onclick: clearFilters })]
      : [`Since January 2025. Last updated ${fmtDay(DATA.date, DATA.date)}.`]));
    const none = all[other].length ? ['None here. ', h('button', { type: 'button', class: 'link', text: `See ${F.kind === 'core' ? `the ${plural(all[other].length, 'other bill')} that ${all[other].length === 1 ? 'affects' : 'affect'} nuclear` : `the ${plural(all[other].length, 'nuclear bill')}`}`, onclick: () => { F.kind = other; list(); } })]
      : [F.mine ? 'You aren’t following any bills yet. Press Follow beside a bill.' : 'No bills match. Try fewer filters.'];
    $('#bills').replaceChildren(...(shown.length ? shown.map(row) : [h('li', { class: 'empty' }, none)]));
    const more = $('#more'), left = mine.length - shown.length;
    more.hidden = left <= 0;
    more.textContent = `Show ${Math.min(PAGE, left)} more`;
    const one = F.states.size === 1 ? [...F.states][0] : '';
    $('#take').replaceChildren(...(mine.length ? [h('button', { type: 'button', class: 'link', text: 'Download this list', onclick: () => download(visible(F.kind)) }), h('a', { href: one ? `feeds/${one.toLowerCase()}.xml` : 'feed.xml', text: one ? `RSS feed for ${NAME[one]}` : 'RSS feed' })] : []));
  }

  function row(b) {
    const r = b.read || {}, isOpen = opened.has(b.id), name = `${NAME[b.st]} ${b.num}`;
    const fol = h('button', { type: 'button', class: 'btn follow', onclick: () => { follow.has(b.id) ? follow.delete(b.id) : follow.add(b.id); said = ''; save(); mark(); bar(); } });
    const mark = () => { const on = follow.has(b.id); fol.textContent = on ? 'Following' : 'Follow'; fol.setAttribute('aria-pressed', on ? 'true' : 'false'); fol.setAttribute('aria-label', `${on ? 'Following' : 'Follow'} ${name}`); };
    mark();
    const li = h('li', { class: `bill${isOpen ? ' open' : ''}`, id: b.id },
      h('p', { class: 'num', text: name }),
      h('button', { type: 'button', class: 'headline', 'aria-expanded': isOpen ? 'true' : 'false', text: r.h || b.title, onclick: () => { isOpen ? opened.delete(b.id) : opened.add(b.id); const next = row(b); li.replaceWith(next); $('.headline', next).focus({ preventScroll: true }); } }),
      h('p', { class: 'meta' }, effect(r.e), r.i === 3 ? h('span', { class: 'high', text: 'High stakes' }) : null, h('span', { class: b.hear ? 'hear' : '', text: status(b) })),
      fol, isOpen ? detail(b) : null);
    return li;
  }

  // An opened bill: what it does, what that means for a project, and where to read it. The rest is one more click away.
  function detail(b) {
    const r = b.read, own = (DATA.states || {})[b.st] || {}, s = [...(own.sessions || []), ...(own.past || [])].find(x => x.key === b.ses);
    const sp = b.sponsors || [], extra = (b.nsp || sp.length) - sp.length;
    const k = text => h('span', { class: 'muted', text });
    const others = (say, ids) => { const known = (ids || []).map(id => DATA.byId.get(id)).filter(Boolean); return known.length ? h('p', null, k(say), known.map((o, i) => [i ? ', ' : '', h('button', { type: 'button', class: 'link', text: `${NAME[o.st]} ${o.num}`, onclick: () => goTo(o.id) })])) : null; };
    const changed = (r && r.chs) || [], change = c => h('p', null, k(`What changed${c.on ? ` (${[c.v, fmtDay(c.on, '')].filter(Boolean).join(', ')})` : ''}: `), c.s);
    return h('div', { class: 'detail' },
      r && r.s ? h('p', { text: r.s }) : b.desc ? h('p', { text: b.desc }) : null,
      r && r.w ? h('p', null, k('For a nuclear project: '), r.w) : null,
      changed.length ? change(changed[0]) : null,
      b.hear ? h('p', null, k('Next hearing: '), [`${soon(b.hear.at)}${at(b.hear)}`, b.hear.what, b.hear.where].filter(Boolean).join(', '), b.hear.url ? [' (', h('a', { href: b.hear.url, rel: 'noopener', text: 'agenda' }), ')'] : null) : null,
      h('p', { class: 'acts' }, b.links.text ? h('a', { href: b.links.text, rel: 'noopener', text: 'Read the bill' }) : null, b.links.page ? h('a', { href: b.links.page, rel: 'noopener', text: 'Legislature’s page' }) : null, h('a', { href: `#${b.id}`, text: 'Link to this bill' })),
      h('details', { class: 'aside' }, h('summary', { text: 'More details' }),
        r && r.h ? h('p', null, k('Official title: '), b.title) : null,
        r && r.q ? h('blockquote', null, `“${r.q}”`, h('footer', { text: `From the bill’s text${b.ver ? `, ${b.ver}` : ''}` })) : null,
        ((r && r.o) || []).map(o => h('p', null, k('Offers: '), `${o.n}. ${o.pay}. `, k('For: '), `${o.who}. `, o.back ? [k('In return: '), `${o.back}. `] : null, o.by ? [k('Run by: '), `${o.by}.`] : null)),
        changed.slice(1).map(change),
        b.tier === 'indirect' ? h('p', { text: 'This isn’t a nuclear bill, but it would change conditions for nuclear power.' }) : null,
        b.topics.length ? h('p', null, k('Topics: '), b.topics.map(t => DATA.topicLabel[t]).join(', ')) : null,
        s ? h('p', null, k('Session: '), `${s.name}${s.start > DATA.date ? `, opens ${soon(s.start)}` : ''}`) : null,
        sp.length ? h('p', null, k(sp.length + extra === 1 ? 'Sponsor: ' : 'Sponsors: '), joinAnd(extra > 0 ? [...sp, `${extra} more`] : sp)) : null,
        b.committee ? h('p', null, k('Committee: '), b.committee) : null,
        others('Nearly the same bill in this legislature: ', b.twins), others('Different changes to the same law: ', b.kin), others('Shares wording with bills in other states: ', b.like),
        (b.acts || []).length ? h('ol', { class: 'history' }, b.acts.map(x => h('li', null, h('time', { datetime: x.d, text: fmtDay(x.d, '') }), h('span', { text: x.a })))) : null),
      h('p', { class: 'fine', text: r ? `Written by Claude on ${fmtDay(r.at, '')}${r.from === 'summary' ? ' from the official summary only' : ''}${r.c === 'low' ? ', and it wasn’t sure about this one' : ''}. It can misread a bill, so check the text.` : 'Claude hasn’t read this one yet. It will by tomorrow morning.' }));
  }

  function download(bills) {
    const cols = [['State', b => NAME[b.st]], ['Bill', b => b.num], ['About', b => (b.tier === 'core' ? 'Nuclear' : 'Affects nuclear')], ['What it does', b => b.read && b.read.h], ['Effect', b => b.read && EFFECT[b.read.e]],
      ['High stakes', b => (b.read && b.read.i === 3 ? 'Yes' : '')], ['Summary', b => b.read && b.read.s], ['For a nuclear project', b => b.read && b.read.w], ['Official title', b => b.title], ['Status', label], ['Introduced', b => b.intro],
      ['Last action date', b => b.last && b.last.d], ['Last action', b => b.last && b.last.a], ['Next hearing', b => b.hear && b.hear.at.slice(0, 16).replace('T', ' ')], ['Sponsors', b => (b.sponsors || []).join(', ')], ['Tracker', b => `https://leonmgarcia.com/nuclearbills/#${b.id}`], ['Legislature', b => b.links.page], ['Text', b => b.links.text]];
    const cell = v => { let s = String(v == null || v === false ? '' : v).replace(/\s+/g, ' ').trim(); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = '\ufeff' + [cols.map(c => c[0]), ...bills.map(b => cols.map(c => c[1](b)))].map(r => r.map(cell).join(',')).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: `nuclear-bills-${DATA.date}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // under "How this works": what was checked in each state, and when
  function coverage() {
    const body = $('#coverBody');
    if (body.childNodes.length || !DATA.states) return;
    const say = s => {
      if (s.is === 'off') return h('span', { class: 'bad', text: 'Not checked yet' });
      if (s.is === 'late') return h('span', { class: 'bad', text: `Hasn’t answered since ${fmtDay(s.last, DATA.date)}` });
      return s.opens ? `Opens ${soon(s.opens)}${s.is === 'soon' ? '' : ', taking early bills'}` : s.is === 'soon' ? 'Between sessions' : 'In session';
    };
    const cols = [['State'], ['Bills checked this session', 'n'], ['In finished sessions', 'n'], ['On this page', 'n'], ['Last checked'], ['Now']];
    body.append(h('div', { class: 'scroll' }, h('table', { class: 'plain' },
      h('thead', null, h('tr', null, cols.map(([text, c]) => h('th', { class: c, text })))),
      h('tbody', null, STATES.slice().sort((x, y) => (x[1] < y[1] ? -1 : 1)).map(([st, name]) => { const s = DATA.states[st] || {}; return h('tr', null, h('td', { text: name }), h('td', { class: 'n', text: num(s.bills || 0) }), h('td', { class: 'n', text: num((s.past || []).reduce((t, x) => t + x.bills, 0)) }), h('td', { class: 'n', text: num(s.tracked || 0) }), h('td', { text: s.last ? fmtDay(s.last, DATA.date) : '' }), h('td', null, say(s))); })))));
  }

  // ---------- following and email updates

  const dirty = () => !!(server && (!sameSet(follow, new Set(server.bills)) || !sameSet(watch, new Set(server.states)) || freq !== server.frequency));

  function bar() {
    const el = $('#bar');
    const n = [...follow].filter(id => DATA.byId.has(id)).length;
    const on = token && server && server.status === 'active', changed = on && dirty();
    el.hidden = !n && !on;
    if (el.hidden) { document.body.style.paddingBottom = ''; return; }
    $('#barText').textContent = said || (changed ? `You follow ${plural(n, 'bill')} now. Save to update your emails.`
      : on ? (server.bills.length || server.states.length ? `Emails are on for ${joinAnd([server.bills.length && plural(server.bills.length, 'bill'), server.states.length && `new bills in ${listOf(placeNames(server.states), 2)}`].filter(Boolean))}.` : 'You follow nothing, so no emails will come.')
        : `You follow ${plural(n, 'bill')}.`);
    const it = n === 1 ? 'it' : 'them';
    const only = $('#onlyMine');
    only.setAttribute('aria-pressed', F.mine ? 'true' : 'false');
    only.textContent = F.mine ? 'Show all bills' : `Show ${it}`;
    only.hidden = !n && !F.mine;
    $('#undo').hidden = !changed;
    const main = $('#alerts');
    main.hidden = !(mailOn || on);
    main.textContent = on ? (changed ? 'Save changes' : 'Email settings') : n === 1 ? 'Email me when it moves' : 'Email me when they move';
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
    if (!r.ok) { notice(r.error, true); return; }
    token = r.token; store.set('manage', token);
    adopt(r);
    const n = server.bills.length, places = server.states.length && listOf(placeNames(server.states), 3);
    notice(`You’re signed up. ${r.email} will hear when ${joinAnd([n && `${n === 1 ? 'the bill you follow' : `any of the ${n} bills you follow`} moves`, places && `a new nuclear bill turns up in ${places}`].filter(Boolean))}.`);
  }

  async function manageFromLink(t, unsubscribe) {
    const r = await post('/api/manage', { token: t });
    if (!r.ok) { notice(r.error, true); return; }
    token = t; store.set('manage', token);
    adopt(r);
    if (unsubscribe) { setTimeout(() => dialog('unsubscribe'), 0); return; }
    F.mine = server.bills.length > 0;
    notice(r.status === 'active'
      ? `These are the bills ${r.email} follows. Follow or unfollow bills, then press Save changes at the bottom.`
      : `Emails to ${r.email} are off. Follow the bills you want, then press Email me at the bottom.`);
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
    said = server.bills.length || server.states.length ? 'Saved.' : 'Saved. You follow nothing, so no emails will come.';
    setTimeout(() => { said = ''; bar(); }, 4000);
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
      return h('div', { class: 'row' }, h('span', { class: 'lbl', text: ids.length ? 'Also tell me about new nuclear bills and laws in' : 'Tell me about new nuclear bills and laws in' }), chips, pick);
    };
    form.onsubmit = null;
    let content;
    if (kind === 'signup') {
      const email = h('input', { class: 'field', type: 'email', id: 'email', autocomplete: 'email', required: true, placeholder: 'you@company.com' });
      const trap = h('input', { class: 'hp', type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
      const go = h('button', { type: 'submit', class: 'btn primary', text: 'Send me the link' });
      content = [
        ids.length ? h('p', { text: ids.length === 1 ? `You’ll hear when ${names[0]} moves.` : `You’ll hear when any of these moves: ${listOf(names, 5)}.` }) : null,
        statesRow(), ids.length ? null : h('p', { class: 'fine', text: 'To hear about a single bill, close this and press Follow beside it.' }),
        freqRow(),
        h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'email', text: 'Your email' }), email), trap,
        h('div', { class: 'acts' }, go), err,
        h('p', { class: 'fine', text: 'A confirmation link comes first, and nothing else is sent until you click it. Your address is used for these emails and nothing else, and each one has a link to stop them.' }),
      ];
      form.onsubmit = async e => {
        e.preventDefault();
        if (!ids.length && !watch.size) { err.textContent = 'Choose a state, or follow a bill first.'; return; }
        go.disabled = true; err.textContent = '';
        const r = await post('/api/subscribe', { email: email.value, bills: ids, states: [...watch], frequency: freq, website: trap.value });
        go.disabled = false;
        if (!r.ok) { err.textContent = r.error; return; }
        body.replaceChildren(
          h('p', { text: `A link is on its way to ${email.value.trim()}. Click it to start your emails. It works for 48 hours.` }),
          h('p', { class: 'fine', text: 'If it isn’t there in a few minutes, look in your spam folder.' }),
          h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn primary', text: 'Done', onclick: () => dlg.close() })),
        );
      };
      setTimeout(() => (ids.length || watch.size ? email : $('select', body)).focus(), 30);
    } else if (kind === 'settings') {
      const go = h('button', { type: 'submit', class: 'btn primary', text: 'Save' });
      content = [
        h('p', { text: `Emails go to ${server.email}. ${ids.length ? `You follow ${plural(ids.length, 'bill')}: ${listOf(names, 5)}.` : 'You follow no single bills.'}` }),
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
        notice(`Done. No more emails will go to ${email}. This browser still remembers the bills you follow.`);
        dlg.close();
        render();
      };
    }
    $('#dlg-h').textContent = kind === 'unsubscribe' ? 'Stop the emails' : 'Email updates';
    body.replaceChildren(...content.filter(Boolean));
    if (!dlg.open) dlg.showModal();
  }

  // ---------- the menus, and the address bar

  function menu(id, options) { $(`#${id}`).replaceChildren(...options.map(([v, text]) => h('option', { value: v, text }))); }
  function setMenus() {
    for (const id of Object.keys(MENUS)) $(`#${id}`).value = F[id];
    $('#state').value = F.states.size === 1 ? [...F.states][0] : '';
    if (EXTRA.some(id => F[id])) moreFilters(true);
  }
  function moreFilters(open) {
    $('#extra').hidden = !open;
    $('#morefilters').setAttribute('aria-expanded', open ? 'true' : 'false');
    $('#morefilters').textContent = open ? 'Fewer filters' : 'More filters';
  }

  function bindControls() {
    const q = $('#q');
    let t;
    q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { F.q = q.value.trim(); refilter(); }, 120); });
    for (const [id, options] of Object.entries(MENUS)) { menu(id, options); $(`#${id}`).addEventListener('change', e => { F[id] = e.target.value; refilter(); }); }
    menu('state', [['', 'All states'], ...STATES.map(s => [s[0], s[1]]).sort((a, b) => (a[1] < b[1] ? -1 : 1))]);
    $('#state').addEventListener('change', e => { F.states = new Set(e.target.value ? [e.target.value] : []); P.n = PANEL; writeHash(); refilter(); });
    $('#morefilters').addEventListener('click', () => {
      const open = $('#extra').hidden, used = EXTRA.some(id => F[id]);
      moreFilters(open);
      if (!open && used) { for (const id of EXTRA) F[id] = ''; setMenus(); refilter(); }      // nothing hidden is left on
    });
    $('#more').addEventListener('click', () => { const from = F.shown; F.shown += PAGE; list(); const next = $('#bills').children[from]; if (next) $('.headline', next).focus({ preventScroll: true }); });
    $('#onlyMine').addEventListener('click', () => { F.mine = !F.mine; if (F.mine && !visible(F.kind).length) F.kind = KINDS.find(([id]) => id !== F.kind)[0]; refilter(); if (F.mine) toList(); });
    $('#undo').addEventListener('click', () => { adopt(server); render(); });
    $('#signup').addEventListener('click', () => dialog(token && server && server.status === 'active' ? 'settings' : 'signup'));
    $('#alerts').addEventListener('click', () => {
      if (!(token && server && server.status === 'active')) dialog('signup');
      else if (dirty()) saveAlerts().then(r => { if (!r.ok) { said = r.error; bar(); } });
      else dialog('settings');
    });
    $('#dlgX').addEventListener('click', () => $('#dlg').close());
    $('#dlg').addEventListener('close', () => render());
    window.addEventListener('hashchange', () => { readHash(); render(); openFromHash(); });
  }

  function clearFilters() {
    Object.assign(F, { states: new Set(), status: '', effect: '', topic: '', sort: '', q: '', mine: false, shown: PAGE });
    $('#q').value = '';
    setMenus(); writeHash(); render();
  }

  function readHash() {
    const m = location.hash.slice(1).toUpperCase();
    if (/^[A-Z]{2}(,[A-Z]{2})*$/.test(m)) F.states = new Set(m.split(',').filter(s => NAME[s]));
    setMenus();
  }

  function writeHash() {
    const want = F.states.size ? '#' + [...F.states].join(',') : '';
    if (location.hash !== want) history.replaceState(null, '', location.pathname + location.search + want);
    setMenus();
  }

  function openFromHash() {
    const id = location.hash.slice(1).toLowerCase();
    if (!DATA || !/^[a-z]{2}-\d{4}/.test(id)) return;
    const b = DATA.byId.get(id) || DATA.byId.get(DATA.renamed.get(id));
    if (!b) { notice('That bill isn’t on the tracker now. Its session may have ended, or a closer reading ruled it out.', true); return; }
    if (!passes(b)) { const keepHash = location.hash; clearFilters(); history.replaceState(null, '', location.pathname + location.search + keepHash); }
    F.kind = b.tier;
    const i = visible(F.kind).indexOf(b);
    if (i >= F.shown) F.shown = i + 1;
    opened.add(b.id);
    list();
    const el = document.getElementById(b.id);
    if (el) el.scrollIntoView({ block: 'start' });
  }
})();
