// The alerts. A Cloudflare Worker with one D1 database: who signed up, which bills and states they follow, and what
// has happened to those bills lately. The bills themselves are plain files on the site and never pass through here.
//
//   POST /api/subscribe        { email, bills, states, frequency }   sends the confirmation link
//   POST /api/confirm          { token }                             starts the alerts
//   POST /api/manage           { token, action: get | update | unsubscribe, bills, states, frequency }
//   POST /api/unsubscribe?t=   one-click unsubscribe (RFC 8058), for mail apps
//   GET  /api/health           whether email is set up
//   POST /internal/publish     { date, events, index }               the nightly run, after it publishes
//   POST /internal/digest      { date, cursor }                      sends the morning emails, a batch at a time
//
// There is nothing to configure by hand but the Resend key. The tables and the signing secret make themselves the
// first time the Worker runs, and the nightly run proves who it is with GitHub's own signed token.
import { confirmEmail, digestEmail, merge } from './email.js';
import { fromActions } from './oidc.js';
import { SCHEMA } from './schema.js';

export const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};
const EVERYWHERE = 'US';   // the watch that covers every state

const enc = new TextEncoder();
const iso = () => new Date().toISOString();
const BATCH = 50;
const BILL_ID = /^[a-z]{2}-\d{4}(s\d+)?-[a-z0-9]{1,20}$/;

export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (e) {
      console.error(e && e.stack || e);
      return json({ error: 'Something went wrong on the server. Try again in a minute.' }, 500, cors(request, env));
    }
  },
};

const ready = new WeakMap();
function setUp(env) {
  if (!ready.has(env.DB)) {
    ready.set(env.DB, (async () => {
      await env.DB.batch(SCHEMA.map(q => env.DB.prepare(q)));
      const b = new Uint8Array(32); crypto.getRandomValues(b);
      await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('secret', ?)").bind(b64url(b)).run();
      return (await env.DB.prepare("SELECT v FROM meta WHERE k = 'secret'").first()).v;
    })().catch(e => { ready.delete(env.DB); throw e; }));
  }
  return ready.get(env.DB);
}

const canSend = env => env.EMAIL_MODE === 'log' || Boolean(env.RESEND_API_KEY);

async function handle(request, env) {
  const url = new URL(request.url);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = request.method;
  if (m === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors(request, env), 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
  }
  if (p === '/' && m === 'GET') return Response.redirect(env.SITE_URL, 302);
  const ctx = { env, secret: await setUp(env) };
  if (p === '/api/health' && m === 'GET') {
    const last = await env.DB.prepare("SELECT v FROM meta WHERE k = 'published'").first();
    return json({ ok: true, email: canSend(env), published: last?.v || null }, 200, { 'access-control-allow-origin': '*' });
  }
  if (p === '/api/subscribe' && m === 'POST') return subscribe(request, ctx);
  if (p === '/api/confirm' && m === 'POST') return confirm(request, ctx);
  if (p === '/api/manage' && m === 'POST') return manage(request, ctx);
  if (p === '/api/unsubscribe') return oneClick(request, ctx, url);
  if (p.startsWith('/internal/') && m === 'POST') {
    if (!(await authorized(request, env))) return json({ error: 'unauthorized' }, 401);
    if (p === '/internal/publish') return json(await publish(env, await readJson(request, 8e6)));
    if (p === '/internal/digest') return json(await digest(ctx, await readJson(request, 1000), url.origin));
  }
  return json({ error: 'Not found.' }, 404);
}

// ---- sign-up

