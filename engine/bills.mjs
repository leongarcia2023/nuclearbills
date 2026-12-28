// Open States' scraped bills turned into the tracker's records, and two days' records into what changed.
import { tidy, day, daysBetween, fmtNumber, billId } from './util.mjs';
import { isResolution, topicsOf } from './rules.mjs';
import { newestVersion } from './texts.mjs';

export const STAGES = ['prefiled', 'introduced', 'passed_one', 'passed_both', 'enacted', 'vetoed', 'failed', 'died'];

// ---- sessions

// A session goes by the year most of it happens in: Texas's 90th (January 2027) is 2027, and so is Maine's 133rd,
// which convenes for a day in December 2026. Special sessions get the year and a number: 2026s2.
export function sessionKey(s) {
  const start = day(s.start_date), special = isSpecial(s);
  let y = start ? Number(start.slice(0, 4)) : Number((String(s.identifier).match(/20\d\d/) || [])[0]) || 0;
  if (start && Number(start.slice(5, 7)) >= 11 && !special) y += 1;
  return special ? `${y}s${specialNumber(String(s.identifier))}` : String(y);
}
// Every state numbers its specials its own way: 2025S1, 20262E, 892 (the 89th's second), 2026D (Florida's fourth).
function specialNumber(id) {
  const m = /^20\d\d(\d)[A-Z]$/i.exec(id) || /^\d\d(\d)$/.exec(id) || /(?:S|SS|E|spcl|special)[a-z_ ]*?(\d+|[IVX]+)$/i.exec(id);
  if (m) return /^\d+$/.test(m[1]) ? Number(m[1]) : { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 }[m[1].toUpperCase()] || 1;
  const letter = /^20\d\d([A-Z])$/i.exec(id);
  return letter ? letter[1].toUpperCase().charCodeAt(0) - 64 : 1;
}
export const isSpecial = s => s.classification === 'special' || /special|extra(ordinary)?|\d[SE]\d|S\d$|_ss$/i.test(`${s.name || ''} ${s.identifier || ''}`);

// Which of a state's sessions to scrape today: any that is under way, ended in the last month and a half (governors
// still sign), or starts within five months (many states take bills early).
export function currentSessions(list, today) {
  return (list || []).filter(s => {
    const a = day(s.start_date), b = day(s.end_date);
    if (!a) return Boolean(s.active);
    const end = b && b >= a ? b : `${Number(a.slice(0, 4)) + 1}-12-31`;
    if (daysBetween(today, a) > 150) return false;
    return daysBetween(end, today) <= 45;
  }).map(toSession);
}
export const toSession = s => ({ ident: s.identifier, key: sessionKey(s), name: tidy(s.name || s.identifier), start: day(s.start_date), end: day(s.end_date), special: isSpecial(s) });

// ---- one bill

const chamberOf = org => (/lower/.test(org || '') ? 'H' : /upper/.test(org || '') ? 'S' : /executive|governor/i.test(org || '') ? 'G' : '');
const LAW = /\b(signed (into law )?by (the )?governor|governor (has )?signed|became law|becomes law|becoming law|chaptered|chapter (no\.? ?)?\d+|public (act|law|chapter)\b|approved by (the )?governor|act (no\.? ?)?\d+\b|session law|effective date)/i;
const NOT_LAW = /\b(sent to|transmitted|presented|deliver|to governor|by governor by|deadline|held|recommend|pending|veto|proposed|refer|if approved)\b/i;

