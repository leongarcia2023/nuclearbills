// What the state-by-state page shows of each state: the same three answers for all of them, what the state offers, how
// many of its nuclear bills became law, and what its regulators and governor have decided.
//
//   data/answers.json     can you build, who can pay early costs, does nuclear count as clean (notes.mjs checks changes)
//   data/decisions.json   commission orders and governors' orders, which never pass through a legislature
//   data/programs.json    older programs, and whether each one is taking applications, checked once a month
import { CODES, STATES } from './states.mjs';
import { alike } from './notes.mjs';

const isLaw = b => b.stage === 'enacted' && !b.res;

// Bills about nuclear power in the sessions that are over, companions counted once: how many there were and how many
// became law, all of them and by what they would do. Bills that only affect nuclear are on the page because they
// matter, so a rate for those would mean nothing. The ones that became law are counted.
export function record(bills) {
  const byId = new Map(bills.map(b => [b.id, b])), out = {};
  for (const st of CODES) {
    const mine = bills.filter(b => b.st === st && b.tier && !b.res), seen = new Set(), groups = [];
    for (const b of mine) {
      if (seen.has(b.id)) continue;
      const g = [], go = x => { if (!x || x.st !== st || x.res || seen.has(x.id)) return; seen.add(x.id); g.push(x); for (const t of x.twins || []) go(byId.get(t)); };
      go(b);
      const law = g.find(isLaw), lead = law || g.find(x => x.read) || g[0];
      groups.push({ core: g.some(x => x.tier === 'core'), old: g.some(x => x.old), law: law?.id, e: lead.read?.e || '' });
    }
    const core = groups.filter(g => g.core), done = core.filter(g => g.old), live = core.filter(g => !g.old), other = groups.filter(g => !g.core && g.law);
    const of = (list, e) => { const x = e ? list.filter(g => g.e === e) : list; return [x.filter(g => g.law).length, x.length]; };
    const by = list => Object.fromEntries(['helps', 'hurts', 'mixed'].map(e => [e, list.filter(g => g.law && g.e === e).map(g => g.law)]));
    out[st] = { all: of(done), helps: of(done, 'helps'), hurts: of(done, 'hurts'), now: of(live), laws: by(groups), other: by(other) };
  }
  return out;
}

// What each state offers, from the laws Claude has read whole, with what the last monthly check found. Two companion
// bills that both became law, or a program one law made and the next one paid for, are one offer. Companions are the
// same law read twice, so what the second one offers under another name is still the same offer.
export function offers(bills, programs = []) {
  const out = Object.fromEntries(CODES.map(c => [c, []]));
  const open = p => (p.is ? { is: p.is, on: p.on, ...(p.until ? { until: p.until } : {}), ...(p.note ? { note: p.note } : {}), url: p.url, ...(p.src ? { src: p.src } : {}) } : null);
  const checked = (id, o) => { const c = programs.filter(p => p.bill === id && alike(p.n, o.n) >= 0.6).pop(); return c ? open(c) : null; };
  for (const b of bills.filter(isLaw).sort((x, y) => (y.last?.d || '').localeCompare(x.last?.d || ''))) {
    const kind = o => out[b.st].filter(x => x.k === o.k), twin = x => x.bills.some(id => (b.twins || []).includes(id)) && !x.bills.includes(b.id);
    for (const o of b.read?.o || []) {
      const same = kind(o).find(x => alike(x.n, o.n) >= 0.75) || kind(o).find(twin);
      if (same) { if (!same.bills.includes(b.id)) same.bills.push(b.id); continue; }
      const c = checked(b.id, o);
      out[b.st].push({ ...o, bills: [b.id], ...(c ? { open: c } : {}) });
    }
  }
  // programs that older laws set up, typed in or found by the monthly check
  for (const p of programs) {
    if (p.bill || !out[p.st] || out[p.st].some(x => x.k === p.k && alike(x.n, p.n) >= 0.75)) continue;
    out[p.st].push({ k: p.k, n: p.n, who: p.who, pay: p.pay, ...(p.back ? { back: p.back } : {}), by: p.by, ...(p.law ? { law: p.law } : {}), url: p.lawUrl || p.url, src: p.src || 'Agency page', ...(p.is ? { open: open(p) } : {}) });
  }
  const rank = ['grant', 'loan', 'tax', 'recovery', 'power', 'training'];
  for (const c of CODES) out[c].sort((x, y) => rank.indexOf(x.k) - rank.indexOf(y.k));
  return out;
}

export function profiles({ bills, readings = {}, answers = {}, decisions = [], programs = [], today }) {
  const rec = record(bills), off = offers(bills, programs), states = {}, used = new Set();
  for (const st of CODES) {
    const a = answers[st] || {}, offers = off[st].filter(o => !o.end || o.end >= today);
    const laws = bills.filter(b => b.st === st && b.tier && isLaw(b)), unread = laws.filter(b => !readings[b.id]?.o).length;      // not yet read for what they offer
    states[st] = { name: STATES[st], laws: laws.length, ...(unread ? { unread } : {}), build: a.build || null, early: a.early || null, clean: a.clean || null, offers, record: rec[st], decisions: decisions.filter(d => d.st === st).sort((x, y) => (x.d < y.d ? 1 : -1)) };
    for (const id of [...offers.flatMap(o => o.bills || []), ...Object.values(rec[st].laws).flat()]) used.add(id);
  }
  // what the page calls the laws it links to
  const names = Object.fromEntries(bills.filter(b => used.has(b.id)).map(b => [b.id, { num: b.num, yr: (b.last?.d || b.ses).slice(0, 4) }]));
  return { states, bills: names };
}