async function subscribe(request, ctx) {
  const { env } = ctx;
  const h = cors(request, env);
  if (!h['access-control-allow-origin']) return json({ error: 'Sign up on leonmgarcia.com/nuclearbills.' }, 403);
  const body = await readJson(request, 30000);
  if (!body) return json({ error: 'That request could not be read.' }, 400, h);
  if (body.website) return json({ ok: true }, 200, h);   // the hidden field: only a bot fills it in
  if (!canSend(env)) return json({ error: 'Email alerts are not switched on yet. Your picks are saved in this browser.' }, 503, h);
  const email = normEmail(body.email);
  if (!email) return json({ error: 'That email address does not look right.' }, 400, h);
  const index = await getIndex(env);
  const bills = cleanBills(body.bills, index);
  const states = cleanStates(body.states);
  const frequency = body.frequency === 'weekly' ? 'weekly' : 'daily';
  if (!bills.length && !states.length) return json({ error: 'Pick at least one bill or one state.' }, 400, h);
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  if (!(await allow(env, 'ip:' + await keyHash(ctx, ip), 10, 3600))) return json({ error: 'Too many sign-ups from this connection. Try again in an hour.' }, 429, h);
  if (!(await allow(env, 'em:' + await keyHash(ctx, email), 3, 86400))) return json({ error: 'Three links already went to that address today. Look in your inbox and your spam folder.' }, 429, h);
  if (!(await allow(env, 'all', Number(env.DAILY_SIGNUP_CAP || 80), 86400))) return json({ error: 'Sign-ups are paused for the rest of the day. Try again tomorrow.' }, 429, h);

  const token = randomToken();
  const now = Date.now();
  await env.DB.prepare('INSERT INTO pending (token_hash, email, payload, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha(token), email, JSON.stringify({ bills, states, frequency }), new Date(now).toISOString(), new Date(now + 48 * 3600e3).toISOString()).run();
  const msg = confirmEmail({ link: `${env.SITE_URL}?confirm=${token}`, items: bills.map(id => index[id]).filter(Boolean), states: stateNames(states), everywhere: states.includes(EVERYWHERE), frequency });
  try { await send(env, [{ to: email, ...msg }]); }
  catch (e) { console.error(e.message); return json({ error: "The confirmation email couldn't be sent. Try again in a few minutes." }, 502, h); }
  return json({ ok: true }, 200, h);
}

async function confirm(request, ctx) {
  const { env } = ctx;
  const h = cors(request, env);
  const body = await readJson(request, 2000);
  const token = String(body?.token || '');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return json({ error: 'That link is not valid.' }, 400, h);
  const tokenHash = await sha(token);
  const row = await env.DB.prepare('SELECT * FROM pending WHERE token_hash = ?').bind(tokenHash).first();
  if (!row) return json({ error: 'That link was already used, or it has expired.' }, 410, h);
  if (Date.parse(row.expires_at) < Date.now()) {
    await env.DB.prepare('DELETE FROM pending WHERE token_hash = ?').bind(tokenHash).run();
    return json({ error: 'That link has expired. Pick your bills again to get a new one.' }, 410, h);
  }
  const { bills = [], states = [], frequency = 'daily' } = JSON.parse(row.payload);
  const now = iso();
  let sub = await env.DB.prepare('SELECT * FROM subscribers WHERE email = ?').bind(row.email).first();
  if (!sub) {
    await env.DB.prepare("INSERT INTO subscribers (email, status, frequency, last_event, created_at, confirmed_at, updated_at) VALUES (?, 'active', ?, (SELECT COALESCE(MAX(id), 0) FROM events), ?, ?, ?)").bind(row.email, frequency, now, now, now).run();
    sub = await env.DB.prepare('SELECT * FROM subscribers WHERE email = ?').bind(row.email).first();
  } else {
    await env.DB.prepare("UPDATE subscribers SET status = 'active', frequency = ?, confirmed_at = COALESCE(confirmed_at, ?), last_event = CASE WHEN status = 'active' THEN last_event ELSE (SELECT COALESCE(MAX(id), 0) FROM events) END, unsubscribed_at = NULL, updated_at = ? WHERE id = ?").bind(frequency, now, now, sub.id).run();
  }
  await env.DB.batch([
    ...bills.map(b => env.DB.prepare('INSERT OR IGNORE INTO follows (subscriber_id, bill_id) VALUES (?, ?)').bind(sub.id, b)),
    ...states.map(s => env.DB.prepare('INSERT OR IGNORE INTO watches (subscriber_id, state) VALUES (?, ?)').bind(sub.id, s)),
    env.DB.prepare('DELETE FROM pending WHERE token_hash = ?').bind(tokenHash),
  ]);
  return json({ ok: true, token: await manageToken(ctx, sub), email: mask(sub.email), ...(await selection(env, sub.id)) }, 200, h);
}

async function manage(request, ctx) {
  const { env } = ctx;
  const h = cors(request, env);
  const body = await readJson(request, 30000);
  const sub = await fromToken(ctx, body?.token);
  if (!sub) return json({ error: 'That link no longer works. Pick your bills again to get a new one.' }, 403, h);
  const action = body.action || 'get';
  if (action === 'update') {
    const bills = cleanBills(body.bills, await getIndex(env));
    const states = cleanStates(body.states);
    const frequency = body.frequency === 'weekly' ? 'weekly' : 'daily';
    const active = bills.length || states.length;
    const now = iso();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM follows WHERE subscriber_id = ?').bind(sub.id),
      env.DB.prepare('DELETE FROM watches WHERE subscriber_id = ?').bind(sub.id),
      ...bills.map(b => env.DB.prepare('INSERT INTO follows (subscriber_id, bill_id) VALUES (?, ?)').bind(sub.id, b)),
      ...states.map(s => env.DB.prepare('INSERT INTO watches (subscriber_id, state) VALUES (?, ?)').bind(sub.id, s)),
      env.DB.prepare("UPDATE subscribers SET frequency = ?, last_event = CASE WHEN status = 'active' THEN last_event ELSE (SELECT COALESCE(MAX(id), 0) FROM events) END, status = ?, unsubscribed_at = ?, updated_at = ? WHERE id = ?")
        .bind(frequency, active ? 'active' : 'unsubscribed', active ? null : now, now, sub.id),
    ]);
  } else if (action === 'unsubscribe') {
    await unsubscribe(env, sub);
  } else if (action !== 'get') {
    return json({ error: 'Unknown action.' }, 400, h);
  }
  return json({ ok: true, email: mask(sub.email), ...(await selection(env, sub.id)) }, 200, h);
}