export function stageOf(actions, { session, today, resolution, unicameral }) {
  let stage = 'introduced';
  const passed = new Set();
  let filedOnly = true, dead = null;
  for (const a of actions) {
    const c = new Set(a.k);
    if (a.k.length && !a.k.every(x => x === 'filing')) filedOnly = false;
    if (c.has('passage')) { passed.add(a.c || 'L'); dead = null; }
    if (c.has('became-law') || c.has('executive-signature') || (LAW.test(a.a) && !NOT_LAW.test(a.a) && passed.size)) { stage = 'enacted'; dead = null; }
    if (c.has('executive-veto')) { stage = 'vetoed'; }
    if (c.has('veto-override-passage') && stage === 'vetoed') stage = 'override';
    if (c.has('failure') || c.has('withdrawal')) dead = 'failed';
    else if (a.k.length && !c.has('committee-failure')) dead = null;
  }
  if (stage === 'override') stage = actions.filter(a => a.k.includes('veto-override-passage')).length >= (unicameral ? 1 : 2) ? 'enacted' : 'vetoed';
  if (stage === 'enacted' || stage === 'vetoed') return stage;
  if (dead) return dead;
  const both = passed.has('L') || unicameral ? passed.size >= 1 : passed.has('H') && passed.has('S');
  if (resolution && passed.size && (both || !passed.has('H') !== !passed.has('S'))) return both ? 'enacted' : 'passed_one';
  if (both) return 'passed_both';
  if (session.end && daysBetween(session.end, today) > 0) return 'died';
  if (passed.size) return 'passed_one';
  const carried = actions.length && session.start && daysBetween(actions[0].d, session.start) > 300;      // held over from last year
  if (session.start && today < session.start && !carried && (filedOnly || !actions.length || actions.every(a => a.d < session.start))) return 'prefiled';
  return stage;
}

const jurisdictionless = s => tidy(s).replace(/^~?\{.*\}$/, '');

export function fromScrape(b, { st, session, today }) {
  const num = fmtNumber(b.identifier);
  const title = tidy(b.title);
  const abs = tidy((b.abstracts || []).map(a => a.abstract || '').sort((x, y) => y.length - x.length)[0] || '');
  const desc = abs && abs.toLowerCase() !== title.toLowerCase() ? (abs.length > 1200 ? abs.slice(0, 1200).replace(/\s+\S*$/, '') + ' ...' : abs) : '';
  const resolution = isResolution(b.classification, b.identifier);
  const actions = (b.actions || []).map((a, i) => ({ d: day(a.date), a: tidy(a.description), c: chamberOf(a.organization_id), k: a.classification || [], i }))
    .filter(a => a.d && a.a && a.d <= today)      // Oklahoma lists a prefiled bill's first reading ahead, on the day the session opens
    .sort((x, y) => (x.d === y.d ? x.i - y.i : x.d < y.d ? -1 : 1));
  const stage = stageOf(actions, { session, today, resolution, unicameral: st === 'NE' || st === 'DC' });
  const committee = [...actions].reverse().map(a => {
    if (!a.k.includes('referral-committee')) return '';
    const m = /\b(?:referred to|to|assigned to)(?: the)?(?: committee on| committee for)? (.{3,80}?)(?: committee)?(?:[.;,(]|$)/i.exec(a.a);
    return m ? tidy(m[1]) : '';
  }).find(Boolean) || '';
  const sponsors = (b.sponsorships || []).slice().sort((x, y) => Number(Boolean(y.primary)) - Number(Boolean(x.primary))).map(s => jurisdictionless(s.name)).filter(Boolean);
  const v = newestVersion(b, { htmlFirst: st === 'TX' });
  // Some legislatures list a new bill before they list anything happening to it. Its text still has a date.
  const written = (b.versions || []).map(x => day(x.date)).filter(d => d && d <= today).sort()[0] || '';
  const intro = actions[0]?.d || written;
  const last = actions[actions.length - 1] || (intro && { d: intro, a: 'Filed' });
  // Montana numbers a draft (LC 123) and gives it a new number when it is filed (HB 45), naming the draft it replaces.
  const drafts = (b.related_bills || []).filter(x => x.relation_type === 'replaces' && x.identifier && x.legislative_session === b.legislative_session).map(x => billId(st, session.key, x.identifier));
  const page = ((b.sources || []).map(s => s.url).filter(u => /^https?:/.test(u || '') && !/\/api|api\.|\.csv|\.xml|\.json|ftp|leg-databases/i.test(u)))[0] || (b.sources || []).map(s => s.url).find(u => /^https?:/.test(u || '')) || '';
  return {
    id: billId(st, session.key, b.identifier), st, ses: session.key, num, title, ...(desc ? { desc } : {}),
    res: resolution || undefined, intro, last: last ? { d: last.d, a: last.a } : null, stage,
    acts: actions.slice(-14).reverse().map(({ d, a, c }) => (c ? { d, a, c } : { d, a })),
    sponsors: sponsors.slice(0, 5), nsp: sponsors.length || undefined, committee: committee || undefined,
    links: { page, ...(v ? { text: v.url } : {}) }, ver: v ? { n: v.note, d: v.date } : undefined, _v: v, _abs: abs.toLowerCase() !== title.toLowerCase() ? (b.abstracts || []).map(a => String(a.abstract || '')).sort((x, y) => y.length - x.length)[0] || '' : '',
    topics: topicsOf({ title, desc, resolution }), ...(drafts.length ? { drafts } : {}),
  };
}

// Wyoming lists a committee's draft (27LSO-0181) and keeps listing it after it is filed as a bill (SF 11). Once the
// bill is there the draft goes, and the bill remembers its number, so nobody following the draft loses it.
const isDraft = r => /^\d\dLSO-?\d+$/i.test(r.num.replace(/\s/g, ''));
export function settleDrafts(records) {
  const key = r => `${r.ses}|${r.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
  const filed = new Map(records.filter(r => !isDraft(r)).map(r => [key(r), r]));
  return records.filter(r => {
    const bill = isDraft(r) && filed.get(key(r));
    if (bill) (bill.drafts ||= []).push(r.id);
    return !bill;
  });
}

// ---- what changed

const key = h => `${h.d}|${h.a}`;

// The events between two snapshots: bills that are new, moved, got a new text, or were given a hearing. A bill that is
// only new to the tracker (an old one the rules or a reading just caught) isn't announced as new unless it was
// introduced in the last three weeks.
export function diff(prev, next, today) {
  if (!prev?.length) return [];
  const before = new Map(prev.map(b => [b.id, b]));
  const out = [];
  for (const b of next) {
    const p = before.get(b.id);
    if (!p) {
      // LegiScan's list doesn't say when a bill was introduced. Its last action does for one that hasn't moved, and one
      // that has moved, or died, isn't new.
      const born = b.intro || b.acts?.at(-1)?.d || b.last?.d || b.seen || '';
      if (!b.intro && (b.first || !['prefiled', 'introduced'].includes(b.stage))) continue;
      if (!born || daysBetween(born, today) <= 21) out.push(event(b, 'new', { acts: (b.acts || []).slice(0, 2) }));
      continue;
    }
    const seen = new Set((p.acts || []).map(key));
    const since = p.last?.d || '', words = p.acts?.[0]?.ls || (p.ls && (!b.ls || !p.intro));      // the same action, once from LegiScan's list and once in other words
    const acts = (b.acts || []).filter(h => !seen.has(key(h)) && (words ? h.d > since : h.d >= since));
    const extra = {};
    if (p.stage !== b.stage && p.stage !== 'died') extra.was = p.stage;      // out of "died" is a correction, not news
    if (b.ver && p.ver && (b.ver.n !== p.ver.n || b.ver.d !== p.ver.d) && b.links.text !== p.links?.text) extra.text = b.ver.n || 'New version';
    if (b.hear && (!p.hear || p.hear.at !== b.hear.at)) extra.hear = b.hear;
    if (acts.length || Object.keys(extra).length) out.push(event(b, 'update', { acts: acts.slice(0, 8), ...extra }));
  }
  return out;
}

export function event(b, kind, more) {
  return {
    id: b.id, kind, st: b.st, num: b.num, title: b.title, stage: b.stage, tier: b.tier, ...(b.res ? { res: true } : {}), ...(b.drafts ? { drafts: b.drafts } : {}),
    ...(b.read?.h ? { h: b.read.h } : {}), ...(b.read?.e ? { e: b.read.e } : {}), ...(b.read?.i ? { i: b.read.i } : {}), ...more, page: b.links?.page || '',
  };
}

export function sortBills(bills) {
  return bills.sort((a, b) => {
    const x = a.last?.d || a.intro || a.seen || '', y = b.last?.d || b.intro || b.seen || '';
    if (x !== y) return x < y ? 1 : -1;
    return a.st === b.st ? a.num.localeCompare(b.num, 'en', { numeric: true }) : a.st < b.st ? -1 : 1;
  });
}