async function oneClick(request, ctx, url) {
  const token = url.searchParams.get('t') || '';
  if (request.method === 'POST') {
    const sub = await fromToken(ctx, token);
    if (sub) await unsubscribe(ctx.env, sub);
    return new Response(sub ? 'Unsubscribed.' : 'Not found.', { status: sub ? 200 : 404, headers: { 'content-type': 'text/plain' } });
  }
  return Response.redirect(`${ctx.env.SITE_URL}?manage=${encodeURIComponent(token)}&unsubscribe=1`, 302);
}

async function unsubscribe(env, sub) {
  const now = iso();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM follows WHERE subscriber_id = ?').bind(sub.id),
    env.DB.prepare('DELETE FROM watches WHERE subscriber_id = ?').bind(sub.id),
    env.DB.prepare("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE id = ?").bind(now, now, sub.id),
  ]);
}

async function selection(env, id) {
  const sub = await env.DB.prepare('SELECT status, frequency FROM subscribers WHERE id = ?').bind(id).first();
  const bills = (await env.DB.prepare('SELECT bill_id FROM follows WHERE subscriber_id = ? ORDER BY bill_id').bind(id).all()).results.map(r => r.bill_id);
  const states = (await env.DB.prepare('SELECT state FROM watches WHERE subscriber_id = ? ORDER BY state').bind(id).all()).results.map(r => r.state);
  return { status: sub?.status, frequency: sub?.frequency, bills, states };
}

// ---- the nightly run

async function publish(env, body) {
  const date = body?.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { error: 'bad date' };
  const events = (Array.isArray(body.events) ? body.events : []).filter(e => BILL_ID.test(e?.id || '') && STATES[e.st] && (e.kind === 'new' || e.kind === 'update'));
  // The same bill can turn up in two runs on one day. The later one replaces the earlier only if nobody was sent it yet.
  const up = env.DB.prepare(`INSERT INTO events (date, bill_id, state, kind, data) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (date, bill_id, kind) DO UPDATE SET data = excluded.data WHERE events.data IS NOT excluded.data AND events.id > (SELECT COALESCE(MAX(last_event), 0) FROM subscribers)`);
  for (let i = 0; i < events.length; i += 50) await env.DB.batch(events.slice(i, i + 50).map(e => up.bind(e.on || date, e.id, e.st, e.kind, JSON.stringify(e))));
  // The run sends whole days. What a day no longer lists was a mistake since corrected, so it goes, unless someone has
  // already been sent it.
  if (events.length) {
    const listed = new Set(events.map(e => `${e.on || date}|${e.id}|${e.kind}`)), days = new Set(events.map(e => e.on || date));
    const unsent = (await env.DB.prepare('SELECT id, date, bill_id, kind FROM events WHERE date >= ? AND id > (SELECT COALESCE(MAX(last_event), 0) FROM subscribers)').bind(addDays(date, -3)).all()).results;
    const gone = unsent.filter(r => days.has(r.date) && !listed.has(`${r.date}|${r.bill_id}|${r.kind}`));
    for (let i = 0; i < gone.length; i += 50) await env.DB.batch(gone.slice(i, i + 50).map(r => env.DB.prepare('DELETE FROM events WHERE id = ?').bind(r.id)));
  }
  const now = iso();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM events WHERE date < ?').bind(addDays(date, -30)),
    env.DB.prepare('DELETE FROM digests WHERE date < ?').bind(addDays(date, -60)),
    env.DB.prepare('DELETE FROM pending WHERE expires_at < ?').bind(now),
    env.DB.prepare('DELETE FROM throttle WHERE reset_at < ?').bind(now),
    env.DB.prepare('DELETE FROM outbox WHERE created_at < ?').bind(new Date(Date.now() - 14 * 86400e3).toISOString()),
    env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('published', ?)").bind(now),
    ...(body.index && typeof body.index === 'object' ? [env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('index', ?)").bind(JSON.stringify(body.index).slice(0, 1.8e6))] : []),
  ]);
  const active = (await env.DB.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'active'").first()).n;
  return { ok: true, saved: events.length, subscribers: active };
}

// Emails for up to BATCH subscribers at a time. The run calls again with the cursor until next is null. Each
// subscriber hears about every event after the last one they were sent, so a missed morning lands in the next one's
// email, and nobody gets two emails for one date. Weekly subscribers are due on Mondays.
async function digest(ctx, body, origin) {
  const { env } = ctx;
  const date = body?.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { error: 'bad date', next: null, sent: 0 };
  if (!canSend(env)) return { next: null, sent: 0, skipped: 'no RESEND_API_KEY' };
  const cursor = Number(body.cursor) || 0;
  const monday = new Date(date + 'T12:00:00Z').getUTCDay() === 1;
  const top = (await env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS top FROM events').first()).top;
  const subs = (await env.DB.prepare("SELECT id, email, frequency, token_version, last_event FROM subscribers WHERE status = 'active' AND id > ? ORDER BY id LIMIT ?").bind(cursor, BATCH).all()).results;
  if (!subs.length) return { next: null, sent: 0 };
  const due = subs.filter(s => s.frequency !== 'weekly' || monday);
  const next = subs.length < BATCH ? null : subs[subs.length - 1].id;
  if (!due.length) return { next, sent: 0 };
  const ids = due.map(s => s.id);
  const qs = ids.map(() => '?').join(',');
  const low = Math.min(...due.map(s => s.last_event));
  const all = (await env.DB.prepare('SELECT id, date, data FROM events WHERE id > ? AND id <= ? ORDER BY id').bind(low, top).all())
    .results.map(r => ({ ...JSON.parse(r.data), date: r.date, eid: r.id }));
  const group = rows => { const g = new Map(); for (const r of rows) { if (!g.has(r.s)) g.set(r.s, new Set()); g.get(r.s).add(r.v); } return g; };
  const follows = group((await env.DB.prepare(`SELECT subscriber_id AS s, bill_id AS v FROM follows WHERE subscriber_id IN (${qs})`).bind(...ids).all()).results);
  const watches = group((await env.DB.prepare(`SELECT subscriber_id AS s, state AS v FROM watches WHERE subscriber_id IN (${qs})`).bind(...ids).all()).results);
  const done = new Set((await env.DB.prepare(`SELECT subscriber_id AS s FROM digests WHERE date = ? AND subscriber_id IN (${qs})`).bind(date, ...ids).all()).results.map(r => r.s));

  const messages = [], rows = [], advance = [];
  for (const s of due) {
    if (done.has(s.id)) continue;
    advance.push(s.id);
    const evs = all.filter(e => e.eid > s.last_event);
    if (!evs.length) continue;
    const f = follows.get(s.id) || new Set(), w = watches.get(s.id) || new Set();
    const mine = e => f.has(e.id) || (e.drafts || []).some(d => f.has(d));      // a draft someone followed, now a bill
    const watched = e => !mine(e) && (w.has(EVERYWHERE) || w.has(e.st));
    const born = new Set(evs.filter(e => e.kind === 'new' && watched(e)).map(e => e.id));
    const tracked = merge(evs.filter(mine));
    const fresh = merge(evs.filter(e => born.has(e.id))).map(e => ({ ...e, kind: 'new' }));
    const laws = merge(evs.filter(e => watched(e) && !born.has(e.id) && e.stage === 'enacted' && e.was && !e.res));
    // Not worth an email by themselves: bills that only touch nuclear, with little at stake.
    if (!tracked.length && !laws.length && !fresh.some(e => e.tier !== 'indirect' || e.i !== 1)) continue;
    const token = await manageToken(ctx, s);
    const msg = digestEmail({ date, site: env.SITE_URL, manageLink: `${env.SITE_URL}?manage=${token}`, tracked, fresh, laws, weekly: s.frequency === 'weekly', stateNames: STATES });
    messages.push({ to: s.email, ...msg, headers: { 'List-Unsubscribe': `<${origin}/api/unsubscribe?t=${token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
    rows.push([s.id, tracked.length + fresh.length + laws.length]);
  }
  if (messages.length) await send(env, messages);
  const now = iso();
  const writes = [
    ...rows.map(([id, n]) => env.DB.prepare('INSERT OR IGNORE INTO digests (subscriber_id, date, items, sent_at) VALUES (?, ?, ?, ?)').bind(id, date, n, now)),
    ...(advance.length ? [env.DB.prepare(`UPDATE subscribers SET last_event = ? WHERE id IN (${advance.map(() => '?').join(',')}) AND last_event < ?`).bind(top, ...advance, top)] : []),
  ];
  if (writes.length) await env.DB.batch(writes);
  return { next, sent: messages.length };
}

// ---- email

async function send(env, messages) {
  if (env.EMAIL_MODE === 'log') {
    const now = iso();
    await env.DB.batch(messages.map(m => env.DB.prepare('INSERT INTO outbox (created_at, to_addr, subject, text, html) VALUES (?, ?, ?, ?, ?)').bind(now, m.to, m.subject, m.text, m.html)));
    return;
  }
  const one = m => ({ from: env.MAIL_FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html, ...(m.headers ? { headers: m.headers } : {}) });
  const post = async (path, payload) => {
    const res = await fetch('https://api.resend.com' + path, { method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    if (!res.ok) throw new Error(`Resend ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  };
  if (messages.length === 1) return post('/emails', one(messages[0]));
  for (let i = 0; i < messages.length; i += 100) await post('/emails/batch', messages.slice(i, i + 100).map(one));
}

// ---- helpers

function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

function cors(request, env) {
  const origin = request.headers.get('origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return origin && allowed.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};
}

async function readJson(request, max) {
  const text = await request.text();
  if (text.length > max) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function authorized(request, env) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (env.TEST_TOKEN) return token === env.TEST_TOKEN;   // only ever set by the tests
  return fromActions(token, { repository: env.REPOSITORY, ownerId: env.REPOSITORY_OWNER_ID });
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function normEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/.test(e) ? e : null;
}
function mask(email) { const [u, d] = email.split('@'); return `${u.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, u.length - 1)))}@${d}`; }

function cleanBills(list, index) {
  const out = [...new Set((Array.isArray(list) ? list : []).map(String).filter(id => BILL_ID.test(id)))];
  return (Object.keys(index).length ? out.filter(id => index[id]) : out).slice(0, 300);
}
function cleanStates(list) { return [...new Set((Array.isArray(list) ? list : []).map(s => String(s).toUpperCase()).filter(s => STATES[s] || s === EVERYWHERE))]; }
const stateNames = states => states.filter(s => s !== EVERYWHERE).map(s => STATES[s]);

async function getIndex(env) {
  const row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'index'").first();
  try { return JSON.parse(row?.v || '{}'); } catch { return {}; }
}

async function allow(env, key, limit, seconds) {
  const now = Date.now();
  const row = await env.DB.prepare('SELECT count, reset_at FROM throttle WHERE key = ?').bind(key).first();
  if (!row || Date.parse(row.reset_at) <= now) {
    await env.DB.prepare('INSERT OR REPLACE INTO throttle (key, count, reset_at) VALUES (?, 1, ?)').bind(key, new Date(now + seconds * 1000).toISOString()).run();
    return true;
  }
  if (row.count >= limit) return false;
  await env.DB.prepare('UPDATE throttle SET count = count + 1 WHERE key = ?').bind(key).run();
  return true;
}

function b64url(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function randomToken() { const b = new Uint8Array(24); crypto.getRandomValues(b); return b64url(b); }
async function sha(s) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function hmac(ctx, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(ctx.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg))));
}
async function keyHash(ctx, s) { return (await hmac(ctx, 'key:' + s)).slice(0, 22); }
async function manageToken(ctx, sub) { return `${sub.id}.${sub.token_version}.${(await hmac(ctx, `manage:${sub.id}:${sub.token_version}`)).slice(0, 32)}`; }
async function fromToken(ctx, token) {
  const m = /^(\d+)\.(\d+)\.([A-Za-z0-9_-]{32})$/.exec(String(token || ''));
  if (!m) return null;
  const sub = await ctx.env.DB.prepare('SELECT * FROM subscribers WHERE id = ?').bind(Number(m[1])).first();
  if (!sub || String(sub.token_version) !== m[2]) return null;
  return safeEqual((await hmac(ctx, `manage:${sub.id}:${sub.token_version}`)).slice(0, 32), m[3]) ? sub : null;
}
function addDays(date, n) { return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10); }
